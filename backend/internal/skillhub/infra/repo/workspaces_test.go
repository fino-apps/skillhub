package repo

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/finokit/db"
	"github.com/stretchr/testify/require"
)

func TestWorkspaceStoreCRUDAndReplace(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "workspaces.db"),
	})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })

	require.NoError(t, provider.NewSession(ctx).AutoMigrate(&model.Workspace{}))

	svc := service.NewWorkspaceService(NewWorkspaceStore(provider))

	items, err := svc.List(ctx)
	require.NoError(t, err)
	require.Empty(t, items)

	replaced, err := svc.Replace(ctx, []service.WorkspaceItem{
		{
			ID:               "auto-codex",
			Name:             "Codex",
			Scope:            service.WorkspaceScopeUser,
			Path:             "/tmp/codex/skills/",
			ExtraDirectories: []string{"/tmp/codex/extra/", "/tmp/codex/skills"},
			SortOrder:        1,
		},
		{
			ID:          "proj-1",
			Name:        "skillhub",
			Scope:       service.WorkspaceScopeProj,
			Path:        "/tmp/skillhub/.agents/skills/",
			ProjectRoot: "/tmp/skillhub/",
			SortOrder:   2,
		},
	})
	require.NoError(t, err)
	require.Len(t, replaced, 3)
	require.Equal(t, service.SharedWorkspaceID, replaced[0].ID)
	require.Equal(t, "/tmp/codex/skills", replaced[1].Path)
	require.Equal(t, []string{"/tmp/codex/extra"}, replaced[1].ExtraDirectories)

	created, err := svc.Create(ctx, service.WorkspaceItem{
		Name:      "demo",
		Scope:     service.WorkspaceScopeProj,
		Path:      "/tmp/demo/.agents/skills",
		SortOrder: 3,
	})
	require.NoError(t, err)
	require.NotEmpty(t, created.ID)

	_, err = svc.Create(ctx, service.WorkspaceItem{
		Name:  "demo-dup",
		Scope: service.WorkspaceScopeProj,
		Path:  "/tmp/demo/.agents/skills/",
	})
	require.ErrorIs(t, err, service.ErrWorkspaceConflict)

	updated, err := svc.Update(ctx, service.WorkspaceItem{
		ID:        created.ID,
		Name:      "demo-renamed",
		Scope:     service.WorkspaceScopeProj,
		Path:      "/tmp/demo/.agents/skills",
		Icon:      "folder",
		SortOrder: 3,
	})
	require.NoError(t, err)
	require.Equal(t, "demo-renamed", updated.Name)
	require.Equal(t, "folder", updated.Icon)

	err = svc.Delete(ctx, service.SharedWorkspaceID)
	require.ErrorIs(t, err, service.ErrWorkspaceProtected)

	require.NoError(t, svc.Delete(ctx, created.ID))

	items, err = svc.List(ctx)
	require.NoError(t, err)
	require.Len(t, items, 3)

	_, err = svc.Replace(ctx, []service.WorkspaceItem{
		{
			ID:    "proj-bad",
			Name:  "missing-path",
			Scope: service.WorkspaceScopeProj,
			Path:  "",
		},
	})
	require.Error(t, err)

	items, err = svc.List(ctx)
	require.NoError(t, err)
	require.Len(t, items, 3)
}
