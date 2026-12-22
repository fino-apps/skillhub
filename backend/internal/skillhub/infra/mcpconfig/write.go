package mcpconfig

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

// Writer applies a previously reviewed file change with a durable recovery record.
type Writer struct {
	Journal      repo.McpSyncJournal
	BackupDir    string
	VerifyServer bool
	mu           sync.Mutex
}

type FileChange struct {
	Path         string
	ServerID     string
	EntryName    string
	EntryDigest  string
	BeforeExists bool
	AfterMissing bool
	Before       []byte
	After        []byte
	Expectation  *repo.McpSyncExpectation
}

func digest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func canonicalTarget(path string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", ErrInvalid
	}
	path = filepath.Clean(path)
	parent, err := filepath.EvalSymlinks(filepath.Dir(path))
	if err != nil {
		return "", err
	}
	path = filepath.Join(parent, filepath.Base(path))
	if _, err := os.Lstat(path); err == nil {
		return filepath.EvalSymlinks(path)
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	return path, nil
}

func readTarget(path string) ([]byte, os.FileMode, bool, error) {
	pathInfo, err := os.Lstat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, false, nil
	}
	if err != nil {
		return nil, 0, false, err
	}
	if !pathInfo.Mode().IsRegular() {
		return nil, 0, false, ErrInvalid
	}
	file, err := os.Open(path) // #nosec G304 -- path is canonicalized and verified as a regular file.
	if errors.Is(err, os.ErrNotExist) {
		return nil, 0, false, nil
	}
	if err != nil {
		return nil, 0, false, err
	}
	defer func() {
		_ = file.Close()
	}()
	info, err := file.Stat()
	if err != nil {
		return nil, 0, false, err
	}
	if !info.Mode().IsRegular() || !os.SameFile(pathInfo, info) || hasMultipleLinks(file, info) {
		return nil, 0, false, ErrInvalid
	}
	data, err := io.ReadAll(io.LimitReader(file, maxConfigBytes+1))
	if err != nil {
		return nil, 0, false, err
	}
	if len(data) > maxConfigBytes {
		return nil, 0, false, ErrInvalid
	}
	return data, info.Mode().Perm(), true, nil
}

func (w *Writer) Apply(ctx context.Context, change FileChange) (string, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.Journal == nil || !filepath.IsAbs(w.BackupDir) || change.ServerID == "" || change.EntryName == "" || len(change.After) > maxConfigBytes {
		return "", ErrInvalid
	}

	unlock, err := lockJournal(w.BackupDir)
	if err != nil {
		return "", err
	}
	defer unlock()
	return w.applyLocked(ctx, change)
}

