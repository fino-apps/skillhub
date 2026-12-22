//go:build unix

package mcpconfig

import (
	"errors"
	"os"
	"path/filepath"
	"syscall"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

// lockJournal serializes file replacement and recovery across processes using
// the same application data directory. The lock file must never be unlinked.
func lockJournal(dir string) (func(), error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil { // #nosec G302 -- directory requires owner execute bit for traversal.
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

	if err := file.Chmod(0600); err != nil {
		return fail(err)
	}

	if err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		if errors.Is(err, syscall.EWOULDBLOCK) || errors.Is(err, syscall.EAGAIN) {
			return fail(repo.ErrMcpSyncConflict)
		}
		return fail(err)
	}

	return func() {
		_ = syscall.Flock(int(file.Fd()), syscall.LOCK_UN)
		_ = file.Close()
	}, nil
}
