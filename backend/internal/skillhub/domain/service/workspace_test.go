package service

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"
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

func TestResolveWorkspaceDirectoryFollowsSymlinksForMissingChildren(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "target")
	if err := os.Mkdir(target, 0700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "link")
	if err := os.Symlink(target, link); err != nil {
		t.Fatal(err)
	}
	resolved, err := ResolveWorkspaceDirectory(filepath.Join(link, "missing", "skills"))
	if err != nil {
		t.Fatal(err)
	}
	physicalTarget, err := filepath.EvalSymlinks(target)
	if err != nil {
		t.Fatal(err)
	}
	if resolved != filepath.Join(physicalTarget, "missing", "skills") {
		t.Fatalf("resolved path = %q", resolved)
	}
}

func TestResolveWorkspaceDirectoryRejectsParentAfterSymlink(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "link") + "/../skills"
	if _, err := ResolveWorkspaceDirectory(path); !errors.Is(err, ErrInvalid) {
		t.Fatalf("ResolveWorkspaceDirectory(%q) error = %v, want ErrInvalid", path, err)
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

func TestScanFindsOpenAIStyleSkillCollections(t *testing.T) {
	dir := t.TempDir()
	for _, path := range []string{"skills/.curated/a", "skills/.experimental/b", "skills/.system/c", "skills/.optional/d", "skills/.hidden/ignored"} {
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
		t.Fatalf("Scan() = %#v, %v, want four collection skill directories", items, err)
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

func TestScanWorkspaceSortsByDirectoryModificationTime(t *testing.T) {
	dir, target := t.TempDir(), t.TempDir()
	old := time.Unix(1_700_000_000, 0)
	newer := old.Add(time.Hour)
	for _, name := range []string{"a-old", "b-old", "z-new"} {
		path := filepath.Join(dir, name)
		if err := os.Mkdir(path, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(path, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600); err != nil {
			t.Fatal(err)
		}
		stamp := old
		if name == "z-new" {
			stamp = newer
		}
		if err := os.Chtimes(path, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(target, "SKILL.md"), []byte("---\nname: linked\n---\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(target, newer.Add(time.Hour), newer.Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(dir, "linked")); err != nil {
		t.Fatal(err)
	}
	items, err := ScanWorkspace(dir)
	if err != nil {
		t.Fatal(err)
	}
	var paths []string
	for _, item := range items {
		paths = append(paths, item.Path)
	}
	if want := []string{"linked", "z-new", "a-old", "b-old"}; !slices.Equal(paths, want) {
		t.Fatalf("ScanWorkspace() paths = %v, want %v", paths, want)
	}
}

func TestIsPickDirectoryCanceled(t *testing.T) {
	exitErr := func(stderr string) error {
		cmd := exec.Command("sh", "-c", "printf %s \"$1\" >&2; exit 1", "sh", stderr)
		_, err := cmd.Output()
		return err
	}

	cases := []struct {
		name string
		goos string
		err  error
		want bool
	}{
		{
			name: "darwin user canceled",
			goos: "darwin",
			err:  exitErr("execution error: User canceled. (-128)"),
			want: true,
		},
		{
			name: "darwin other error",
			goos: "darwin",
			err:  exitErr("syntax error"),
			want: false,
		},
		{
			name: "linux zenity canceled",
			goos: "linux",
			err:  exitErr(""),
			want: true,
		},
		{
			name: "linux zenity error",
			goos: "linux",
			err:  exitErr("cannot open display"),
			want: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isPickDirectoryCanceled(tc.goos, tc.err); got != tc.want {
				t.Fatalf("isPickDirectoryCanceled(%q, %v) = %v, want %v", tc.goos, tc.err, got, tc.want)
			}
		})
	}
}
