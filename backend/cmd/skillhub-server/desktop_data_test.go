package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSecureDesktopData(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "skillhub")
	if err := os.Mkdir(dir, 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"catalog.db", "catalog.db-wal", "catalog.db-shm"} {
		if err := os.WriteFile(filepath.Join(dir, name), nil, 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := secureDesktopData(dir); err != nil {
		t.Fatal(err)
	}
	for name, mode := range map[string]os.FileMode{".": 0700, "catalog.db": 0600, "catalog.db-wal": 0600, "catalog.db-shm": 0600} {
		info, err := os.Stat(filepath.Join(dir, name))
		if err != nil || info.Mode().Perm() != mode {
			t.Fatalf("%s: %v %v", name, info, err)
		}
	}
}
