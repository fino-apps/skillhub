package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestWorkspaceLinkLifecycle(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source, workspace := t.TempDir(), t.TempDir()
	write := func(dir, body string) {
		t.Helper()
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: example\n---\n"+body), 0600))
	}
	write(source, "one")
	write(workspace, "one")
	original, _, err := library.saveDirectory(ctx, source, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	initial, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	require.False(t, initial.Linked)
	linked, err := library.SetWorkspaceLink(ctx, workspace, original.SkillId, initial.WorkspaceDigest)
	require.NoError(t, err)
	require.Equal(t, "equal", linked.State)
	require.NotEmpty(t, linked.BaseDigest)
	write(workspace, "local")
	local, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	require.Equal(t, "workspace_changed", local.State)
	_, err = library.SaveWorkspaceVersion(ctx, workspace, original.SkillId, linked.WorkspaceDigest, false)
	require.ErrorIs(t, err, ErrConflict)
	saved, err := library.SaveWorkspaceVersion(ctx, workspace, original.SkillId, local.WorkspaceDigest, false)
	require.NoError(t, err)
	require.Equal(t, "target_changed", saved.State)
	write(source, "remote")
	newer, _, err := library.saveDirectory(ctx, source, original.SkillId, Source{Kind: "folder"}, VersionInput{MakeDefault: true})
	require.NoError(t, err)
	before, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	require.Equal(t, "target_changed", before.State)
	write(workspace, "later")
	conflict, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	require.Equal(t, "both_changed", conflict.State)
	_, err = library.ApplyWorkspaceVersion(ctx, workspace, original.SkillId, string(newer.ID), before.WorkspaceDigest)
	require.ErrorIs(t, err, ErrConflict)
	require.NoError(t, os.Mkdir(filepath.Join(workspace, ".git"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(workspace, ".git", "config"), []byte("keep"), 0600))
	applied, err := library.ApplyWorkspaceVersion(ctx, workspace, original.SkillId, string(newer.ID), conflict.WorkspaceDigest)
	require.NoError(t, err)
	require.Equal(t, "equal", applied.State)
	body, err := os.ReadFile(filepath.Join(workspace, "SKILL.md"))
	require.NoError(t, err)
	require.Contains(t, string(body), "remote")
	_, err = os.Stat(filepath.Join(workspace, ".git", "config"))
	require.NoError(t, err)
	backups, err := os.ReadDir(filepath.Join(library.snapshots, "workspace-recovery"))
	require.NoError(t, err)
	require.Len(t, backups, 1)
	backup, err := os.ReadFile(filepath.Join(library.snapshots, "workspace-recovery", backups[0].Name()))
	require.NoError(t, err)
	restored := t.TempDir()
	require.NoError(t, Unpack(backup, restored))
	body, err = os.ReadFile(filepath.Join(restored, "SKILL.md"))
	require.NoError(t, err)
	require.Contains(t, string(body), "later")
	require.NoError(t, library.DeleteWorkspaceLink(ctx, workspace))
	unlinked, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	require.False(t, unlinked.Linked)
}

func TestWorkspaceLinkWithoutBaseAndSymlink(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source, workspace := t.TempDir(), t.TempDir()
	for _, v := range []struct{ dir, body string }{{source, "a"}, {workspace, "b"}} {
		require.NoError(t, os.WriteFile(filepath.Join(v.dir, "SKILL.md"), []byte("---\nname: same\n---\n"+v.body), 0600))
	}
	original, _, err := library.saveDirectory(ctx, source, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	initial, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	linked, err := library.SetWorkspaceLink(ctx, workspace, original.SkillId, initial.WorkspaceDigest)
	require.NoError(t, err)
	require.Equal(t, "no_base", linked.State)
	path := filepath.Join(t.TempDir(), "link")
	require.NoError(t, os.Symlink(workspace, path))
	_, err = library.ApplyWorkspaceVersion(ctx, path, original.SkillId, string(original.ID), linked.WorkspaceDigest)
	require.Error(t, err)
}

func TestWorkspaceUpdateProtectsGitWorktreeFile(t *testing.T) {
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".git"), []byte("gitdir: elsewhere"), 0600))
	files, err := Files(dir)
	require.NoError(t, err)
	require.Equal(t, []string{"SKILL.md"}, files)
	require.NoError(t, protectGitFiles(dir, []string{"SKILL.md"}))
	require.Error(t, protectGitFiles(dir, nil))
	require.NoError(t, os.MkdirAll(filepath.Join(dir, "nested", ".git"), 0700))
	require.Error(t, protectGitFiles(dir, []string{"nested"}))
}
