package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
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
	_, err = library.SaveWorkspaceVersion(ctx, workspace, original.SkillId, linked.WorkspaceDigest, false, ContributionProject{})
	require.ErrorIs(t, err, ErrConflict)
	saved, err := library.SaveWorkspaceVersion(ctx, workspace, original.SkillId, local.WorkspaceDigest, false, ContributionProject{})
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

	updates, err := library.ListWorkspaceUpdates(workspace)
	require.NoError(t, err)
	require.Len(t, updates, 1)
	item := updates[0]
	other, err := library.ListWorkspaceUpdates(source)
	require.NoError(t, err)
	require.Empty(t, other)
	_, err = library.RestoreWorkspaceUpdate(ctx, source, item.ID)
	require.ErrorIs(t, err, ErrConflict)

	write(workspace, "edited after update")
	_, err = library.RestoreWorkspaceUpdate(ctx, item.Directory, item.ID)
	require.ErrorIs(t, err, ErrConflict)
	body, err = os.ReadFile(filepath.Join(workspace, "SKILL.md"))
	require.NoError(t, err)
	require.Contains(t, string(body), "edited after update")

	write(workspace, "remote")
	previous, err := library.RestoreWorkspaceUpdate(ctx, item.Directory, item.ID)
	require.NoError(t, err)
	require.Equal(t, conflict.WorkspaceDigest, previous.WorkspaceDigest)
	require.Equal(t, conflict.State, previous.State)

	updates, err = library.ListWorkspaceUpdates(workspace)
	require.NoError(t, err)
	require.Len(t, updates, 2)
	require.True(t, updates[0].Restored)
	redone, err := library.RestoreWorkspaceUpdate(ctx, item.Directory, updates[0].ID)
	require.NoError(t, err)
	require.Equal(t, applied.WorkspaceDigest, redone.WorkspaceDigest)

	require.NoError(t, os.WriteFile(filepath.Join(library.snapshots, "workspace-recovery", item.ID+".zip"), []byte("damaged"), 0600))
	_, err = library.RestoreWorkspaceUpdate(ctx, item.Directory, item.ID)
	require.ErrorIs(t, err, ErrInvalid)

	require.NoError(t, library.DeleteWorkspaceLink(ctx, workspace))
	unlinked, err := library.WorkspaceLink(ctx, workspace)
	require.NoError(t, err)
	require.False(t, unlinked.Linked)
}

func TestWorkspaceLinkWithoutBaseAndSymlink(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source, workspace := t.TempDir(), t.TempDir()
	for _, v := range []struct {
		dir  string
		body string
	}{{source, "a"}, {workspace, "b"}} {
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

func TestApplicationBackupRestoresLinksWithImportedSkills(t *testing.T) {
	ctx := context.Background()
	source := testSQLiteLibrary(t)
	directory := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(directory, "SKILL.md"), []byte("---\nname: example\n---\ncontent"), 0600))
	version, _, err := source.saveDirectory(ctx, directory, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	status, err := source.WorkspaceLink(ctx, directory)
	require.NoError(t, err)
	_, err = source.SetWorkspaceLink(ctx, directory, version.SkillId, status.WorkspaceDigest)
	require.NoError(t, err)
	require.NoError(t, source.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(version.SkillId)
		if err != nil {
			return err
		}
		return addContribution(tx, skill, ContributionProject{
			Name: "project",
			Path: directory,
		})
	}))
	ordinary, err := source.ExportBackup(ctx, false)
	require.NoError(t, err)
	ordinaryArchive, err := parseBackup(ordinary)
	require.NoError(t, err)
	require.Empty(t, ordinaryArchive.WorkspaceLinks)
	backup, err := source.ExportBackup(ctx, true)
	require.NoError(t, err)
	archive, err := parseBackup(backup)
	require.NoError(t, err)
	require.Len(t, archive.WorkspaceLinks, 1)
	directory = archive.WorkspaceLinks[0].Directory
	target := testSQLiteLibrary(t)
	preview, err := target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, nil)
	require.NoError(t, err)
	restoredSkill, err := target.store.Skill(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "project", ContributionProjects(restoredSkill.ContributionProjects)[0].Name)
	link, err := target.store.WorkspaceLink(ctx, directory)
	require.NoError(t, err)
	require.Equal(t, version.SkillId, link.SkillID)
	preview, err = target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, []BackupChoice{{
		SkillID: version.SkillId,
		Action:  "add",
	}})
	require.NoError(t, err)
	preserved, err := target.store.WorkspaceLink(ctx, directory)
	require.NoError(t, err)
	require.Equal(t, link, preserved)
	require.NoError(t, target.store.DeleteWorkspaceLink(ctx, directory))
	preview, err = target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, []BackupChoice{{
		SkillID: version.SkillId,
		Action:  "add",
	}})
	require.NoError(t, err)
	link, err = target.store.WorkspaceLink(ctx, directory)
	require.NoError(t, err)
	require.NotEqual(t, version.SkillId, link.SkillID)
	_, err = target.Skill(ctx, link.SkillID)
	require.NoError(t, err)

	require.NoError(t, target.store.DeleteWorkspaceLink(ctx, directory))
	preview, err = target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, []BackupChoice{{
		SkillID: version.SkillId,
		Action:  "skip",
	}})
	require.NoError(t, err)
	_, err = target.store.WorkspaceLink(ctx, directory)
	require.Error(t, err)

	preview, err = target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, []BackupChoice{{
		SkillID:  version.SkillId,
		Action:   "merge",
		TargetID: link.SkillID,
	}})
	require.NoError(t, err)
	merged, err := target.store.WorkspaceLink(ctx, directory)
	require.NoError(t, err)
	require.Equal(t, link.SkillID, merged.SkillID)
}
