package repo

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	stored "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
)

func TestMcpSyncJournal(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(t.TempDir(), "test.db")})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = provider.Close() }()
	if err := dao.AutoMigrateMcpSyncOperation(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateMcpSyncTarget(provider); err != nil {
		t.Fatal(err)
	}
	journal := NewMcpSyncJournal(provider)
	op := model.McpSyncOperationSnapshot{ID: "op-1", PathKey: "path", TargetPath: "/tmp/config", EntryName: "server", ServerId: "owner", EntryDigest: "entry-1", BeforeDigest: "before", AfterDigest: "after"}
	if err := journal.Prepare(ctx, op, nil); err != nil {
		t.Fatal(err)
	}
	pending, err := journal.Pending(ctx)
	if err != nil || len(pending) != 1 || pending[0].Status != "prepared" {
		t.Fatalf("pending: %#v %v", pending, err)
	}
	other := op
	other.ID = "op-2"
	if err := journal.Prepare(ctx, other, nil); !errors.Is(err, port.ErrMcpSyncConflict) {
		t.Fatalf("pending conflict: %v", err)
	}
	duplicate := stored.McpSyncOperation(other)
	duplicate.Status, duplicate.CreateTime, duplicate.UpdateTime = "prepared", core.Now(), core.Now()
	if err := provider.NewSession(ctx).Create(&duplicate).Error; err == nil {
		t.Fatal("database accepted two active operations for the same file")
	}
	if err := journal.Finish(ctx, string(op.ID), "complete"); err != nil {
		t.Fatal(err)
	}
	if err := journal.Finish(ctx, string(op.ID), "complete"); err != nil {
		t.Fatal(err)
	}
	target, err := journal.Target(ctx, op.PathKey, op.EntryName)
	if err != nil || target.ServerId != op.ServerId || target.EntryDigest != "entry-1" {
		t.Fatalf("target: %#v %v", target, err)
	}
	other.ServerId = "different-owner"
	if err := journal.Prepare(ctx, other, nil); !errors.Is(err, port.ErrMcpSyncConflict) {
		t.Fatalf("ownership conflict: %v", err)
	}
	other.ServerId = op.ServerId
	if err := journal.Prepare(ctx, other, nil); err != nil {
		t.Fatal(err)
	}
	if err := journal.Finish(ctx, string(other.ID), "conflict"); err != nil {
		t.Fatal(err)
	}
	third := op
	third.ID = "op-3"
	if err := journal.Prepare(ctx, third, nil); !errors.Is(err, port.ErrMcpSyncConflict) {
		t.Fatalf("unresolved conflict must block file: %v", err)
	}
}

func TestMcpSyncJournalDeletionAndAbort(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(t.TempDir(), "test.db")})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = provider.Close() }()
	if err := dao.AutoMigrateMcpSyncOperation(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateMcpSyncTarget(provider); err != nil {
		t.Fatal(err)
	}
	journal := NewMcpSyncJournal(provider)
	op := model.McpSyncOperationSnapshot{ID: "one", PathKey: "path", TargetPath: "/tmp/config", EntryName: "server", ServerId: "owner", EntryDigest: "digest", AfterDigest: "after"}
	if err := journal.Prepare(ctx, op, nil); err != nil {
		t.Fatal(err)
	}
	if err := journal.Finish(ctx, string(op.ID), "aborted"); err != nil {
		t.Fatal(err)
	}
	if _, err := journal.Target(ctx, op.PathKey, op.EntryName); !errors.Is(err, port.ErrNotFound) {
		t.Fatalf("aborted target: %v", err)
	}
	op.ID = "two"
	if err := journal.Prepare(ctx, op, nil); err != nil {
		t.Fatal(err)
	}
	if err := journal.Finish(ctx, string(op.ID), "complete"); err != nil {
		t.Fatal(err)
	}
	op.ID, op.EntryDigest = "three", ""
	if err := journal.Prepare(ctx, op, nil); err != nil {
		t.Fatal(err)
	}
	if err := journal.Finish(ctx, string(op.ID), "complete"); err != nil {
		t.Fatal(err)
	}
	if _, err := journal.Target(ctx, op.PathKey, op.EntryName); !errors.Is(err, port.ErrNotFound) {
		t.Fatalf("deleted target: %v", err)
	}
}
