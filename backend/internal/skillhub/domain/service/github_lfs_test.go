package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCheckGitHubFilesRejectsOnlySelectedSkillLFSPointers(t *testing.T) {
	root := t.TempDir()
	skill := filepath.Join(root, "skills", "example")
	require.NoError(t, os.MkdirAll(skill, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600))
	pointer := "version https://git-lfs.github.com/spec/v1\noid sha256:" + strings.Repeat("a", 64) + "\nsize 1234\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "unrelated.bin"), []byte(pointer), 0600))
	require.NoError(t, checkGitHubFiles(skill))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "notes.txt"), []byte("version https://git-lfs.github.com/spec/v1\nexample documentation"), 0600))
	require.NoError(t, checkGitHubFiles(skill))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "asset.bin"), []byte(pointer), 0600))
	var lfs *GitHubLFSError
	require.ErrorAs(t, checkGitHubFiles(skill), &lfs)
	require.Equal(t, "asset.bin", lfs.Path)
	library := NewLibrary(LibraryDeps{SnapshotDir: t.TempDir()})
	_, _, err := library.saveDirectory(context.Background(), skill, "", Source{Kind: "github"}, VersionInput{})
	require.ErrorAs(t, err, &lfs)
}
