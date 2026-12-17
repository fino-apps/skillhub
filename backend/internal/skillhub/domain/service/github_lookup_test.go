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

func TestBindGitHubSource(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)

	localDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(localDir, "SKILL.md"), []byte("---\nname: local-skill\ndescription: Local\n---\n"), 0600))
	localVersion, created, err := library.saveDirectory(ctx, localDir, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)

	otherDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(otherDir, "SKILL.md"), []byte("---\nname: other-skill\ndescription: Other\n---\n"), 0600))
	otherVersion, _, err := library.saveDirectory(ctx, otherDir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/taken",
		Path:       "skills/taken",
	}, VersionInput{})
	require.NoError(t, err)
	require.NotEmpty(t, otherVersion.SkillId)

	_, err = library.BindGitHubSource(ctx, localVersion.SkillId, "https://github.com/example/taken", "skills/taken", "main")
	require.ErrorIs(t, err, ErrConflict)

	_, err = library.BindGitHubSource(ctx, localVersion.SkillId, "https://example.com/not-github/repo", "", "")
	require.ErrorIs(t, err, ErrInvalid)

	_, err = library.BindGitHubSource(ctx, localVersion.SkillId, "https://github.com/example/skills", "../bad", "")
	require.ErrorIs(t, err, ErrInvalid)

	details, err := library.BindGitHubSource(ctx, localVersion.SkillId, "https://github.com/Example/Skills.git", "/skills/local-skill/", "main")
	require.NoError(t, err)
	require.Equal(t, "github", details.Skill.ImportKind)
	require.Equal(t, "https://github.com/example/skills", details.Skill.RepositoryUrl)
	require.Equal(t, "skills/local-skill", details.Skill.RepositoryPath)
	require.Equal(t, "https://github.com/example/skills", details.Skill.UpstreamUrl)

	foundID, err := library.FindGitHubSkill(ctx, "https://github.com/example/skills", "skills/local-skill")
	require.NoError(t, err)
	require.Equal(t, localVersion.SkillId, foundID)

	status, err := library.UpdateStatus(ctx, localVersion.SkillId)
	require.NoError(t, err)
	require.Equal(t, "follow", status.Entry.Policy)
	require.Equal(t, "main", status.Entry.SourceRef)
}
