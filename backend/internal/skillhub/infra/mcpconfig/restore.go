package mcpconfig

import (
	"context"
	"errors"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

// Restore reverses one completed operation only if the entire target still
// matches its recorded result. The restoration is itself journaled and backed up.
// allowedPath must come from a configured source, never from an API request.
func (w *Writer) Restore(ctx context.Context, id, allowedPath string) (string, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.Journal == nil || !filepath.IsAbs(w.BackupDir) {
		return "", ErrInvalid
	}

	unlock, err := lockJournal(w.BackupDir)
	if err != nil {
		return "", err
	}
	defer unlock()

	parsed, err := uuid.Parse(id)
	if err != nil {
		return "", ErrInvalid
	}

	operation, err := w.Journal.Operation(ctx, id)
	if err != nil {
		return "", err
	}

	path, err := canonicalTarget(allowedPath)
	if err != nil ||
		operation.Status != "complete" ||
		!operation.BaselineRecorded ||
		path != operation.TargetPath ||
		digest([]byte(path)) != operation.PathKey {
		return "", ErrChanged
	}

	current, _, exists, err := readTarget(path)
	if err != nil || exists == operation.AfterMissing || digest(current) != operation.AfterDigest {
		return "", ErrChanged
	}

	var previous []byte
	if operation.BeforeExists {
		expected := filepath.Join(w.BackupDir, parsed.String()+".bak")
		if filepath.Clean(operation.BackupPath) != expected {
			return "", ErrChanged
		}
		var backupExists bool
		previous, _, backupExists, err = readTarget(expected)
		if err != nil || !backupExists || digest(previous) != operation.BeforeDigest {
			return "", ErrChanged
		}
	} else if operation.BackupPath != "" || operation.BeforeDigest != digest(nil) {
		return "", ErrChanged
	}

	target, err := w.Journal.Target(ctx, operation.PathKey, operation.EntryName)
	owned := err == nil
	if err != nil && !errors.Is(err, repo.ErrNotFound) {
		return "", err
	}
	if (operation.EntryDigest == "" && owned) ||
		(operation.EntryDigest != "" && (!owned || target.ServerId != operation.ServerId || target.EntryDigest != operation.EntryDigest)) {
		return "", ErrChanged
	}
	if !exists && !operation.BeforeExists {
		return "", ErrInvalid
	}

	return w.applyLocked(ctx, FileChange{
		Path:         path,
		ServerID:     operation.ServerId,
		EntryName:    operation.EntryName,
		EntryDigest:  operation.PreviousEntryDigest,
		BeforeExists: exists,
		Before:       current,
		After:        previous,
		AfterMissing: !operation.BeforeExists,
		Expectation: &repo.McpSyncExpectation{
			Owned:    owned,
			Baseline: target.EntryDigest,
		},
	})
}
