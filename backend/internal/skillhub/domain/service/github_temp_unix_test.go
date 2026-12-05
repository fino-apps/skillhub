//go:build darwin || linux

package service

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestRemoveAbandonedGitTemps(t *testing.T) {
	base := t.TempDir()
	makeDir := func(name string) (string, *os.File) {
		t.Helper()
		dir := filepath.Join(base, gitTempPrefix+name)
		require.NoError(t, os.Mkdir(dir, 0700))
		lock, err := os.OpenFile(filepath.Join(dir, "owner.lock"), os.O_CREATE|os.O_RDWR, 0600)
		require.NoError(t, err)
		t.Cleanup(func() {
			_ = lock.Close()
		})
		return dir, lock
	}
	stale, _ := makeDir("stale")
	active, held := makeDir("active")
	recent, _ := makeDir("recent")
	require.NoError(t, syscall.Flock(int(held.Fd()), syscall.LOCK_EX|syscall.LOCK_NB))
	old := time.Now().Add(-25 * time.Hour)
	require.NoError(t, os.Chtimes(stale, old, old))
	require.NoError(t, os.Chtimes(active, old, old))
	removeAbandonedGitTemps(base)
	_, err := os.Stat(stale)
	require.True(t, os.IsNotExist(err))
	_, err = os.Stat(active)
	require.NoError(t, err)
	_, err = os.Stat(recent)
	require.NoError(t, err)

	// A directory skipped on startup must be reconsidered after it ages.
	require.NoError(t, os.Chtimes(recent, old, old))
	ticks := make(chan time.Time)
	done := make(chan struct{})
	go func() {
		cleanAbandonedGitTemps(base, ticks)
		close(done)
	}()
	ticks <- time.Now()
	close(ticks)
	<-done
	_, err = os.Stat(recent)
	require.True(t, os.IsNotExist(err))
	_, err = os.Stat(active)
	require.NoError(t, err)
}
