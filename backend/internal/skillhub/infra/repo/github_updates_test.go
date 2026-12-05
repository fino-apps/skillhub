package repo

import (
	"path/filepath"
	"strings"
	"testing"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"github.com/stretchr/testify/require"
)

func TestInitializeGitHubUpdateEntriesPreservesExistingPolicy(t *testing.T) {
	ctx := t.Context()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "migration.db"),
	})
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, provider.Close())
	})
	session := provider.NewSession(ctx)
	require.NoError(t, session.AutoMigrate(&model.Skill{}, &model.SkillVersion{}, &model.GitHubUpdateEntry{}))
	const firstID = "018f0000-0000-7000-8000-000000000001"
	const secondID = "018f0000-0000-7000-8000-000000000002"
	const versionID = "018f0000-0000-7000-8000-000000000003"
	now := core.Now()
	for _, id := range []string{firstID, secondID} {
		require.NoError(t, session.Create(&model.Skill{
			ID:               domain.SkillID(id),
			Name:             "sample",
			RepositoryUrl:    "https://github.com/example/repo",
			DefaultVersionId: versionID,
			CreateTime:       now,
			UpdateTime:       now,
		}).Error)
	}
	require.NoError(t, session.Create(&model.SkillVersion{
		ID:         domain.SkillVersionID(versionID),
		SkillId:    firstID,
		Name:       "sample",
		SourceRef:  strings.Repeat("A", 40),
		CreateTime: now,
		UpdateTime: now,
	}).Error)
	require.NoError(t, session.Create(&model.GitHubUpdateEntry{
		ID:        domain.GitHubUpdateEntryID(secondID),
		Policy:    "off",
		SourceRef: "pinned",
	}).Error)
	store := NewLibrary(LibraryDeps{DB: provider})
	require.NoError(t, store.InitializeGitHubUpdateEntries(ctx))
	require.NoError(t, store.InitializeGitHubUpdateEntries(ctx))
	first, err := store.GitHubUpdateEntry(ctx, firstID)
	require.NoError(t, err)
	require.Equal(t, "follow", first.Policy)
	require.Equal(t, strings.Repeat("a", 40), first.SourceRef)
	second, err := store.GitHubUpdateEntry(ctx, secondID)
	require.NoError(t, err)
	require.Equal(t, "off", second.Policy)
	require.Equal(t, "pinned", second.SourceRef)
}
