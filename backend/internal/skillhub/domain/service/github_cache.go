package service

import (
	"context"
	"io/fs"
	"path/filepath"
	"sync"
	"time"
)

const (
	gitCacheLifetime = 30 * time.Minute
	gitCacheEntries  = 20
	gitCacheBytes    = 256 << 20
)

type gitCacheEntry struct {
	dir     string
	cleanup func()
	size    int64
	used    time.Time
	busy    bool
	ready   chan struct{}
	timer   *time.Timer
}

type gitCache struct {
	mu      sync.Mutex
	entries map[string]*gitCacheEntry
	closed  bool
	stats   GitCacheStats
}

type GitCacheStats struct {
	Hits      uint64
	Misses    uint64
	Evictions uint64
	Fetches   uint64
}

func (s *Library) GitCacheStats() GitCacheStats {
	s.gitCache.mu.Lock()
	defer s.gitCache.mu.Unlock()
	return s.gitCache.stats
}

func cacheKey(repository, commit string) string {
	return repository + "\x00" + commit
}

func directorySize(dir string) (int64, error) {
	var size int64
	err := filepath.WalkDir(dir, func(_ string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if entry.Type().IsRegular() {
			info, err := entry.Info()
			if err != nil {
				return err
			}

			size += info.Size()
		}
		return nil
	})
	return size, err
}

// put takes ownership of cleanup, including when the cache cannot retain the entry.
func (c *gitCache) put(key, dir string, cleanup func()) {
	size, err := directorySize(dir)
	c.mu.Lock()
	if err != nil || size > gitCacheBytes || c.closed {
		c.mu.Unlock()
		cleanup()
		return
	}

	if c.entries == nil {
		c.entries = make(map[string]*gitCacheEntry)
	}
	if _, ok := c.entries[key]; ok {
		c.mu.Unlock()
		cleanup()
		return
	}

	entry := &gitCacheEntry{
		dir:     dir,
		cleanup: cleanup,
		size:    size,
		used:    time.Now(),
	}
	c.entries[key] = entry
	c.schedule(key, entry)
	removed := c.trim()
	c.mu.Unlock()
	cleanGitEntries(removed)
}

// acquire reserves a checkout until release. Waiters can cancel without affecting its owner.
func (c *gitCache) acquire(ctx context.Context, key string) (*gitCacheEntry, error) {
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}

		c.mu.Lock()
		if err := ctx.Err(); err != nil {
			c.mu.Unlock()
			return nil, err
		}

		entry := c.entries[key]
		if c.closed || entry == nil {
			c.stats.Misses++
			c.mu.Unlock()
			return nil, nil
		}

		if !entry.busy && time.Since(entry.used) >= gitCacheLifetime {
			c.stats.Misses++
			c.stats.Evictions++
			cleanup := c.remove(key, entry)
			c.mu.Unlock()
			cleanup()
			return nil, nil
		}

		if !entry.busy {
			c.stats.Hits++
			entry.busy = true
			entry.ready = make(chan struct{})
			c.mu.Unlock()
			return entry, nil
		}

		ready := entry.ready
		c.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-ready:
		}
	}
}

func (c *gitCache) release(key string, entry *gitCacheEntry, discard bool) {
	size, err := directorySize(entry.dir)
	c.mu.Lock()
	entry.busy = false
	close(entry.ready)
	if discard || err != nil || c.closed || size > gitCacheBytes {
		cleanup := c.remove(key, entry)
		c.mu.Unlock()
		if cleanup != nil {
			cleanup()
		}
		return
	}

	entry.size, entry.used = size, time.Now()
	c.schedule(key, entry)
	removed := c.trim()
	c.mu.Unlock()
	cleanGitEntries(removed)
}

// The following helpers require mu. Entries in use are never evicted.
func (c *gitCache) remove(key string, entry *gitCacheEntry) func() {
	if c.entries[key] != entry {
		return nil
	}

	delete(c.entries, key)
	if entry.timer != nil {
		entry.timer.Stop()
	}
	return entry.cleanup
}

func (c *gitCache) schedule(key string, entry *gitCacheEntry) {
	if entry.timer != nil {
		entry.timer.Stop()
	}
	entry.timer = time.AfterFunc(gitCacheLifetime, func() {
		c.mu.Lock()
		var cleanup func()
		if c.entries[key] == entry && !entry.busy && time.Since(entry.used) >= gitCacheLifetime {
			c.stats.Evictions++
			cleanup = c.remove(key, entry)
		}
		c.mu.Unlock()
		if cleanup != nil {
			cleanup()
		}
	})
}

func (c *gitCache) trim() []func() {
	var removed []func()
	for {
		var total int64
		var oldest *gitCacheEntry
		var oldestKey string
		for key, entry := range c.entries {
			total += entry.size
			if !entry.busy && (oldest == nil || entry.used.Before(oldest.used)) {
				oldest, oldestKey = entry, key
			}
		}
		if (len(c.entries) <= gitCacheEntries && total <= gitCacheBytes) || oldest == nil {
			return removed
		}

		c.stats.Evictions++
		removed = append(removed, c.remove(oldestKey, oldest))
	}
}

func cleanGitEntries(entries []func()) {
	for _, cleanup := range entries {
		cleanup()
	}
}

func (c *gitCache) close() {
	c.mu.Lock()
	c.closed = true
	var removed []func()
	for key, entry := range c.entries {
		if !entry.busy {
			removed = append(removed, c.remove(key, entry))
		}
	}
	c.mu.Unlock()
	cleanGitEntries(removed)
}
