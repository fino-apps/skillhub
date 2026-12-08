package service

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	infra "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/finokit/db"
	"github.com/stretchr/testify/require"
)

type pausedPermissionStore struct {
	port.Library
	ready, resume chan struct{}
}
type pausedPermissionTx struct {
	port.LibraryTx
	ready, resume chan struct{}
}

func (s pausedPermissionStore) Transaction(ctx context.Context, run func(port.LibraryTx) error) error {
	return s.Library.Transaction(ctx, func(tx port.LibraryTx) error {
		return run(pausedPermissionTx{LibraryTx: tx, ready: s.ready, resume: s.resume})
	})
}
func (tx pausedPermissionTx) McpWriteEnabled() (bool, error) {
	enabled, err := tx.LibraryTx.McpWriteEnabled()
	close(tx.ready)
	<-tx.resume
	return enabled, err
}

func TestMcpPermissionRevokeWorker(t *testing.T) {
	dsn := os.Getenv("SKILLHUB_PERMISSION_TEST_DSN")
	if dsn == "" {
		return
	}
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: dsn})
	require.NoError(t, err)
	defer func() { _ = provider.Close() }()
	library := NewLibrary(LibraryDeps{Store: infra.NewLibrary(infra.LibraryDeps{DB: provider})})
	require.NoError(t, library.SetMcpMetadataWriteEnabled(context.Background(), false))
}

func TestMcpConcurrentRevokePreventsStaleWrite(t *testing.T) {
	ctx := context.Background()
	root := t.TempDir()
	dsn := "file:" + filepath.Join(root, "library.db") + "?_journal_mode=WAL&_busy_timeout=3000"
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: dsn})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })
	require.NoError(t, provider.NewSession(ctx).AutoMigrate(&sqlite.Skill{}, &sqlite.SkillTag{}, &sqlite.SkillVersion{}, &sqlite.SkillSourceAlias{}, &sqlite.McpAccessSettings{}))
	store := infra.NewLibrary(infra.LibraryDeps{DB: provider})
	snapshots := filepath.Join(root, "snapshots")
	require.NoError(t, os.Mkdir(snapshots, 0700))
	library := NewLibrary(LibraryDeps{Store: store, SnapshotDir: snapshots})
	dir := filepath.Join(root, "source")
	require.NoError(t, os.Mkdir(dir, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))
	version, _, err := library.saveDirectory(ctx, dir, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	detail, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.NoError(t, library.SetMcpMetadataWriteEnabled(ctx, true))
	ready, resume := make(chan struct{}), make(chan struct{})
	paused := NewLibrary(LibraryDeps{Store: pausedPermissionStore{Library: store, ready: ready, resume: resume}, SnapshotDir: snapshots})
	category := "docs"
	done := make(chan error, 1)
	go func() {
		done <- paused.OrganizeFromMCP(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: detail.Revision, Category: &category}})
	}()
	select {
	case <-ready:
	case <-time.After(5 * time.Second):
		t.Fatal("permission read timed out")
	}
	workerCtx, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	command := exec.CommandContext(workerCtx, os.Args[0], "-test.run=^TestMcpPermissionRevokeWorker$")
	command.Env = append(os.Environ(), "SKILLHUB_PERMISSION_TEST_DSN="+dsn)
	output, workerErr := command.CombinedOutput()
	close(resume)
	require.NoError(t, workerErr, string(output))
	select {
	case err := <-done:
		require.Error(t, err, "stale transaction must not commit")
	case <-time.After(5 * time.Second):
		t.Fatal("writer timed out")
	}
	result, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.Empty(t, result.Skill.Category)
	enabled, err := library.McpMetadataWriteEnabled(ctx)
	require.NoError(t, err)
	require.False(t, enabled)
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: result.Revision, Category: &category}}), ErrMcpWriteDisabled)
	require.NoError(t, library.SetMcpMetadataWriteEnabled(ctx, true))
	require.NoError(t, library.OrganizeFromMCP(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: result.Revision, Category: &category}}))
	command = exec.CommandContext(workerCtx, os.Args[0], "-test.run=^TestMcpPermissionRevokeWorker$")
	command.Env = append(os.Environ(), "SKILLHUB_PERMISSION_TEST_DSN="+dsn)
	output, workerErr = command.CombinedOutput()
	require.NoError(t, workerErr, string(output))
	result, err = library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, category, result.Skill.Category)
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: result.Revision, Category: &category}}), ErrMcpWriteDisabled)
}
