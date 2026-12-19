package service

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestGlobalInstructionsManagedBlockLifecycle(t *testing.T) {
	home := t.TempDir()
	dataDir := t.TempDir()

	codexDir := filepath.Join(home, ".codex")
	agyDir := filepath.Join(home, ".gemini", "antigravity")
	if err := os.MkdirAll(codexDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(agyDir, 0o700); err != nil {
		t.Fatal(err)
	}

	codexFile := filepath.Join(codexDir, "AGENTS.md")
	initialCodex := "# Codex local note\nAlways keep this.\n"
	if err := os.WriteFile(codexFile, []byte(initialCodex), 0o600); err != nil {
		t.Fatal(err)
	}

	svc := NewGlobalInstructionsService(home, dataDir)
	state, err := svc.Save("Use Chinese for explanations.\nRun tests before finishing.")
	if err != nil {
		t.Fatal(err)
	}
	if state.Revision == "" || state.SourcePath == "" {
		t.Fatalf("unexpected state metadata: %+v", state)
	}

	var foundGemini bool
	for _, target := range state.Targets {
		if target.Client == "gemini" {
			foundGemini = true
			if !target.Detected {
				t.Fatalf("expected gemini target detected via antigravity dir")
			}
			if !strings.Contains(target.Note, "Antigravity") {
				t.Fatalf("expected gemini note to mention Antigravity, got %q", target.Note)
			}
		}
	}
	if !foundGemini {
		t.Fatalf("gemini target missing from state")
	}

	diffs, err := svc.Preview([]string{"codex", "gemini"}, GlobalInstructionsModeManagedBlock)
	if err != nil {
		t.Fatal(err)
	}
	if len(diffs) != 2 {
		t.Fatalf("expected 2 diffs, got %d", len(diffs))
	}
	if diffs[0].Status != "update" || !strings.Contains(diffs[0].NextContent, "Always keep this.") {
		t.Fatalf("unexpected codex diff: %+v", diffs[0])
	}
	if diffs[1].Status != "create" || !strings.Contains(diffs[1].NextContent, managedBlockStart) {
		t.Fatalf("unexpected gemini diff: %+v", diffs[1])
	}

	if _, err := svc.Apply([]string{"codex"}, GlobalInstructionsModeManagedBlock, "stale-revision"); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict for stale revision, got %v", err)
	}

	targets, err := svc.Apply([]string{"codex", "gemini"}, GlobalInstructionsModeManagedBlock, state.Revision)
	if err != nil {
		t.Fatal(err)
	}

	codexAfter, err := os.ReadFile(codexFile)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(codexAfter), "Always keep this.") || !strings.Contains(string(codexAfter), "Use Chinese for explanations.") {
		t.Fatalf("codex file missing expected content: %q", string(codexAfter))
	}

	var codexBackup string
	for _, target := range targets {
		if target.Client == "codex" {
			if target.Status != "synced" {
				t.Fatalf("expected codex synced, got %s", target.Status)
			}
			if !strings.Contains(target.CurrentContent, "Always keep this.") {
				t.Fatalf("expected codex target CurrentContent to include existing content, got %q", target.CurrentContent)
			}
			codexBackup = target.BackupPath
		}
	}
	if codexBackup == "" {
		t.Fatalf("expected backup path for updated codex file")
	}

	// Restore previous content from backup.
	restored, err := svc.Restore("codex", codexBackup)
	if err != nil {
		t.Fatal(err)
	}
	if restored.Status != "unmanaged" {
		t.Fatalf("expected unmanaged after restore, got %s", restored.Status)
	}

	codexRestored, err := os.ReadFile(codexFile)
	if err != nil {
		t.Fatal(err)
	}
	if string(codexRestored) != initialCodex {
		t.Fatalf("expected %q after restore, got %q", initialCodex, string(codexRestored))
	}

	// Reject traversal outside backupDir.
	if _, err := svc.Restore("codex", filepath.Join(home, "outside.md")); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for invalid backup path, got %v", err)
	}
}

func TestGlobalInstructionsSkipsSymlinkAndMalformedBlock(t *testing.T) {
	home := t.TempDir()
	dataDir := t.TempDir()

	codexDir := filepath.Join(home, ".codex")
	claudeDir := filepath.Join(home, ".claude")
	if err := os.MkdirAll(codexDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(claudeDir, 0o700); err != nil {
		t.Fatal(err)
	}

	dotfiles := filepath.Join(home, "dotfiles-agents.md")
	if err := os.WriteFile(dotfiles, []byte("from dotfiles\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(dotfiles, filepath.Join(codexDir, "AGENTS.md")); err != nil {
		t.Fatal(err)
	}

	malformed := filepath.Join(claudeDir, "CLAUDE.md")
	if err := os.WriteFile(malformed, []byte(managedBlockStart+"\nbroken\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	svc := NewGlobalInstructionsService(home, dataDir)
	state, err := svc.Save("Shared rule")
	if err != nil {
		t.Fatal(err)
	}

	diffs, err := svc.Preview([]string{"codex", "claude"}, GlobalInstructionsModeManagedBlock)
	if err != nil {
		t.Fatal(err)
	}
	if diffs[0].Status != "skip" || !strings.Contains(diffs[0].Warning, "软链接") {
		t.Fatalf("expected symlink skip warning, got %+v", diffs[0])
	}
	if diffs[1].Status != "skip" || !strings.Contains(diffs[1].Warning, "托管块标记") {
		t.Fatalf("expected malformed block skip warning, got %+v", diffs[1])
	}

	if _, err := svc.Apply([]string{"codex", "claude"}, GlobalInstructionsModeManagedBlock, state.Revision); err != nil {
		t.Fatal(err)
	}

	gotDotfiles, err := os.ReadFile(dotfiles)
	if err != nil {
		t.Fatal(err)
	}
	if string(gotDotfiles) != "from dotfiles\n" {
		t.Fatalf("symlink target should remain unchanged, got %q", string(gotDotfiles))
	}

	gotClaude, err := os.ReadFile(malformed)
	if err != nil {
		t.Fatal(err)
	}
	if string(gotClaude) != managedBlockStart+"\nbroken\n" {
		t.Fatalf("malformed file should remain unchanged, got %q", string(gotClaude))
	}
}

func TestGlobalInstructionsGuardsEmptyHomeAndReservedMarkers(t *testing.T) {
	emptySvc := NewGlobalInstructionsService("", t.TempDir())
	state, err := emptySvc.Get()
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Targets) != 0 {
		t.Fatalf("expected no targets when homeDir is empty, got %d", len(state.Targets))
	}

	home := t.TempDir()
	codexDir := filepath.Join(home, ".codex")
	if err := os.MkdirAll(codexDir, 0o700); err != nil {
		t.Fatal(err)
	}
	svc := NewGlobalInstructionsService(home, t.TempDir())
	if _, err := svc.Save("bad\n" + managedBlockEnd); err != nil {
		t.Fatal(err)
	}
	diffs, err := svc.Preview([]string{"codex"}, GlobalInstructionsModeManagedBlock)
	if err != nil {
		t.Fatal(err)
	}
	if len(diffs) != 1 || diffs[0].Status != "skip" || !strings.Contains(diffs[0].Warning, "保留的 skillhub 托管块标记") {
		t.Fatalf("expected reserved marker skip warning, got %+v", diffs)
	}
}
