package mcpconfig

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	"github.com/fino-io/finokit/db"
	"github.com/google/uuid"
)

func writerFixture(t *testing.T) (*Writer, string) {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "catalog.db")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = provider.Close() })
	if err := dao.AutoMigrateMcpSyncOperation(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateMcpSyncTarget(provider); err != nil {
		t.Fatal(err)
	}
	return &Writer{Journal: infrarepo.NewMcpSyncJournal(provider), BackupDir: filepath.Join(dir, "backups")}, dir
}

func TestWriterAppliesReviewedChange(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	before, after := []byte(`{"old":1}`), []byte(`{"old":1,"new":2}`)
	if err := os.WriteFile(path, before, 0600); err != nil {
		t.Fatal(err)
	}
	id, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "example", EntryDigest: "entry-digest", BeforeExists: true, Before: before, After: after})
	if err != nil {
		t.Fatal(err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || string(actual) != string(after) {
		t.Fatalf("file: %s %v", actual, err)
	}
	backup, err := os.ReadFile(filepath.Join(writer.BackupDir, id+".bak"))
	if err != nil || string(backup) != string(before) {
		t.Fatalf("backup: %s %v", backup, err)
	}
	target, err := writer.Journal.Target(ctx, digest([]byte(path)), "example")
	if err != nil || target.EntryDigest != "entry-digest" {
		t.Fatalf("target: %#v %v", target, err)
	}
	if _, err := writer.Apply(ctx, FileChange{Path: path, ServerID: "owner", EntryName: "example", BeforeExists: true, Before: before, After: after}); !errors.Is(err, ErrChanged) {
		t.Fatalf("stale change: %v", err)
	}
}

func TestWriterRecoversInterruptedOperations(t *testing.T) {
	for _, tc := range []struct{ name, current, want string }{{"applied", "after", "complete"}, {"not applied", "before", "aborted"}, {"external edit", "other", "conflict"}} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			writer, dir := writerFixture(t)
			path := filepath.Join(dir, "config.json")
			if err := os.MkdirAll(writer.BackupDir, 0700); err != nil {
				t.Fatal(err)
			}
			id, err := uuid.NewV7()
			if err != nil {
				t.Fatal(err)
			}
			backup := filepath.Join(writer.BackupDir, id.String()+".bak")
			if err := os.WriteFile(backup, []byte("before"), 0600); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte(tc.current), 0600); err != nil {
				t.Fatal(err)
			}
			op := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(id.String()), PathKey: digest([]byte(path)), TargetPath: path, EntryName: "example", ServerId: "owner", EntryDigest: "entry-digest", BeforeExists: true, BeforeDigest: digest([]byte("before")), AfterDigest: digest([]byte("after")), BackupPath: backup}
			if err := writer.Journal.Prepare(ctx, op, nil); err != nil {
				t.Fatal(err)
			}
			result, err := writer.Recover(ctx)
			if err != nil || len(result) != 1 || result[0].Status != tc.want {
				t.Fatalf("recovery: %#v %v", result, err)
			}
			if tc.want == "complete" {
				if _, err := writer.Journal.Target(ctx, op.PathKey, op.EntryName); err != nil {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestWriterRejectsChangedOwnershipBeforeWriting(t *testing.T) {
	ctx := context.Background()
	writer, dir := writerFixture(t)
	path := filepath.Join(dir, "config.json")
	initial := []byte(`{"mcpServers":{}}`)
	if err := os.WriteFile(path, initial, 0600); err != nil {
		t.Fatal(err)
	}
	change := FileChange{Path: path, ServerID: "owner", EntryName: "example", EntryDigest: "one", BeforeExists: true, Before: initial, After: []byte(`{"mcpServers":{"example":{"command":"run"}}}`)}
	if _, err := writer.Apply(ctx, change); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	change.ServerID = "other"
	change.Before = before
	change.After = []byte(`{"mcpServers":{"example":{"command":"other"}}}`)
	change.Expectation = &repo.McpSyncExpectation{Owned: false}
	if _, err := writer.Apply(ctx, change); !errors.Is(err, repo.ErrMcpSyncConflict) {
		t.Fatalf("expected ownership conflict, got %v", err)
	}
	actual, err := os.ReadFile(path)
	if err != nil || string(actual) != string(before) {
		t.Fatalf("changed despite conflict: %s %v", actual, err)
	}
}
