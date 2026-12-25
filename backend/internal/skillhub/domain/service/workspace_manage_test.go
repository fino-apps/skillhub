package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

type failingWorkspaceLinkStore struct{ repo.Library }

func (s failingWorkspaceLinkStore) PutWorkspaceLink(context.Context, repo.WorkspaceLink) error {
	return errors.New("link write failed")
}

func TestWorkspaceCleanupErrorKeepsCause(t *testing.T) {
	cause := errors.New("private disk details")
	err := workspaceCleanupError("回收站记录清理未完成", cause)
	require.ErrorIs(t, err, cause)
	require.ErrorContains(t, err, "检查目录及磁盘状态")
	require.NotContains(t, err.Error(), cause.Error())
}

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
	resolvedTarget, err := LocalDirectory(target)
	require.NoError(t, err)
	require.Equal(t, filepath.Join(resolvedTarget, workspaceTrashDir), filepath.Dir(filepath.Dir(recovered)))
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
	trash, err := library.ListWorkspaceTrash(target)
	require.NoError(t, err)
	require.Len(t, trash, 1)
	_, err = library.ManageWorkspaceSkill(ctx, "restore", target, "", "", "", "", trash[0].Path, "")
	require.NoError(t, err)
	restored, err := library.WorkspaceLink(ctx, installed)
	require.NoError(t, err)
	require.True(t, restored.Linked)
	require.Equal(t, original.SkillId, restored.SkillID)
	require.Equal(t, "workspace_changed", restored.State)
	trash, err = library.ListWorkspaceTrash(target)
	require.NoError(t, err)
	require.Empty(t, trash)
	backups, err = os.ReadDir(filepath.Join(library.snapshots, "workspace-recovery"))
	require.NoError(t, err)
	require.Empty(t, backups)
}

func TestWorkspaceTrashRestoresDamagedManifest(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "test-skill", "test", "", "", "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	recovered, err := library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "test-skill", status.WorkspaceDigest)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(recovered, "SKILL.md"), []byte("unfinished edit"), 0600))
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, "test-skill", items[0].Name)
	_, err = library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	content, err := os.ReadFile(filepath.Join(dir, "SKILL.md"))
	require.NoError(t, err)
	require.Equal(t, "unfinished edit", string(content))
}

func TestWorkspaceTrashFailedPurgePreservesSnapshot(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "test-skill", "test", "", "", "", "")
	require.NoError(t, err)
	require.NoError(t, os.Mkdir(filepath.Join(dir, "locked"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "locked", "file"), []byte("important"), 0600))
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	recovered, err := library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "test-skill", status.WorkspaceDigest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	locked := filepath.Join(recovered, "locked")
	require.NoError(t, os.Chmod(locked, 0500))
	t.Cleanup(func() {
		_ = os.Chmod(locked, 0700)
	})
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.ErrorIs(t, err, os.ErrPermission)
	require.ErrorContains(t, err, "清理未完成")
	require.ErrorContains(t, err, "访问权限")
	require.NotContains(t, err.Error(), locked)
	backups, err := os.ReadDir(filepath.Join(library.snapshots, "workspace-recovery"))
	require.NoError(t, err)
	require.Len(t, backups, 1)
	items, err = library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, "purging", items[0].State)
	require.FileExists(t, items[0].SnapshotPath)
	_, err = library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	require.ErrorContains(t, err, "永久删除未完成")
	require.NoError(t, os.Chmod(locked, 0700))
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	backups, err = os.ReadDir(filepath.Join(library.snapshots, "workspace-recovery"))
	require.NoError(t, err)
	require.Empty(t, backups)
}

func TestWorkspaceRestoreReportsPartialSuccess(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	source := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(source, "SKILL.md"), []byte("---\nname: linked-skill\ndescription: test\n---\n"), 0600))
	version, _, err := library.saveDirectory(ctx, source, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "install", root, "", "", version.SkillId, string(version.ID), "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", filepath.Base(dir), status.WorkspaceDigest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	library.store = failingWorkspaceLinkStore{Library: library.store}
	result, err := library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	var warning *WorkspaceRestoredWarning
	require.ErrorAs(t, err, &warning)
	require.Contains(t, warning.Message, "文件已恢复")
	require.DirExists(t, result)
	items, err = library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, "missing", items[0].State)
	require.FileExists(t, items[0].SnapshotPath)
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	require.DirExists(t, result)
}

