package service

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestUploadIdenticalVersionOrSeparateSkill(t *testing.T) {
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	original, _, err := library.saveDirectory(t.Context(), dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
		Commit:     strings.Repeat("a", 40),
	}, VersionInput{})
	require.NoError(t, err)
	archive, _, err := Archive(dir)
	require.NoError(t, err)
	upload, err := library.StageArchive(archive)
	require.NoError(t, err)
	require.Equal(t, original.ContentDigest, upload.Items[0].ContentDigest)
	paths := []string{upload.Items[0].Path}
	result, err := library.ImportArchive(t.Context(), upload.ID, original.SkillId, paths, ArchiveImportOptions{})
	require.NoError(t, err)
	require.EqualValues(t, 1, result.Existing)
	require.Zero(t, result.Added)
	for i := 0; i < 2; i++ {
		result, err = library.ImportArchive(t.Context(), upload.ID, "", paths, ArchiveImportOptions{CreateSeparate: true})
		require.NoError(t, err)
		require.EqualValues(t, 1, result.Added)
	}
}
