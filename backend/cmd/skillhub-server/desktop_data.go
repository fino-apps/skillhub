package main

import (
	"errors"
	"os"
	"path/filepath"
)

// secureDesktopData restricts the catalog and its SQLite sidecars before use.
func secureDesktopData(data string) error {
	if err := os.MkdirAll(data, 0700); err != nil {
		return err
	}
	if err := os.Chmod(data, 0700); err != nil { // #nosec G302 -- directory requires owner execute bit for traversal.
		return err
	}
	name := filepath.Join(data, "catalog.db")
	file, err := os.OpenFile(name, os.O_RDWR|os.O_CREATE, 0600) // #nosec G304 -- catalog.db is fixed inside the application data directory.
	if err != nil {
		return err
	}
	err = file.Chmod(0600)
	err = errors.Join(err, file.Close())
	if err != nil {
		return err
	}
	for _, suffix := range []string{"-wal", "-shm"} {
		if err := os.Chmod(name+suffix, 0600); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}