func TestWorkspaceRestoreSnapshotCleanupFailure(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "test-skill", "test", "", "", "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "test-skill", status.WorkspaceDigest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	snapshotDir := filepath.Join(library.snapshots, "workspace-recovery")
	require.NoError(t, os.Chmod(snapshotDir, 0500))
	t.Cleanup(func() {
		_ = os.Chmod(snapshotDir, 0700)
	})
	restored, err := library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	var warning *WorkspaceRestoredWarning
	require.ErrorAs(t, err, &warning)
	require.Contains(t, warning.Message, "快照清理失败")
	require.DirExists(t, restored)
	items, err = library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, "missing", items[0].State)
	require.FileExists(t, items[0].SnapshotPath)
	require.NoError(t, os.Chmod(snapshotDir, 0700))
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	require.DirExists(t, restored)
}

func TestWorkspaceTrashMultipleAndNested(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	for _, parent := range []string{"first", "second"} {
		dir := filepath.Join(root, parent, "shared-skill")
		require.NoError(t, os.MkdirAll(dir, 0700))
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: shared-skill\ndescription: test\n---\n"), 0600))
		status, err := library.WorkspaceLink(ctx, dir)
		require.NoError(t, err)
		_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", filepath.Join(parent, "shared-skill"), status.WorkspaceDigest)
		require.NoError(t, err)
	}
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 2)
	require.NotEqual(t, items[0].Path, items[1].Path)
	for _, item := range items {
		_, err := library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", item.Path, "")
		require.NoError(t, err)
		require.DirExists(t, filepath.Join(root, item.OriginalPath))
	}
}

func TestWorkspaceTrashRejectsSymlink(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "test-skill", "test", "", "", "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	require.NoError(t, os.Symlink(t.TempDir(), filepath.Join(root, workspaceTrashDir)))
	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "test-skill", status.WorkspaceDigest)
	require.Error(t, err)
	require.DirExists(t, dir)
}

func TestWorkspaceTrashRejectsMetadataOutsideRoot(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "test-skill", "test", "", "", "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	recovered, err := library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "test-skill", status.WorkspaceDigest)
	require.NoError(t, err)

	metadata := filepath.Join(filepath.Dir(recovered), "metadata.json")
	data, err := os.ReadFile(metadata)
	require.NoError(t, err)
	external := filepath.Join(t.TempDir(), "metadata.json")
	require.NoError(t, os.WriteFile(external, data, 0600))
	require.NoError(t, os.Remove(metadata))
	require.NoError(t, os.Symlink(external, metadata))

	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Empty(t, items)
}

func TestWorkspaceTrashConflictAndPurge(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "old-skill", "test", "", "", "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	recovered, err := library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "old-skill", status.WorkspaceDigest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.NoError(t, os.Mkdir(filepath.Join(root, "old-skill"), 0700))
	_, err = library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	require.Error(t, err)
	require.DirExists(t, recovered)
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", "../outside", "")
	require.Error(t, err)
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	require.NoDirExists(t, recovered)
	require.DirExists(t, filepath.Join(root, "old-skill"))
}

func TestWorkspaceTrashPurgeRemovesItsSnapshot(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	dir, err := library.ManageWorkspaceSkill(ctx, "create", root, "purge-me", "test", "", "", "", "")
	require.NoError(t, err)
	status, err := library.WorkspaceLink(ctx, dir)
	require.NoError(t, err)
	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "purge-me", status.WorkspaceDigest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	backups, err := os.ReadDir(filepath.Join(library.snapshots, "workspace-recovery"))
	require.NoError(t, err)
	require.Empty(t, backups)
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

func TestManageWorkspaceSkillSymlinkDeleteRestorePurge(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	targetRoot := t.TempDir()
	target := filepath.Join(targetRoot, "ego-browser")
	require.NoError(t, os.MkdirAll(filepath.Join(target, ".git"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(target, "SKILL.md"), []byte("---\nname: ego-browser\ndescription: test\n---\n"), 0600))

	linkPath := filepath.Join(root, "ego-browser")
	require.NoError(t, os.Symlink(target, linkPath))

	status, err := library.WorkspaceLink(ctx, linkPath)
	require.NoError(t, err)

	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "ego-browser", "wrong-digest")
	require.ErrorIs(t, err, ErrConflict)
	require.DirExists(t, target)

	recovered, err := library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "ego-browser", status.WorkspaceDigest)
	require.NoError(t, err)
	require.DirExists(t, target)
	require.FileExists(t, filepath.Join(target, "SKILL.md"))
	_, err = os.Lstat(linkPath)
	require.True(t, os.IsNotExist(err))

	recoveredInfo, err := os.Lstat(recovered)
	require.NoError(t, err)
	require.NotZero(t, recoveredInfo.Mode()&os.ModeSymlink)
	gotTarget, err := os.Readlink(recovered)
	require.NoError(t, err)
	require.Equal(t, target, gotTarget)

	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, "ego-browser", items[0].Name)
	require.Equal(t, "ready", items[0].State)
	require.True(t, items[0].Symlink)
	require.Equal(t, target, items[0].LinkTarget)
	require.Empty(t, items[0].SnapshotPath)

	restored, err := library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	require.Equal(t, filepath.Join(mustEvalSymlinks(t, root), "ego-browser"), restored)
	restoredTarget, err := os.Readlink(linkPath)
	require.NoError(t, err)
	require.Equal(t, target, restoredTarget)

	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "ego-browser", status.WorkspaceDigest)
	require.NoError(t, err)
	items, err = library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)

	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	require.DirExists(t, target)
	require.FileExists(t, filepath.Join(target, "SKILL.md"))
	trash, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Empty(t, trash)
}

