//go:build windows

package mcpconfig

import (
	"errors"
	"os"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"golang.org/x/sys/windows"
)

// lockJournal serializes file replacement and recovery across processes using
// the same application data directory. The lock file must never be unlinked.
func lockJournal(dir string) (func(), error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}

	path := filepath.Join(dir, ".sync.lock")
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0600) // #nosec G304 -- lock file is fixed inside the application data directory.
	if err != nil {
		return nil, err
	}

	fail := func(err error) (func(), error) {
		_ = file.Close()
		return nil, err
	}

	info, err := file.Stat()
	if err != nil {
		return fail(err)
	}

	pathInfo, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(info, pathInfo) || hasMultipleLinks(file, info) {
		return fail(ErrInvalid)
	}

	var overlapped windows.Overlapped
	handle := windows.Handle(file.Fd())
	if err := windows.LockFileEx(handle, windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &overlapped); err != nil {
		if errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			return fail(repo.ErrMcpSyncConflict)
		}
		return fail(err)
	}

	return func() {
		var unlockOverlapped windows.Overlapped
		_ = windows.UnlockFileEx(handle, 0, 1, 0, &unlockOverlapped)
		_ = file.Close()
	}, nil
}
