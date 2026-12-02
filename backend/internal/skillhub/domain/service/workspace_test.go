package service

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestLocalDirectoryRejectsRegularFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "SKILL.md")
	if err := os.WriteFile(path, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := LocalDirectory(path); !errors.Is(err, ErrInvalid) {
		t.Fatalf("LocalDirectory(file) error = %v, want ErrInvalid", err)
	}
}

func TestScanMoreThanImportBatch(t *testing.T) {
	dir := t.TempDir()
	for i := range 101 {
		path := filepath.Join(dir, fmt.Sprint(i))
		if err := os.Mkdir(path, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(path, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	items, err := Scan(dir)
	if err != nil || len(items) != 101 {
		t.Fatalf("Scan() = %d items, %v, want 101 items", len(items), err)
	}
}

func TestScanFindsConventionalHiddenSkillDirectories(t *testing.T) {
	dir := t.TempDir()
	for _, path := range []string{".claude/skills/visible", ".agents/skills/visible", ".github/skills/visible", ".codex/skills/visible", ".claude/cache/ignored", ".git/skills/ignored", ".other/skills/ignored"} {
		path = filepath.Join(dir, path)
		if err := os.MkdirAll(path, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(path, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	items, err := Scan(dir)
	if err != nil || len(items) != 4 {
		t.Fatalf("Scan() = %#v, %v, want four conventional hidden skill directories", items, err)
	}
}

func TestScanWorkspaceFollowsSkillLinks(t *testing.T) {
	dir, target := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(target, "SKILL.md"), []byte("---\nname: linked\ndescription: Linked\n---\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, "linked")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(dir, "missing"), filepath.Join(dir, "broken")); err != nil {
		t.Fatal(err)
	}
	items, err := ScanWorkspace(dir)
	if err != nil || len(items) != 1 || items[0].Path != "linked" || items[0].Name != "linked" {
		t.Fatalf("ScanWorkspace() = %#v, %v", items, err)
	}
}
