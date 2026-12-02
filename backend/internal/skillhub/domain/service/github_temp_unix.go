//go:build darwin || linux

package service

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"
)

const gitTempPrefix = "skillhub-git-cache-"

var cleanGitTemps sync.Once

func makeGitTemp() (string, func(), error) {
	cleanGitTemps.Do(func() {
		base := os.TempDir()
		removeAbandonedGitTemps(base)
		go func() {
			ticker := time.NewTicker(time.Hour)
			defer ticker.Stop()
			cleanAbandonedGitTemps(base, ticker.C)
		}()
	})
	parent, err := os.MkdirTemp("", gitTempPrefix)
	if err != nil {
		return "", nil, err
	}
	lock, err := os.OpenFile(filepath.Join(parent, "owner.lock"), os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		_ = os.RemoveAll(parent)
		return "", nil, err
	}
	if err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = lock.Close()
		_ = os.RemoveAll(parent)
		return "", nil, err
	}
	cleanup := func() { _ = os.RemoveAll(parent); _ = lock.Close() }
	dir := filepath.Join(parent, "repo")
	if err = os.Mkdir(dir, 0700); err != nil {
		cleanup()
		return "", nil, err
	}
	return dir, cleanup, nil
}

func cleanAbandonedGitTemps(base string, ticks <-chan time.Time) {
	for range ticks {
		removeAbandonedGitTemps(base)
	}
}

func removeAbandonedGitTemps(base string) {
	entries, err := os.ReadDir(base)
	if err != nil {
		return
	}
	for _, entry := range entries {
		if !entry.IsDir() || !strings.HasPrefix(entry.Name(), gitTempPrefix) {
			continue
		}
		info, err := entry.Info()
		if err != nil || time.Since(info.ModTime()) < 24*time.Hour {
			continue
		}
		parent := filepath.Join(base, entry.Name())
		lock, err := os.OpenFile(filepath.Join(parent, "owner.lock"), os.O_RDWR, 0)
		if err != nil {
			continue
		}
		if syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) == nil {
			_ = os.RemoveAll(parent)
		}
		_ = lock.Close()
	}
}
