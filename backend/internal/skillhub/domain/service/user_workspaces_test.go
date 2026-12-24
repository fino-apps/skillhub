package service

import (
	"os"
	"path/filepath"
	"testing"
)

func TestUserWorkspacesScanIndependentDirectories(t *testing.T) {
	home := t.TempDir()
	for _, entry := range []struct {
		root string
		name string
	}{{".agents", "shared"}, {".codex", "codex"}} {
		dir := filepath.Join(home, entry.root, "skills", entry.name)
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: "+entry.name+"\ndescription: example\n---\n"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	items := scanUserWorkspaces(home, false)
	if len(items) != 16 || len(items[0].Skills) != 1 || items[0].Skills[0].Name != "shared" || len(items[1].Skills) != 1 || items[1].Skills[0].Name != "codex" || !items[2].Missing {
		t.Fatalf("unexpected workspaces: %#v", items)
	}
	if items[11].ID != "user-trae" || items[11].Path != filepath.Join(home, ".trae", "skills") {
		t.Fatalf("unexpected trae workspace: %#v", items[11])
	}
	if items[12].ID != "user-qoder" || items[12].Path != filepath.Join(home, ".qoder", "skills") {
		t.Fatalf("unexpected qoder workspace: %#v", items[12])
	}
	if items[13].ID != "user-qwen" || items[13].Path != filepath.Join(home, ".qwen", "skills") {
		t.Fatalf("unexpected qwen workspace: %#v", items[13])
	}
	if items[14].ID != "user-cline" || items[14].Path != filepath.Join(home, ".cline", "skills") {
		t.Fatalf("unexpected cline workspace: %#v", items[14])
	}
	if items[15].ID != "user-roo" || items[15].Path != filepath.Join(home, ".roo", "skills") {
		t.Fatalf("unexpected roo workspace: %#v", items[15])
	}
	if items[3].ID != "user-gemini" || items[3].Path != filepath.Join(home, ".gemini", "skills") {
		t.Fatalf("unexpected gemini workspace: %#v", items[3])
	}
	if items[4].ID != "user-antigravity" || items[4].Path != filepath.Join(home, ".gemini", "antigravity", "skills") {
		t.Fatalf("unexpected antigravity workspace: %#v", items[4])
	}
	if items[8].ID != "user-workbuddy" || items[8].Name != "WorkBuddy" || items[8].Path != filepath.Join(home, ".workbuddy", "skills") {
		t.Fatalf("unexpected workbuddy workspace: %#v", items[8])
	}
}

func TestUserWorkspacesSharedOnly(t *testing.T) {
	home := t.TempDir()
	items := scanUserWorkspaces(home, true)
	if len(items) != 1 || items[0].ID != "user-agents" || !items[0].Missing {
		t.Fatalf("unexpected shared workspaces: %#v", items)
	}
}

func TestUserWorkspaceRejectsFile(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".codex"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".codex", "skills"), []byte("not a directory"), 0600); err != nil {
		t.Fatal(err)
	}
	item := scanUserWorkspaces(home, false)[1]
	if item.Missing || item.Error == "" {
		t.Fatalf("expected invalid directory error: %#v", item)
	}
}
