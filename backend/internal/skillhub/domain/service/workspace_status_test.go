package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestListWorkspaceStatuses(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)

	// 1. Save two skills to library: one for exact match & link, one for name match.
	exactSrc := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(exactSrc, "SKILL.md"), []byte("---\nname: exact-skill\ndescription: Exact\n---\n"), 0600))
	exactVersion, _, err := library.saveDirectory(ctx, exactSrc, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)

	nameSrc := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(nameSrc, "SKILL.md"), []byte("---\nname: name-skill\ndescription: Library version\n---\n"), 0600))
	nameVersion, _, err := library.saveDirectory(ctx, nameSrc, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)

	// 2. Prepare workspace directories.
	ws := t.TempDir()

	linkedDir := filepath.Join(ws, "linked")
	require.NoError(t, os.MkdirAll(linkedDir, 0755))
	require.NoError(t, os.WriteFile(filepath.Join(linkedDir, "SKILL.md"), []byte("---\nname: exact-skill\ndescription: Exact\n---\n"), 0600))
	_, linkedDigest, err := Archive(linkedDir)
	require.NoError(t, err)
	_, err = library.SetWorkspaceLink(ctx, linkedDir, exactVersion.SkillId, linkedDigest)
	require.NoError(t, err)

	exactUnlinkedDir := filepath.Join(ws, "exact-unlinked")
	require.NoError(t, os.MkdirAll(exactUnlinkedDir, 0755))
	require.NoError(t, os.WriteFile(filepath.Join(exactUnlinkedDir, "SKILL.md"), []byte("---\nname: exact-skill\ndescription: Exact\n---\n"), 0600))

	nameUnlinkedDir := filepath.Join(ws, "name-unlinked")
	require.NoError(t, os.MkdirAll(nameUnlinkedDir, 0755))
	require.NoError(t, os.WriteFile(filepath.Join(nameUnlinkedDir, "SKILL.md"), []byte("---\nname: name-skill\ndescription: Local modified\n---\n"), 0600))

	freshDir := filepath.Join(ws, "fresh")
	require.NoError(t, os.MkdirAll(freshDir, 0755))
	require.NoError(t, os.WriteFile(filepath.Join(freshDir, "SKILL.md"), []byte("---\nname: brand-new\ndescription: New\n---\n"), 0600))

	missingDir := filepath.Join(ws, "missing")

	statuses, err := library.ListWorkspaceStatuses(ctx, []string{
		linkedDir,
		exactUnlinkedDir,
		nameUnlinkedDir,
		freshDir,
		missingDir,
	})
	require.NoError(t, err)
	require.Len(t, statuses, 5)

	require.True(t, statuses[0].Linked)
	require.Equal(t, exactVersion.SkillId, statuses[0].SkillID)
	require.Equal(t, "equal", statuses[0].State)
	require.Empty(t, statuses[0].LibraryMatch)

	require.False(t, statuses[1].Linked)
	require.Equal(t, "exact", statuses[1].LibraryMatch)
	require.Equal(t, exactVersion.SkillId, statuses[1].LibrarySkillID)
	require.Equal(t, "exact-skill", statuses[1].LibrarySkillName)

	require.False(t, statuses[2].Linked)
	require.Equal(t, "name", statuses[2].LibraryMatch)
	require.Equal(t, nameVersion.SkillId, statuses[2].LibrarySkillID)
	require.Equal(t, "name-skill", statuses[2].LibrarySkillName)

	require.False(t, statuses[3].Linked)
	require.Empty(t, statuses[3].LibraryMatch)
	require.Empty(t, statuses[3].LibrarySkillID)

	require.NotEmpty(t, statuses[4].Error)
}
