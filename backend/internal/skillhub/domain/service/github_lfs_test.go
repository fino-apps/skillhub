package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSkillImportsRejectOnlyPointersInSelectedDirectory(t *testing.T) {
	root := t.TempDir()
	skill := filepath.Join(root, "skills", "example")
	require.NoError(t, os.MkdirAll(skill, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600))
	pointer := "version https://git-lfs.github.com/spec/v1\noid sha256:" + strings.Repeat("a", 64) + "\nsize 1234\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "unrelated.bin"), []byte(pointer), 0600))
	require.NoError(t, checkSkillFiles(skill))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "notes.txt"), []byte("version https://git-lfs.github.com/spec/v1\nexample documentation"), 0600))
	require.NoError(t, checkSkillFiles(skill))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "asset.bin"), []byte(pointer), 0600))
	var lfs *LFSPointerError
	require.ErrorAs(t, checkSkillFiles(skill), &lfs)
	require.Equal(t, "asset.bin", lfs.Path)
	library := NewLibrary(LibraryDeps{SnapshotDir: t.TempDir()})
	for _, kind := range []string{"github", "folder", "zip", "directory_upload"} {
		_, _, err := library.saveDirectory(context.Background(), skill, "", Source{Kind: kind}, VersionInput{})
		require.ErrorAs(t, err, &lfs, kind)
	}
	_, err := library.PreviewWorkspaceImport(context.Background(), skill)
	require.ErrorAs(t, err, &lfs)

	archive, _, err := Archive(skill)
	require.NoError(t, err)
	library = NewLibrary(LibraryDeps{SnapshotDir: t.TempDir(), UploadDir: t.TempDir()})
	upload, err := library.StageArchive(archive)
	require.NoError(t, err)
	result, err := library.ImportArchive(context.Background(), upload.ID, "", []string{upload.Items[0].Path}, ArchiveImportOptions{})
	require.NoError(t, err)
	require.Zero(t, result.Added)
	require.Len(t, result.Failures, 1)
	require.ErrorAs(t, result.Failures[0].Err, &lfs)
}
