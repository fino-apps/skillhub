package mcpconfig

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

func TestDeleteBackupProtectsFilesAndPendingOperations(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	before, after := []byte(`{"old":true}`), []byte(`{"new":true}`)
	if err := os.WriteFile(path, before, 0600); err != nil {
		t.Fatal(err)
	}
	id, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "new", BeforeExists: true, Before: before, After: after})
	if err != nil {
		t.Fatal(err)
	}
	if err := writer.DeleteBackup(ctx, "other", id, path); !errors.Is(err, ErrChanged) {
		t.Fatalf("wrong owner: %v", err)
	}
	if err := writer.DeleteBackup(ctx, "owner", id, path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(writer.BackupDir, id+".bak")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("backup remains: %v", err)
	}
	if err := writer.DeleteBackup(ctx, "owner", id, path); err != nil {
		t.Fatalf("repeated deletion: %v", err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || string(actual) != string(after) {
		t.Fatalf("target changed: %s %v", actual, err)
	}
	if _, err := writer.Restore(ctx, id, path); !errors.Is(err, ErrChanged) {
		t.Fatalf("deleted backup restored: %v", err)
	}
	pendingID := uuid.NewString()
	backup := filepath.Join(writer.BackupDir, pendingID+".bak")
	if err := os.WriteFile(backup, after, 0600); err != nil {
		t.Fatal(err)
	}
	pending := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(pendingID), ServerId: "owner", EntryName: "server", TargetPath: path, PathKey: digest([]byte(path)), BeforeExists: true, BeforeDigest: digest(after), AfterDigest: digest(before), BackupPath: backup}
	if err := writer.Journal.Prepare(ctx, pending, nil); err != nil {
		t.Fatal(err)
	}
	if err := writer.DeleteBackup(ctx, "owner", pendingID, path); !errors.Is(err, ErrChanged) {
		t.Fatalf("pending cleanup: %v", err)
	}
	if _, err := os.Stat(backup); err != nil {
		t.Fatalf("pending backup removed: %v", err)
	}
}

func TestBackupLimitDoesNotChangeTarget(t *testing.T) {
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	before := []byte(`{"old":true}`)
	if err := os.WriteFile(path, before, 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(writer.BackupDir, 0700); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 500; i++ {
		if err := os.WriteFile(filepath.Join(writer.BackupDir, fmt.Sprintf("%03d.bak", i)), nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	_, err := writer.Apply(context.Background(), FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "new", BeforeExists: true, Before: before, After: []byte(`{"new":true}`)})
	if !errors.Is(err, repo.ErrMcpBackupLimit) {
		t.Fatalf("expected backup limit: %v", err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || string(actual) != string(before) {
		t.Fatalf("target changed: %s %v", actual, err)
	}
}
