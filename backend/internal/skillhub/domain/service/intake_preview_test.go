package service

import (
	"os"
	"path/filepath"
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
