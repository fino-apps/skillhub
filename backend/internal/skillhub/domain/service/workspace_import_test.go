package service

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestWorkspaceImportPreviewAndCommit(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	write := func(dir, name, content string) {
		t.Helper()
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: "+name+"\n---\n"+content), 0600))
	}
	first, project := t.TempDir(), t.TempDir()
	write(first, "sample", "original")
	write(project, "sample", "original")
	original, created, err := library.saveDirectory(ctx, first, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)
	write(first, "sample", "new default")
	_, created, err = library.saveDirectory(ctx, first, original.SkillId, Source{Kind: "folder"}, VersionInput{MakeDefault: true})
	require.NoError(t, err)
	require.True(t, created)
	preview, err := library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.Len(t, preview.Candidates, 1)
	require.Equal(t, string(original.ID), preview.Candidates[0].MatchingVersionID)
	require.True(t, preview.Candidates[0].SnapshotAvailable)
	require.False(t, preview.Candidates[0].SameSource)
	_, created, err = library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "skip", "", ContributionProject{})
	require.NoError(t, err)
	require.False(t, created)
	write(project, "sample", "different")
	_, _, err = library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "new", "", ContributionProject{})
	require.ErrorIs(t, err, ErrConflict)
	preview, err = library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.True(t, preview.Candidates[0].SameName)
	require.Empty(t, preview.Candidates[0].MatchingVersionID)
	version, created, err := library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "version", original.SkillId, ContributionProject{})
	require.NoError(t, err)
	require.True(t, created)
	require.Equal(t, original.SkillId, version.SkillId)
}

func TestWorkspaceImportRejectsChangedLibrary(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir, other := t.TempDir(), t.TempDir()
	for _, path := range []string{dir, other} {
		require.NoError(t, os.WriteFile(filepath.Join(path, "SKILL.md"), []byte("---\nname: sample\n---\nbody"), 0600))
	}
	preview, err := library.PreviewWorkspaceImport(ctx, dir)
	require.NoError(t, err)
	_, _, err = library.saveDirectory(ctx, other, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	_, _, err = library.CommitWorkspaceImport(ctx, dir, preview.Digest, preview.Revision, "new", "", ContributionProject{})
	require.ErrorIs(t, err, ErrConflict)
}

func TestWorkspaceImportReusesAndRepairsGitHubSnapshot(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source, project := t.TempDir(), t.TempDir()
	for _, dir := range []string{source, project} {
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\nbody"), 0600))
	}
	original, created, err := library.saveDirectory(ctx, source, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
		Commit:     "0123456789012345678901234567890123456789",
	}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)
	preview, err := library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.True(t, preview.Candidates[0].SnapshotAvailable)
	version, created, err := library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "version", original.SkillId, ContributionProject{})
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, original.ID, version.ID)
	require.NoError(t, os.WriteFile(library.snapshotPath(string(original.ID)), []byte("corrupt"), 0600))
	preview, err = library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.False(t, preview.Candidates[0].SnapshotAvailable)
	version, created, err = library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "version", original.SkillId, ContributionProject{})
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, original.ID, version.ID)
	archive, err := library.ReadArchive(version)
	require.NoError(t, err)
	require.NoError(t, validateBackupSnapshot(archive, preview.Digest))
}

func TestWorkspaceContribution(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir := filepath.Join(root, "skill")
	require.NoError(t, os.Mkdir(dir, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: example\n---\nexample"), 0600))
	project := ContributionProject{
		Name: "project",
		Path: root,
	}
	preview, err := library.PreviewWorkspaceImport(ctx, dir)
	require.NoError(t, err)
	version, _, err := library.CommitWorkspaceImport(ctx, dir, preview.Digest, preview.Revision, "new", "", project)
	require.NoError(t, err)
	skill, err := library.store.Skill(ctx, version.SkillId)
	require.NoError(t, err)
	projects := ContributionProjects(skill.ContributionProjects)
	require.Len(t, projects, 1)
	require.Equal(t, "project", projects[0].Name)
	preview, err = library.PreviewWorkspaceImport(ctx, dir)
	require.NoError(t, err)
	_, _, err = library.CommitWorkspaceImport(ctx, dir, preview.Digest, preview.Revision, "version", version.SkillId, project)
	require.NoError(t, err)
	skill, err = library.store.Skill(ctx, version.SkillId)
	require.NoError(t, err)
	require.Len(t, ContributionProjects(skill.ContributionProjects), 1)
	_, err = validateContribution(ContributionProject{
		Name: "other",
		Path: t.TempDir(),
	}, dir)
	require.Error(t, err)
}

func TestContributionFailureRollsBackVersion(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "SKILL.md")
	require.NoError(t, os.WriteFile(path, []byte("---\nname: example\n---\none"), 0600))
	original, _, err := library.saveDirectory(ctx, dir, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	require.NoError(t, library.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(original.SkillId)
		if err != nil {
			return err
		}
		skill.ContributionProjects = `[{"name":"old","path":"/` + strings.Repeat("a", 65500) + `"}]`
		return tx.UpdateSkill(skill, "contributionProjects")
	}))
	require.NoError(t, os.WriteFile(path, []byte("---\nname: example\n---\ntwo"), 0600))
	_, _, err = library.saveDirectory(ctx, dir, original.SkillId, Source{Kind: "folder"}, VersionInput{Project: ContributionProject{
		Name: "new",
		Path: "/project",
	}})
	require.ErrorContains(t, err, "贡献项目过多")
	versions, _, err := library.Versions(ctx, original.SkillId, 100, "")
	require.NoError(t, err)
	require.Len(t, versions, 1)
	require.Equal(t, original.ID, versions[0].ID)
}

func TestValidateBackupContributions(t *testing.T) {
	id := model.SkillID(uuid.NewString())
	for _, value := range []string{`invalid`, `null`, `[{"name":"","path":"/project"}]`, `[{"name":"x","path":"relative"}]`, `[{"name":"x","path":"/p"},{"name":"y","path":"/p"}]`} {
		manifest := backupManifest{LibraryData: repo.LibraryData{Skills: []model.SkillSnapshot{{
			ID:                   id,
			ContributionProjects: value,
		}}}}
		require.ErrorContains(t, manifest.validate(map[string]*zip.File{backupManifestName: {}}), "贡献项目")
	}
	manifest := backupManifest{LibraryData: repo.LibraryData{Skills: []model.SkillSnapshot{{
		ID:                   id,
		ContributionProjects: `[{"name":"project","path":"/project"}]`,
	}}}}
	require.NoError(t, manifest.validate(map[string]*zip.File{backupManifestName: {}}))
}
