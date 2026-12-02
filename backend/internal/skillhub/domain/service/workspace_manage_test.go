package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestManageWorkspaceSkill(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := filepath.Join(t.TempDir(), "skills")
	created, err := library.ManageWorkspaceSkill(ctx, "create", root, "my-skill", "Use: test", "", "", "", "")
	require.NoError(t, err)
	manifest, err := ReadManifest(created)
	require.NoError(t, err)
	require.Equal(t, "Use: test", manifest.Description)
	_, err = library.ManageWorkspaceSkill(ctx, "create", root, "my-skill", "test", "", "", "", "")
	require.Error(t, err)
	original, _, err := library.saveDirectory(ctx, created, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	target := filepath.Join(t.TempDir(), "other")
	installed, err := library.ManageWorkspaceSkill(ctx, "install", target, "", "", original.SkillId, string(original.ID), "", "")
	require.NoError(t, err)
	linked, err := library.WorkspaceLink(ctx, installed)
	require.NoError(t, err)
	require.True(t, linked.Linked)
	require.Equal(t, "equal", linked.State)
	_, err = library.ManageWorkspaceSkill(ctx, "install", target, "", "", original.SkillId, string(original.ID), "", "")
	require.Error(t, err)
	_, err = library.ManageWorkspaceSkill(ctx, "delete", target, "", "", "", "", "../other", linked.WorkspaceDigest)
	require.Error(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(installed, "extra"), []byte("changed"), 0600))
	_, err = library.ManageWorkspaceSkill(ctx, "delete", target, "", "", "", "", filepath.Base(installed), linked.WorkspaceDigest)
	require.ErrorIs(t, err, ErrConflict)
	changed, err := library.WorkspaceLink(ctx, installed)
	require.NoError(t, err)
	// Writers with an already-open file must not lose subsequent edits.
	writer, err := os.OpenFile(filepath.Join(installed, "extra"), os.O_APPEND|os.O_WRONLY, 0)
	require.NoError(t, err)
	recovered, err := library.ManageWorkspaceSkill(ctx, "delete", target, "", "", "", "", filepath.Base(installed), changed.WorkspaceDigest)
	require.NoError(t, err)
	_, err = writer.WriteString(" after removal")
	require.NoError(t, err)
	require.NoError(t, writer.Close())
	recoveredContent, err := os.ReadFile(filepath.Join(recovered, "extra"))
	require.NoError(t, err)
	require.Equal(t, "changed after removal", string(recoveredContent))
	scanned, err := ScanWorkspace(target)
	require.NoError(t, err)
	require.Empty(t, scanned)
	_, err = os.Stat(installed)
	require.True(t, os.IsNotExist(err))
	_, err = library.Version(ctx, original.SkillId, string(original.ID))
	require.NoError(t, err)
	backups, err := os.ReadDir(filepath.Join(library.snapshots, "workspace-recovery"))
	require.NoError(t, err)
	require.Len(t, backups, 1)
}

func TestApplyWorkspaceHistoricalVersion(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source, root := t.TempDir(), t.TempDir()
	file := filepath.Join(source, "SKILL.md")
	require.NoError(t, os.WriteFile(file, []byte("---\nname: example\n---\none"), 0600))
	first, _, err := library.saveDirectory(ctx, source, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(file, []byte("---\nname: example\n---\ntwo"), 0600))
	second, _, err := library.saveDirectory(ctx, source, first.SkillId, Source{Kind: "folder"}, VersionInput{MakeDefault: true})
	require.NoError(t, err)
	installed, err := library.ManageWorkspaceSkill(ctx, "install", root, "", "", first.SkillId, string(second.ID), "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, installed)
	require.NoError(t, err)
	_, err = library.ApplyWorkspaceVersion(ctx, installed, first.SkillId, string(first.ID), status.WorkspaceDigest)
	require.NoError(t, err)
	body, err := os.ReadFile(filepath.Join(installed, "SKILL.md"))
	require.NoError(t, err)
	require.Contains(t, string(body), "one")
}
