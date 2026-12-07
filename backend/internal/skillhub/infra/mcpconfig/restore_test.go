package mcpconfig

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

func TestRestoreReversesManagedUpdate(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	original, first, second := []byte(`{"other":1}`), []byte(`{"other":1,"entry":1}`), []byte(`{"other":1,"entry":2}`)
	if err := os.WriteFile(path, original, 0600); err != nil {
		t.Fatal(err)
	}
	firstID, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "first", BeforeExists: true, Before: original, After: first})
	if err != nil {
		t.Fatal(err)
	}
	secondID, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "second", BeforeExists: true, Before: first, After: second})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Restore(ctx, firstID, path); !errors.Is(err, ErrChanged) {
		t.Fatalf("old backup must not overwrite later write: %v", err)
	}
	if _, err := writer.Restore(ctx, secondID, filepath.Join(dir, "other")); !errors.Is(err, ErrChanged) {
		t.Fatalf("unexpected path: %v", err)
	}
	restoreID, err := writer.Restore(ctx, secondID, path)
	if err != nil {
		t.Fatal(err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || string(actual) != string(first) {
		t.Fatalf("restored file: %s %v", actual, err)
	}
	target, err := writer.Journal.Target(ctx, digest([]byte(path)), "server")
	if err != nil || target.EntryDigest != "first" {
		t.Fatalf("restored baseline: %#v %v", target, err)
	}
	if _, err := writer.Restore(ctx, restoreID, path); err != nil {
		t.Fatalf("undo restore: %v", err)
	}
	actual, _ = os.ReadFile(path)
	if string(actual) != string(second) {
		t.Fatalf("undo: %s", actual)
	}
}

func TestRestoreCreatedFileAndProtectExternalChanges(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "new.json")
	after := []byte(`{"entry":1}`)
	id, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "first", After: after})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"external":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Restore(ctx, id, path); !errors.Is(err, ErrChanged) {
		t.Fatalf("external edit: %v", err)
	}
	if err := os.WriteFile(path, after, 0600); err != nil {
		t.Fatal(err)
	}
	restoreID, err := writer.Restore(ctx, id, path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("file still exists: %v", err)
	}
	if _, err := writer.Journal.Target(ctx, digest([]byte(path)), "server"); !errors.Is(err, repo.ErrNotFound) {
		t.Fatalf("ownership remains: %v", err)
	}
	if _, err := writer.Restore(ctx, restoreID, path); err != nil {
		t.Fatalf("undo deletion: %v", err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || string(actual) != string(after) {
		t.Fatalf("restored creation: %s %v", actual, err)
	}
}

func TestRecoverInterruptedFileRemoval(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "new.json")
	after := []byte(`{"entry":1}`)
	_, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "first", After: after})
	if err != nil {
		t.Fatal(err)
	}
	id, err := uuid.NewV7()
	if err != nil {
		t.Fatal(err)
	}
	backup := filepath.Join(writer.BackupDir, id.String()+".bak")
	if err := os.WriteFile(backup, after, 0600); err != nil {
		t.Fatal(err)
	}
	op := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(id.String()), PathKey: digest([]byte(path)), TargetPath: path, EntryName: "server", ServerId: "owner", BeforeExists: true, BeforeDigest: digest(after), AfterMissing: true, AfterDigest: digest(nil), BackupPath: backup}
	if err := writer.Journal.Prepare(ctx, op, &repo.McpSyncExpectation{Owned: true, Baseline: "first"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	result, err := writer.Recover(ctx)
	if err != nil || len(result) != 1 || result[0].Status != "complete" {
		t.Fatalf("recover: %#v %v", result, err)
	}
	if _, err := writer.Journal.Target(ctx, op.PathKey, op.EntryName); !errors.Is(err, repo.ErrNotFound) {
		t.Fatalf("ownership remains: %v", err)
	}
}

type legacyJournal struct{ repo.McpSyncJournal }

func (j legacyJournal) Operation(ctx context.Context, id string) (model.McpSyncOperationSnapshot, error) {
	operation, err := j.McpSyncJournal.Operation(ctx, id)
	operation.BaselineRecorded = false
	return operation, err
}

func TestRestoreRejectsLegacyRecordWithoutOwnershipBaseline(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	before, after := []byte(`{"before":true}`), []byte(`{"after":true}`)
	if err := os.WriteFile(path, before, 0600); err != nil {
		t.Fatal(err)
	}
	id, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "server", EntryDigest: "new", BeforeExists: true, Before: before, After: after})
	if err != nil {
		t.Fatal(err)
	}
	writer.Journal = legacyJournal{writer.Journal}
	if _, err := writer.Restore(ctx, id, path); !errors.Is(err, ErrChanged) {
		t.Fatalf("legacy restore: %v", err)
	}
	actual, _ := os.ReadFile(path)
	if string(actual) != string(after) {
		t.Fatal("legacy restore changed file")
	}
}
