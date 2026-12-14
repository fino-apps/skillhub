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
	result, err = library.ImportArchive(t.Context(), upload.ID, "", paths, ArchiveImportOptions{CreateSeparate: true})
	require.NoError(t, err)
	require.EqualValues(t, 1, result.Added)
	result, err = library.ImportArchive(t.Context(), upload.ID, "", paths, ArchiveImportOptions{CreateSeparate: true})
	require.NoError(t, err)
	require.EqualValues(t, 1, result.Existing)

	another, err := library.StageArchive(archive)
	require.NoError(t, err)
	result, err = library.ImportArchive(t.Context(), another.ID, "", paths, ArchiveImportOptions{CreateSeparate: true})
	require.NoError(t, err)
	require.EqualValues(t, 1, result.Added)
}

func TestDirectoryUploadMatchesContentsWithoutExecutableBits(t *testing.T) {
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	script := filepath.Join(dir, "run.sh")
	require.NoError(t, os.WriteFile(script, []byte("#!/bin/sh\n"), 0700))
	original, _, err := library.saveDirectory(t.Context(), dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
	}, VersionInput{})
	require.NoError(t, err)

	require.NoError(t, os.Chmod(script, 0600))
	archive, digest, err := Archive(dir)
	require.NoError(t, err)
	require.NotEqual(t, original.ContentDigest, digest)
	upload, err := library.StageArchive(archive)
	require.NoError(t, err)
	result, err := library.ImportArchive(t.Context(), upload.ID, original.SkillId, []string{upload.Items[0].Path}, ArchiveImportOptions{DirectoryUpload: true})
	require.NoError(t, err)
	require.EqualValues(t, 1, result.Existing)
	require.Zero(t, result.Added)

	require.NoError(t, os.WriteFile(script, []byte("#!/bin/sh\necho changed\n"), 0600))
	archive, _, err = Archive(dir)
	require.NoError(t, err)
	upload, err = library.StageArchive(archive)
	require.NoError(t, err)
	result, err = library.ImportArchive(t.Context(), upload.ID, original.SkillId, []string{upload.Items[0].Path}, ArchiveImportOptions{DirectoryUpload: true})
	require.NoError(t, err)
	require.EqualValues(t, 1, result.Added)
}
