package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestGitCacheReservationsAndCleanup(t *testing.T) {
	var cache gitCache
	key := cacheKey("https://github.com/example/repo", "commit")
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "file"), []byte("content"), 0600))
	cleaned := make(chan struct{})
	cache.put(key, dir, func() {
		close(cleaned)
	})
	entry, err := cache.acquire(context.Background(), key)
	require.NoError(t, err)
	require.NotNil(t, entry)
	require.EqualValues(t, 1, cache.stats.Hits)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = cache.acquire(ctx, key)
	require.ErrorIs(t, err, context.Canceled)
	cache.close()

	select {
	case <-cleaned:
		t.Fatal("removed an active checkout")
	default:
	}
	cache.release(key, entry, false)

	select {
	case <-cleaned:
	case <-time.After(time.Second):
		t.Fatal("checkout not cleaned after release")
	}
}

func TestGitCacheEvictsOldestAndExpires(t *testing.T) {
	var cache gitCache
	defer cache.close()
	base := t.TempDir()
	for i := 0; i <= gitCacheEntries; i++ {
		dir := filepath.Join(base, string(rune('a'+i)))
		require.NoError(t, os.Mkdir(dir, 0700))
		path := dir
		cache.put(dir, dir, func() {
			_ = os.RemoveAll(path)
		})
	}

	_, err := os.Stat(filepath.Join(base, "a"))
	require.True(t, os.IsNotExist(err))

	key := filepath.Join(base, "b")
	cache.mu.Lock()
	cache.entries[key].used = time.Now().Add(-gitCacheLifetime)
	cache.mu.Unlock()

	entry, err := cache.acquire(context.Background(), key)
	require.NoError(t, err)
	require.Nil(t, entry)
	require.EqualValues(t, 1, cache.stats.Misses)
	require.EqualValues(t, 2, cache.stats.Evictions)
	_, err = os.Stat(key)
	require.True(t, os.IsNotExist(err))
}

func TestGitCacheWaiterResumes(t *testing.T) {
	var cache gitCache
	defer cache.close()
	key, dir := "repository", t.TempDir()
	cache.put(key, dir, func() {})
	first, err := cache.acquire(context.Background(), key)
	require.NoError(t, err)
	require.NotNil(t, first)

	ready := make(chan *gitCacheEntry, 1)
	go func() {
		entry, _ := cache.acquire(context.Background(), key)
		ready <- entry
	}()
	select {
	case <-ready:
		t.Fatal("checkout acquired concurrently")
	case <-time.After(20 * time.Millisecond):
	}
	cache.release(key, first, false)

	select {
	case next := <-ready:
		require.Same(t, first, next)
		cache.release(key, next, false)
	case <-time.After(time.Second):
		t.Fatal("waiter did not resume")
	}
}

func TestGitCacheCancellationWhileWaitingForMutex(t *testing.T) {
	var cache gitCache
	defer cache.close()
	cache.put("repository", t.TempDir(), func() {})
	cache.mu.Lock()
	ctx, cancel := context.WithCancel(context.Background())
	started := make(chan struct{})
	result := make(chan error, 1)
	go func() {
		close(started)
		_, err := cache.acquire(ctx, "repository")
		result <- err
	}()
	<-started
	time.Sleep(20 * time.Millisecond)
	cancel()
	cache.mu.Unlock()
	require.ErrorIs(t, <-result, context.Canceled)
	entry, err := cache.acquire(context.Background(), "repository")
	require.NoError(t, err)
	require.NotNil(t, entry)
	cache.release("repository", entry, false)
}

func TestGitCacheCleanupDoesNotBlockOtherRepositories(t *testing.T) {
	var cache gitCache
	defer cache.close()
	dir := t.TempDir()
	cache.put("repository", dir, func() {})
	started := make(chan struct{})
	unblock := make(chan struct{})
	finished := make(chan struct{})
	go func() {
		cache.put("repository", dir, func() {
			close(started)
			<-unblock
		})
		close(finished)
	}()
	<-started
	defer func() {
		close(unblock)
		<-finished
	}()

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	result := make(chan error, 1)
	go func() {
		entry, err := cache.acquire(ctx, "repository")
		if entry != nil {
			cache.release("repository", entry, false)
		}
		result <- err
	}()
	select {
	case err := <-result:
		require.NoError(t, err)
	case <-ctx.Done():
		t.Fatal("cleanup blocked the cache")
	}
}
