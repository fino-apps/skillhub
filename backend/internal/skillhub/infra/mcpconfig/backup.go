package mcpconfig

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/google/uuid"
)

func (w *Writer) backupPath(op model.McpSyncOperationSnapshot) (string, error) {
	id, err := uuid.Parse(string(op.ID))
	if err != nil || !op.BeforeExists {
		return "", ErrInvalid
	}
	expected := filepath.Join(w.BackupDir, id.String()+".bak")
	if filepath.Clean(op.BackupPath) != expected {
		return "", ErrInvalid
	}
	return expected, nil
}

// DeleteBackup deletes only a finished operation's own backup. Pending and
// conflicting records retain their backup for crash recovery.
func (w *Writer) DeleteBackup(ctx context.Context, serverID, id, allowedPath string) error {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.Journal == nil || !filepath.IsAbs(w.BackupDir) {
		return ErrInvalid
	}
	unlock, err := lockJournal(w.BackupDir)
	if err != nil {
		return err
	}
	defer unlock()
	op, err := w.Journal.Operation(ctx, id)
	if err != nil {
		return err
	}
	target, err := canonicalTarget(allowedPath)
	if err != nil || op.ServerId != serverID || (op.Status != "complete" && op.Status != "aborted") || target != op.TargetPath || digest([]byte(target)) != op.PathKey {
		return ErrChanged
	}
	if op.BeforeExists && op.BackupPath == "" {
		return nil
	}
	backup, err := w.backupPath(op)
	if err != nil {
		return err
	}
	_, _, exists, err := readTarget(backup)
	if err != nil {
		return err
	}
	if !exists {
		return w.Journal.ForgetBackup(ctx, id, serverID, op.BackupPath)
	}
	if err := os.Remove(backup); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	dir, err := os.Open(w.BackupDir)
	if err != nil {
		return err
	}
	if err := errors.Join(dir.Sync(), dir.Close()); err != nil {
		return err
	}
	return w.Journal.ForgetBackup(ctx, id, serverID, op.BackupPath)
}
