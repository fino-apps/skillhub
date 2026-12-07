//go:build unix

package mcpconfig

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

func TestWriterRecoveryCannotRaceAnotherProcess(t *testing.T) {
	writer, dir := writerFixture(t)
	unlock, err := lockJournal(writer.BackupDir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := writer.Recover(context.Background()); !errors.Is(err, repo.ErrMcpSyncConflict) {
		t.Fatalf("recovery did not respect lock: %v", err)
	}
	if _, err := writer.Apply(context.Background(), FileChange{Path: filepath.Join(dir, "config.json"), ServerID: "owner", EntryName: "server", After: []byte("{}")}); !errors.Is(err, repo.ErrMcpSyncConflict) {
		t.Fatalf("writer did not respect lock: %v", err)
	}
	unlock()
	if _, err := writer.Recover(context.Background()); err != nil {
		t.Fatalf("lock was not released: %v", err)
	}
}
