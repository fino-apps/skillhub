package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

func TestFindGitHubSkill(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Example\n---\n"), 0600))
	source := Source{
		Kind:       "github",
		Repository: "https://github.com/openai/skills",
		Path:       "skills/sample",
	}
	version, created, err := library.saveDirectory(ctx, dir, "", source, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)

	id, err := library.FindGitHubSkill(ctx, "https://github.com/OpenAI/Skills.git", "skills/sample")
	require.NoError(t, err)
	require.Equal(t, version.SkillId, id)

	id, err = library.FindGitHubSkill(ctx, source.Repository, "skills/other")
	require.NoError(t, err)
	require.Empty(t, id)

	require.NoError(t, library.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		return rememberSource(tx, version.SkillId, sourceKey("github", "https://github.com/other/repo\x00"), false)
	}))

	id, err = library.FindGitHubSkill(ctx, "https://github.com/other/repo", ".")
	require.NoError(t, err)
	require.Equal(t, version.SkillId, id)

	_, err = library.FindGitHubSkill(ctx, source.Repository, "../sample")
	require.ErrorIs(t, err, ErrInvalid)

	_, err = library.FindGitHubSkill(ctx, "https://example.com/other/repo", "")
	require.ErrorIs(t, err, ErrInvalid)

	require.NoError(t, library.DeleteSkill(ctx, version.SkillId))
	id, err = library.FindGitHubSkill(ctx, source.Repository, "skills/sample")
	require.NoError(t, err)
	require.Empty(t, id)

	id, err = library.FindGitHubSkill(ctx, "https://github.com/other/repo", "")
	require.NoError(t, err)
	require.Empty(t, id)
}