// applyLocked requires both the process mutex and the journal lock.
func (w *Writer) applyLocked(ctx context.Context, change FileChange) (string, error) {
	if w.Journal == nil || !filepath.IsAbs(w.BackupDir) || change.ServerID == "" || change.EntryName == "" || len(change.After) > maxConfigBytes {
		return "", ErrInvalid
	}
	if w.VerifyServer && change.Expectation == nil {
		return "", ErrInvalid
	}

	path, err := canonicalTarget(change.Path)
	if err != nil {
		return "", err
	}
	if path != filepath.Clean(change.Path) {
		return "", ErrChanged
	}
	before, mode, exists, err := readTarget(path)
	if err != nil {
		return "", err
	}
	if exists != change.BeforeExists || digest(before) != digest(change.Before) {
		return "", ErrChanged
	}

	if change.AfterMissing && (!exists || len(change.After) != 0) {
		return "", ErrInvalid
	}
	id, err := uuid.NewV7()
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(w.BackupDir, 0700); err != nil {
		return "", err
	}
	if err := os.Chmod(w.BackupDir, 0700); err != nil { // #nosec G302 -- directory requires owner execute bit for traversal.
		return "", err
	}

	backup := ""
	if exists {
		entries, err := os.ReadDir(w.BackupDir)
		if err != nil {
			return "", err
		}
		count := 0
		for _, entry := range entries {
			if strings.HasSuffix(entry.Name(), ".bak") {
				count++
			}
		}
		if count >= 500 {
			return "", repo.ErrMcpBackupLimit
		}
		backup = filepath.Join(w.BackupDir, id.String()+".bak")
		file, err := os.OpenFile(backup, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600) // #nosec G304 -- backup uses a generated UUID inside BackupDir.
		if err != nil {
			return "", err
		}
		_, writeErr := file.Write(before)
		if writeErr == nil {
			writeErr = file.Sync()
		}
		writeErr = errors.Join(writeErr, file.Close())
		if writeErr != nil {
			_ = os.Remove(backup)
			return "", writeErr
		}
		directory, err := os.Open(w.BackupDir)
		if err != nil {
			_ = os.Remove(backup)
			return "", err
		}
		err = errors.Join(directory.Sync(), directory.Close())
		if err != nil {
			_ = os.Remove(backup)
			return "", err
		}
	}

	operation := model.McpSyncOperationSnapshot{
		ID:           model.McpSyncOperationID(id.String()),
		PathKey:      digest([]byte(path)),
		TargetPath:   path,
		EntryName:    change.EntryName,
		ServerId:     change.ServerID,
		EntryDigest:  change.EntryDigest,
		BeforeExists: exists,
		BeforeDigest: digest(before),
		AfterDigest:  digest(change.After),
		AfterMissing: change.AfterMissing,
		BackupPath:   backup,
	}
	expectation := change.Expectation
	if w.VerifyServer {
		copy := *expectation
		copy.VerifyServer = true
		expectation = &copy
	}
	if err := w.Journal.Prepare(ctx, operation, expectation); err != nil {
		if backup != "" {
			_ = os.Remove(backup)
		}
		return "", err
	}

	if !exists {
		mode = 0600
	}
	var tempPath string
	if !change.AfterMissing {
		temp, err := os.CreateTemp(filepath.Dir(path), ".skillhub-mcp-*")
		if err != nil {
			return id.String(), err
		}
		tempPath = temp.Name()
		defer func() {
			_ = os.Remove(tempPath)
		}()
		if err = temp.Chmod(mode); err == nil {
			_, err = temp.Write(change.After)
		}
		if err == nil {
			err = temp.Sync()
		}
		err = errors.Join(err, temp.Close())
		if err != nil {
			return id.String(), err
		}
	}

	current, _, stillExists, err := readTarget(path)
	if err != nil || stillExists != exists || digest(current) != operation.BeforeDigest {
		return id.String(), ErrChanged
	}
	if change.AfterMissing {
		err = os.Remove(path)
	} else {
		err = os.Rename(tempPath, path)
	}
	if err != nil {
		return id.String(), err
	}

	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return id.String(), err
	}
	err = errors.Join(dir.Sync(), dir.Close())
	if err != nil {
		return id.String(), err
	}
	current, _, stillExists, err = readTarget(path)
	if err != nil || stillExists == operation.AfterMissing || digest(current) != operation.AfterDigest {
		return id.String(), ErrChanged
	}

	if err := w.Journal.Finish(ctx, id.String(), "complete"); err != nil {
		return id.String(), err
	}
	return id.String(), nil
}

type Recovery struct {
	ID     string
	Status string
}

// Recover resolves interrupted operations only when the file and backup match
// recorded digests. Any uncertainty remains a blocking conflict.
func (w *Writer) Recover(ctx context.Context) ([]Recovery, error) {
	w.mu.Lock()
	defer w.mu.Unlock()

	if w.Journal == nil || !filepath.IsAbs(w.BackupDir) {
		return nil, ErrInvalid
	}

	unlock, err := lockJournal(w.BackupDir)
	if err != nil {
		return nil, err
	}
	defer unlock()

	pending, err := w.Journal.Pending(ctx)
	if err != nil {
		return nil, err
	}

	results := make([]Recovery, 0, len(pending))
	for _, operation := range pending {
		if operation.Status == "conflict" {
			results = append(results, Recovery{
				ID:     string(operation.ID),
				Status: "conflict",
			})
			continue
		}

		status := "conflict"
		path, pathErr := canonicalTarget(operation.TargetPath)
		backupValid := !operation.BeforeExists && operation.BackupPath == ""
		if operation.BeforeExists {
			id, parseErr := uuid.Parse(string(operation.ID))
			expected := filepath.Join(w.BackupDir, id.String()+".bak")
			if parseErr == nil && filepath.Clean(operation.BackupPath) == expected {
				backup, _, exists, backupErr := readTarget(expected)
				backupValid = backupErr == nil && exists && digest(backup) == operation.BeforeDigest
			}
		}

		if pathErr == nil && path == operation.TargetPath && digest([]byte(path)) == operation.PathKey && backupValid {
			current, _, exists, readErr := readTarget(path)
			if readErr == nil {
				switch {
				case exists != operation.AfterMissing && digest(current) == operation.AfterDigest:
					status = "complete"
				case exists == operation.BeforeExists && digest(current) == operation.BeforeDigest:
					status = "aborted"
				}
			}
		}

		if err := w.Journal.Finish(ctx, string(operation.ID), status); err != nil {
			return results, err
		}
		results = append(results, Recovery{
			ID:     string(operation.ID),
			Status: status,
		})
	}

	return results, nil
}
