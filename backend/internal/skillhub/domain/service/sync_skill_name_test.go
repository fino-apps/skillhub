package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

func TestSearchNormalizesSeparators(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)

	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: code-review\ndescription: Automated pull_request   checks\n---\n"), 0o600))
	version, created, err := library.saveDirectory(ctx, dir, "", Source{
		Kind: "local",
		InitialMetadata: Metadata{
			Purpose: "Review code_changes",
			Tags:    []string{"best-practice"},
		},
	}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)

	for _, query := range []string{
		"code-review",
		"code_review",
		"code review",
		"CODE   REVIEW",
		"code - review",
		"pull request",
		"pull-request",
		"code changes",
		"best practice",
	} {
		t.Run(query, func(t *testing.T) {
			count, err := library.CountSkills(ctx, repo.SkillFilter{Keyword: query})
			require.NoError(t, err)
			require.EqualValues(t, 1, count)

			rows, _, err := library.Skills(ctx, repo.SkillFilter{Keyword: query}, 10, "")
			require.NoError(t, err)
			require.Len(t, rows, 1)
			require.Equal(t, version.SkillId, string(rows[0].Skill.ID))
		})
	}
}

func TestSyncSkillNamePreservesIdentityAndLinks(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)

	dirA := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dirA, "SKILL.md"), []byte("---\nname: foo\ndescription: first\n---\n"), 0o600))
	versionA, _, err := library.saveDirectory(ctx, dirA, "", Source{
		Kind: "local",
		InitialMetadata: Metadata{
			Category: "dev",
			Notes:    "keep me",
			Tags:     []string{"alpha"},
		},
	}, VersionInput{})
	require.NoError(t, err)

	dirB := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dirB, "SKILL.md"), []byte("---\nname: taken\ndescription: second\n---\n"), 0o600))
	_, _, err = library.saveDirectory(ctx, dirB, "", Source{Kind: "local"}, VersionInput{})
	require.NoError(t, err)

	workspaceParent := t.TempDir()
	matchingDir := filepath.Join(workspaceParent, "foo")
	customDir := filepath.Join(workspaceParent, "custom-folder")
	require.NoError(t, os.MkdirAll(matchingDir, 0o755))
	require.NoError(t, os.MkdirAll(customDir, 0o755))
	require.NoError(t, library.store.PutWorkspaceLink(ctx, repo.WorkspaceLink{
		ID:         "01950000-0000-7000-8000-000000000001",
		Directory:  matchingDir,
		SkillID:    versionA.SkillId,
		BaseDigest: "sha256:aaa",
	}))
	require.NoError(t, library.store.PutWorkspaceLink(ctx, repo.WorkspaceLink{
		ID:         "01950000-0000-7000-8000-000000000002",
		Directory:  customDir,
		SkillID:    versionA.SkillId,
		BaseDigest: "sha256:bbb",
	}))

	_, err = library.SyncSkillName(ctx, versionA.SkillId, "TAKEN", false)
	require.ErrorIs(t, err, ErrConflict)

	_, err = library.SyncSkillName(ctx, versionA.SkillId, "bad/name", false)
	require.ErrorIs(t, err, ErrInvalid)

	result, err := library.SyncSkillName(ctx, versionA.SkillId, "bar", true)
	require.NoError(t, err)
	require.Equal(t, versionA.SkillId, string(result.Details.Skill.ID))
	require.Equal(t, "bar", result.Details.Skill.Name)
	require.Equal(t, "dev", result.Details.Skill.Category)
	require.Equal(t, "keep me", result.Details.Skill.Notes)
	require.Equal(t, []string{"alpha"}, result.Details.Tags)
	require.ElementsMatch(t, []string{matchingDir, customDir}, result.LinkedDirectories)
	require.Equal(t, []string{filepath.Join(workspaceParent, "bar")}, result.RenamedDirectories)
	require.Equal(t, []string{customDir}, result.SkippedDirectories)

	_, err = os.Stat(filepath.Join(workspaceParent, "bar"))
	require.NoError(t, err)
	_, err = os.Stat(matchingDir)
	require.True(t, os.IsNotExist(err))

	link, err := library.store.WorkspaceLink(ctx, filepath.Join(workspaceParent, "bar"))
	require.NoError(t, err)
	require.Equal(t, versionA.SkillId, link.SkillID)
}
