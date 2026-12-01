package service

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestPreviewGitHubDirectoryScansNestedSkills(t *testing.T) {
	root := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(root, "SKILL.md"), []byte("---\nname: root-skill\ndescription: Root skill\n---\n"), 0600))
	nested := filepath.Join(root, "skills", "nested-skill")
	require.NoError(t, os.MkdirAll(nested, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(nested, "SKILL.md"), []byte("---\nname: nested-skill\ndescription: Nested skill\n---\n"), 0600))

	standard, err := previewGitHubDirectory(root, "", "commit", false, false)
	require.NoError(t, err)
	require.Len(t, standard.Items, 1)
	require.Equal(t, "root-skill", standard.Items[0].Name)

	recursive, err := previewGitHubDirectory(root, "", "commit", false, true)
	require.NoError(t, err)
	require.Len(t, recursive.Items, 2)
	require.Equal(t, "root-skill", recursive.Items[0].Name)
	require.Equal(t, "skills/nested-skill", recursive.Items[1].Path)
}

func TestPreviewGitHubDirectoryReportsLFSPointerManifest(t *testing.T) {
	root := t.TempDir()
	pointer := "version https://git-lfs.github.com/spec/v1\r\noid sha256:" + strings.Repeat("a", 64) + "\r\nsize 1234\r\n"
	require.NoError(t, os.WriteFile(filepath.Join(root, "SKILL.md"), []byte(pointer), 0600))
	var lfs *LFSPointerError
	_, err := ReadManifest(root)
	require.ErrorAs(t, err, &lfs)
	require.Equal(t, "SKILL.md", lfs.Path)
	_, err = previewGitHubDirectory(root, "", "commit", false, false)
	require.ErrorAs(t, err, &lfs)
}
