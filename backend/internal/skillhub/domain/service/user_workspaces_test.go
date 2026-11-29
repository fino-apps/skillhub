package service

import (
	"os"
	"path/filepath"
	"testing"
)

func TestUserWorkspacesScanIndependentDirectories(t *testing.T) {
	home := t.TempDir()
	for _, entry := range []struct{ root, name string }{{".agents", "shared"}, {".codex", "codex"}} {
		dir := filepath.Join(home, entry.root, "skills", entry.name)
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: "+entry.name+"\ndescription: example\n---\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	items := scanUserWorkspaces(home)
	if len(items) != 3 || len(items[0].Skills) != 1 || items[0].Skills[0].Name != "shared" || len(items[1].Skills) != 1 || items[1].Skills[0].Name != "codex" || !items[2].Missing {
		t.Fatalf("unexpected workspaces: %#v", items)
	}
}
