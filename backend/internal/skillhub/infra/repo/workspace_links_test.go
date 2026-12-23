package repo

import (
	"path/filepath"
	"testing"

	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/finokit/db"
	"github.com/stretchr/testify/require"
)

func TestPutWorkspaceLinkUpsertsByDirectory(t *testing.T) {
	ctx := t.Context()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "workspace-links.db"),
	})
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, provider.Close())
	})

	require.NoError(t, provider.NewSession(ctx).AutoMigrate(&model.WorkspaceLink{}))

	store := NewLibrary(LibraryDeps{DB: provider})
	const dir = "/tmp/skills/sqlite-database-expert"
	const firstID = "018f0000-0000-7000-8000-000000000001"
	const secondID = "018f0000-0000-7000-8000-000000000002"

	err = store.PutWorkspaceLink(ctx, port.WorkspaceLink{
		ID:         firstID,
		Directory:  dir,
		SkillID:    "skill-old",
		BaseDigest: "digest-old",
	})
	require.NoError(t, err)

	err = store.PutWorkspaceLink(ctx, port.WorkspaceLink{
		ID:         secondID,
		Directory:  dir,
		SkillID:    "skill-new",
		BaseDigest: "digest-new",
	})
	require.NoError(t, err)

	got, err := store.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	require.Equal(t, firstID, got.ID)
	require.Equal(t, dir, got.Directory)
	require.Equal(t, "skill-new", got.SkillID)
	require.Equal(t, "digest-new", got.BaseDigest)
}
