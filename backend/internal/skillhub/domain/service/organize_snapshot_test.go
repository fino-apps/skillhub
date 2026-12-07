package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

func TestOrganizeRevisionTracksTagsAndVersions(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	version, _, err := library.saveDirectory(ctx, dir, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	first, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.NotEmpty(t, first.Revision)
	same, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, first.Revision, same.Revision)
	require.NoError(t, library.store.Transaction(ctx, func(tx repo.LibraryTx) error { return tx.ChangeTags(version.SkillId, false, []string{"added"}, nil) }))
	afterTag, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.NotEqual(t, first.Revision, afterTag.Revision)
	category := "documentation"
	require.ErrorIs(t, library.Organize(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: first.Revision, Category: &category}}), ErrConflict)
	require.NoError(t, library.Organize(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: afterTag.Revision, Category: &category}}))
	afterEdit, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, category, afterEdit.Skill.Category)
	require.NotEqual(t, afterTag.Revision, afterEdit.Revision)
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Updated\n---\n"), 0600))
	_, _, err = library.saveDirectory(ctx, dir, version.SkillId, Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	afterVersion, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.NotEqual(t, afterEdit.Revision, afterVersion.Revision)
}

func TestMcpOrganizeRequiresPermissionAndAtomicRevisions(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	create := func() (string, string) {
		dir := t.TempDir()
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))
		version, _, err := library.saveDirectory(ctx, dir, "", Source{Kind: "folder"}, VersionInput{})
		require.NoError(t, err)
		detail, err := library.Detail(ctx, version.SkillId)
		require.NoError(t, err)
		return version.SkillId, detail.Revision
	}
	id1, rev1 := create()
	id2, rev2 := create()
	category := "docs"
	changes := []MetadataChange{{SkillID: id1, Revision: rev1, Category: &category}, {SkillID: id2, Revision: rev2, Category: &category}}
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, changes), ErrMcpWriteDisabled)
	require.NoError(t, library.SetMcpMetadataWriteEnabled(ctx, true))
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, []MetadataChange{changes[0], changes[0]}), ErrInvalid)
	require.NoError(t, library.store.Transaction(ctx, func(tx repo.LibraryTx) error { return tx.ChangeTags(id2, false, []string{"external"}, nil) }))
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, changes), ErrConflict)
	current, err := library.Detail(ctx, id1)
	require.NoError(t, err)
	require.Empty(t, current.Skill.Category)
	current2, err := library.Detail(ctx, id2)
	require.NoError(t, err)
	changes[1].Revision = current2.Revision
	require.NoError(t, library.OrganizeFromMCP(ctx, changes))
	require.NoError(t, library.SetMcpMetadataWriteEnabled(ctx, false))
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, changes), ErrMcpWriteDisabled)
}

func TestMcpOrganizeRejectsDamagedSnapshot(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))
	version, _, err := library.saveDirectory(ctx, dir, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	detail, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.NoError(t, library.SetMcpMetadataWriteEnabled(ctx, true))
	require.NoError(t, os.WriteFile(library.snapshotPath(string(version.ID)), []byte("corrupted"), 0600))
	category := "docs"
	require.ErrorIs(t, library.OrganizeFromMCP(ctx, []MetadataChange{{SkillID: version.SkillId, Revision: detail.Revision, Category: &category}}), ErrConflict)
}
