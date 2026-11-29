package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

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
	_, created, err = library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "skip", "")
	require.NoError(t, err)
	require.False(t, created)
	write(project, "sample", "different")
	_, _, err = library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "new", "")
	require.ErrorIs(t, err, ErrConflict)
	preview, err = library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.True(t, preview.Candidates[0].SameName)
	require.Empty(t, preview.Candidates[0].MatchingVersionID)
	version, created, err := library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "version", original.SkillId)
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
	_, _, err = library.CommitWorkspaceImport(ctx, dir, preview.Digest, preview.Revision, "new", "")
	require.ErrorIs(t, err, ErrConflict)
}

func TestWorkspaceImportReusesAndRepairsGitHubSnapshot(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source, project := t.TempDir(), t.TempDir()
	for _, dir := range []string{source, project} {
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\nbody"), 0600))
	}
	original, created, err := library.saveDirectory(ctx, source, "", Source{Kind: "github", Repository: "https://github.com/example/repo", Commit: "0123456789012345678901234567890123456789"}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)
	preview, err := library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.True(t, preview.Candidates[0].SnapshotAvailable)
	version, created, err := library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "version", original.SkillId)
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, original.ID, version.ID)
	require.NoError(t, os.WriteFile(library.snapshotPath(string(original.ID)), []byte("corrupt"), 0600))
	preview, err = library.PreviewWorkspaceImport(ctx, project)
	require.NoError(t, err)
	require.False(t, preview.Candidates[0].SnapshotAvailable)
	version, created, err = library.CommitWorkspaceImport(ctx, project, preview.Digest, preview.Revision, "version", original.SkillId)
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, original.ID, version.ID)
	archive, err := library.ReadArchive(version)
	require.NoError(t, err)
	require.NoError(t, validateBackupSnapshot(archive, preview.Digest))
}
