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
	library = NewLibrary(LibraryDeps{
		SnapshotDir: t.TempDir(),
		UploadDir:   t.TempDir(),
	})
	upload, err := library.StageArchive(archive)
	require.NoError(t, err)
	result, err := library.ImportArchive(context.Background(), upload.ID, "", []string{upload.Items[0].Path}, ArchiveImportOptions{})
	require.NoError(t, err)
	require.Zero(t, result.Added)
	require.Len(t, result.Failures, 1)
	require.ErrorAs(t, result.Failures[0].Err, &lfs)
}

func TestScanReportsPointerManifestAlongsideValidSkill(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"valid", "pointer"} {
		require.NoError(t, os.Mkdir(filepath.Join(root, name), 0700))
	}
	require.NoError(t, os.WriteFile(filepath.Join(root, "valid", "SKILL.md"), []byte("---\nname: valid-skill\n---\n"), 0600))
	pointer := "version https://git-lfs.github.com/spec/v1\noid sha256:" + strings.Repeat("a", 64) + "\nsize 1234\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "pointer", "SKILL.md"), []byte(pointer), 0600))
	items, err := ScanWorkspace(root)
	require.NoError(t, err)
	require.Len(t, items, 2)
	require.Equal(t, "pointer", items[0].Path)
	require.Contains(t, items[0].Problem, "Git LFS")
	require.Equal(t, "valid-skill", items[1].Name)
	require.Empty(t, items[1].Problem)

	preview, err := previewGitHubDirectory(root, "", "commit", false, true)
	require.NoError(t, err)
	require.Len(t, preview.Items, 2)
	require.Contains(t, preview.Items[0].Problem, "Git LFS")

	archive, _, err := Archive(root)
	require.NoError(t, err)
	library := NewLibrary(LibraryDeps{
		SnapshotDir: t.TempDir(),
		UploadDir:   t.TempDir(),
	})
	upload, err := library.StageArchive(archive)
	require.NoError(t, err)
	require.Len(t, upload.Items, 2)
	require.Contains(t, upload.Items[0].Problem, "Git LFS")
}