func TestManageWorkspaceSkillRejectsNestedUnderSymlinkParent(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	root := t.TempDir()
	targetParent := t.TempDir()
	nested := filepath.Join(targetParent, "nested-skill")
	require.NoError(t, os.MkdirAll(nested, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(nested, "SKILL.md"), []byte("---\nname: nested-skill\ndescription: test\n---\n"), 0600))
	require.NoError(t, os.Symlink(targetParent, filepath.Join(root, "linked-parent")))

	status, err := library.WorkspaceLink(ctx, filepath.Join(root, "linked-parent", "nested-skill"))
	require.NoError(t, err)

	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", filepath.Join("linked-parent", "nested-skill"), status.WorkspaceDigest)
	require.ErrorContains(t, err, "上级目录包含符号链接")
	require.DirExists(t, nested)
}

func TestManageWorkspaceSkillRelativeSymlinkAndPreservesTargetLink(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	base := t.TempDir()
	root := filepath.Join(base, "workspace")
	target := filepath.Join(base, "real-skills", "rel-skill")
	require.NoError(t, os.MkdirAll(root, 0700))
	require.NoError(t, os.MkdirAll(target, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(target, "SKILL.md"), []byte("---\nname: rel-skill\ndescription: test\n---\n"), 0600))

	version, _, err := library.saveDirectory(ctx, target, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	resolvedTarget, err := LocalDirectory(target)
	require.NoError(t, err)
	require.NoError(t, library.store.PutWorkspaceLink(ctx, repo.WorkspaceLink{
		ID:         "target-link-id",
		Directory:  resolvedTarget,
		SkillID:    version.SkillId,
		BaseDigest: version.ContentDigest,
	}))

	relTarget := filepath.Join("..", "real-skills", "rel-skill")
	linkPath := filepath.Join(root, "rel-skill")
	require.NoError(t, os.Symlink(relTarget, linkPath))

	status, err := library.WorkspaceLink(ctx, linkPath)
	require.NoError(t, err)
	require.True(t, status.Linked)

	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "rel-skill", status.WorkspaceDigest)
	require.NoError(t, err)

	// Target directory and its WorkspaceLink remain intact.
	targetStatus, err := library.WorkspaceLink(ctx, target)
	require.NoError(t, err)
	require.True(t, targetStatus.Linked)
	require.Equal(t, version.SkillId, targetStatus.SkillID)

	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.True(t, items[0].Symlink)
	require.Equal(t, relTarget, items[0].LinkTarget)

	// Restoring re-establishes the relative link so it resolves again from root.
	_, err = library.ManageWorkspaceSkill(ctx, "restore", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	gotTarget, err := os.Readlink(linkPath)
	require.NoError(t, err)
	require.Equal(t, relTarget, gotTarget)
	restoredStatus, err := library.WorkspaceLink(ctx, linkPath)
	require.NoError(t, err)
	require.True(t, restoredStatus.Linked)
	require.Equal(t, status.WorkspaceDigest, restoredStatus.WorkspaceDigest)

	// Purging the symlink still leaves the target directory and its link intact.
	_, err = library.ManageWorkspaceSkill(ctx, "delete", root, "", "", "", "", "rel-skill", restoredStatus.WorkspaceDigest)
	require.NoError(t, err)
	items, err = library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	_, err = library.ManageWorkspaceSkill(ctx, "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
	targetStatus, err = library.WorkspaceLink(ctx, target)
	require.NoError(t, err)
	require.True(t, targetStatus.Linked)
}

func mustEvalSymlinks(t *testing.T, path string) string {
	t.Helper()
	resolved, err := filepath.EvalSymlinks(path)
	require.NoError(t, err)
	return resolved
}
