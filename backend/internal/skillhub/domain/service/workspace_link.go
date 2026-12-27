package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

type WorkspaceLinkStatus struct {
	Linked          bool
	SkillID         string
	SkillName       string
	BaseDigest      string
	WorkspaceDigest string
	TargetVersionID string
	TargetDigest    string
	State           string
	Problem         string
}

func workspaceLinkID(dir string) string {
	return uuid.NewSHA1(uuid.NameSpaceURL, []byte(dir)).String()
}

func (s *Library) WorkspaceLink(ctx context.Context, path string) (WorkspaceLinkStatus, error) {
	dir, err := LocalDirectory(path)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	_, digest, err := Archive(dir)
	if err != nil {
		return WorkspaceLinkStatus{}, invalid(err)
	}

	result := WorkspaceLinkStatus{WorkspaceDigest: digest}
	link, err := s.store.WorkspaceLink(ctx, dir)
	if errors.Is(err, repo.ErrNotFound) {
		return result, nil
	}
	if err != nil {
		return result, err
	}

	result.Linked, result.SkillID, result.BaseDigest = true, link.SkillID, link.BaseDigest
	skill, err := s.store.Skill(ctx, link.SkillID)
	if errors.Is(err, repo.ErrNotFound) {
		result.State, result.Problem = "unavailable", "关联的技能已不存在，请解除关联后重新选择。"
		return result, nil
	}
	if err != nil {
		return result, err
	}

	result.SkillName, result.TargetVersionID = skill.Name, skill.DefaultVersionId
	version, err := s.store.Version(ctx, link.SkillID, skill.DefaultVersionId)
	if errors.Is(err, repo.ErrNotFound) {
		result.State, result.Problem = "unavailable", "默认版本不存在，请在技能库中选择默认版本。"
		return result, nil
	}
	if err != nil {
		return result, err
	}

	data, err := s.ReadArchive(version)
	if err != nil || version.ContentDigest == "" || validateBackupSnapshot(data, version.ContentDigest) != nil {
		result.State, result.Problem = "unavailable", "默认版本快照不可用，请先在技能库中修复。"
		return result, nil
	}

	result.TargetDigest = version.ContentDigest
	switch {
	case digest == result.TargetDigest:
		result.State = "equal"
	case link.BaseDigest == "":
		result.State = "no_base"
	case result.TargetDigest == link.BaseDigest:
		result.State = "workspace_changed"
	case digest == link.BaseDigest:
		result.State = "target_changed"
	default:
		result.State = "both_changed"
	}
	return result, nil
}

func (s *Library) SetWorkspaceLink(ctx context.Context, path, skillID, expected string) (WorkspaceLinkStatus, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	preview, err := s.previewWorkspaceImport(ctx, path)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if preview.Digest != expected {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	if _, err := s.store.Skill(ctx, skillID); err != nil {
		return WorkspaceLinkStatus{}, err
	}

	id := preview.Directory
	existing, err := s.store.WorkspaceLink(ctx, id)
	if err != nil && !errors.Is(err, repo.ErrNotFound) {
		return WorkspaceLinkStatus{}, err
	}

	if err == nil {
		if existing.SkillID != skillID {
			return WorkspaceLinkStatus{}, ErrConflict
		}
		return s.WorkspaceLink(ctx, path)
	}

	newID, err := uuid.NewV7()
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	link := repo.WorkspaceLink{
		ID:        newID.String(),
		Directory: preview.Directory,
		SkillID:   skillID,
	}
	for _, candidate := range preview.Candidates {
		if candidate.SkillID == skillID && candidate.MatchingVersionID != "" && candidate.SnapshotAvailable {
			link.BaseDigest = preview.Digest
			break
		}
	}
	if err := s.store.PutWorkspaceLink(ctx, link); err != nil {
		return WorkspaceLinkStatus{}, err
	}
	return s.WorkspaceLink(ctx, path)
}

func (s *Library) DeleteWorkspaceLink(ctx context.Context, path string) error {
	s.writes.Lock()
	defer s.writes.Unlock()
	dir, err := LocalDirectory(path)
	if err != nil {
		return err
	}
	return s.store.DeleteWorkspaceLink(ctx, dir)
}

func (s *Library) SaveWorkspaceVersion(ctx context.Context, path, skillID, expected string, makeDefault bool, project ContributionProject) (WorkspaceLinkStatus, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	project, err := validateContribution(project, path)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	dir, err := LocalDirectory(path)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	link, err := s.store.WorkspaceLink(ctx, dir)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if link.SkillID != skillID {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	preview, err := s.previewWorkspaceImport(ctx, dir)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if preview.Digest != expected {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	var matching string
	for _, candidate := range preview.Candidates {
		if candidate.SkillID == skillID {
			matching = candidate.MatchingVersionID
			break
		}
	}
	if matching != "" {
		version, err := s.store.Version(ctx, skillID, matching)
		if err != nil {
			return WorkspaceLinkStatus{}, err
		}

		data, actual, err := Archive(dir)
		if err != nil {
			return WorkspaceLinkStatus{}, err
		}

		if actual != expected {
			return WorkspaceLinkStatus{}, ErrConflict
		}

		if err = s.restoreSnapshot(version, data, actual); err != nil {
			return WorkspaceLinkStatus{}, err
		}

		if err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
			skill, err := tx.Skill(skillID)
			if err != nil {
				return err
			}

			if err = addContribution(tx, skill, project); err != nil {
				return err
			}

			if makeDefault {
				return setDefault(tx, skill, version)
			}
			return nil
		}); err != nil {
			return WorkspaceLinkStatus{}, err
		}

	} else {
		_, _, err = s.saveDirectoryLocked(ctx, dir, skillID, Source{Kind: "folder"}, VersionInput{
			ExpectedDigest: expected,
			MakeDefault:    makeDefault,
			Project:        project,
		})
		if err != nil {
			return WorkspaceLinkStatus{}, err
		}
	}
	link.BaseDigest = expected
	if err = s.store.PutWorkspaceLink(ctx, link); err != nil {
		return WorkspaceLinkStatus{}, err
	}
	return s.WorkspaceLink(ctx, path)
}

// ApplyWorkspaceVersion preserves an archive before changing managed files. If a write fails,
// the archive is kept at the returned path so the user can recover it even after interruption.
func (s *Library) ApplyWorkspaceVersion(ctx context.Context, path, skillID, versionID, expected string) (WorkspaceLinkStatus, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	dir, err := LocalDirectory(path)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if home, homeErr := os.UserHomeDir(); homeErr == nil && IsAntigravityPluginPath(home, dir) {
		return WorkspaceLinkStatus{}, invalid(errors.New("插件目录为只读，不支持写入或覆盖"))
	}

	info, err := os.Lstat(filepath.Clean(path))
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if info.Mode()&os.ModeSymlink != 0 {
		return WorkspaceLinkStatus{}, invalid(errors.New("符号链接目录暂不支持写回"))
	}

	link, err := s.store.WorkspaceLink(ctx, dir)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if link.SkillID != skillID {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	row, err := s.store.Version(ctx, skillID, versionID)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	data, err := s.ReadArchive(row)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if row.ContentDigest == "" || validateBackupSnapshot(data, row.ContentDigest) != nil {
		return WorkspaceLinkStatus{}, invalid(errors.New("目标版本快照不可用"))
	}

	return s.replaceLinkedVersion(ctx, link, data, expected, row.ContentDigest, row.ContentDigest, false)
}

func (s *Library) replaceLinkedVersion(ctx context.Context, link repo.WorkspaceLink, data []byte, expected, targetDigest, baseDigest string, restoring bool) (WorkspaceLinkStatus, error) {
	dir := link.Directory
	temp, err := os.MkdirTemp(filepath.Dir(dir), ".skillhub-stage-")
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}
	defer func() {
		_ = os.RemoveAll(temp)
	}()
	if err = Unpack(data, temp); err != nil {
		return WorkspaceLinkStatus{}, invalid(err)
	}

	target, err := Files(temp)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if err = protectGitFiles(temp, nil); err != nil {
		return WorkspaceLinkStatus{}, invalid(err)
	}

	if err = protectGitFiles(dir, target); err != nil {
		return WorkspaceLinkStatus{}, invalid(err)
	}

	oldData, digest, err := Archive(dir)
	if err != nil {
		return WorkspaceLinkStatus{}, invalid(err)
	}

	if digest != expected {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	old, err := Files(dir)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	backup, err := s.recordWorkspaceUpdate(link, oldData, digest, targetDigest, restoring)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if err = replaceWorkspaceFiles(dir, temp, old, target); err != nil {
		return WorkspaceLinkStatus{}, fmt.Errorf("更新未完成，原文件快照保存在 %s：%w", backup, err)
	}

	link.BaseDigest = baseDigest
	if err = s.store.PutWorkspaceLink(ctx, link); err != nil {
		return WorkspaceLinkStatus{}, fmt.Errorf("文件已更新，原文件快照保存在 %s；关联状态未保存：%w", backup, err)
	}
	return s.WorkspaceLink(ctx, dir)
}

func replaceWorkspaceFiles(dir, stage string, old, target []string) error {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer func() {
		_ = root.Close()
	}()
	for _, p := range old {
		if err := root.Remove(p); err != nil {
			return err
		}
	}
	// Remove only empty parent directories; excluded files such as .git are untouched.
	for i := len(old) - 1; i >= 0; i-- {
		for parent := filepath.Dir(old[i]); parent != "."; parent = filepath.Dir(parent) {
			_ = root.Remove(parent)
		}
	}
	source, err := os.OpenRoot(stage)
	if err != nil {
		return err
	}
	defer func() {
		_ = source.Close()
	}()
	for _, p := range target {
		if err := root.MkdirAll(filepath.Dir(p), 0700); err != nil {
			return err
		}

		in, err := source.Open(p)
		if err != nil {
			return err
		}

		info, err := in.Stat()
		if err != nil {
			return errors.Join(err, in.Close())
		}

		out, err := root.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600|info.Mode().Perm()&0111)
		if err != nil {
			return errors.Join(err, in.Close())
		}

		_, err = io.Copy(out, in)
		err = errors.Join(err, out.Close(), in.Close())
		if err != nil {
			return err
		}
	}
	return nil
}

// protectGitFiles prevents snapshots from touching Git metadata excluded from archives.
func protectGitFiles(dir string, target []string) error {
	return filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if path == dir || entry.Name() != ".git" {
			return nil
		}

		if target == nil {
			return errors.New("目标版本包含 .git 文件")
		}

		rel, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}

		rel = filepath.ToSlash(rel)
		for _, file := range target {
			if file == rel || strings.HasPrefix(rel, file+"/") {
				return errors.New("目标版本会覆盖 .git 文件")
			}
		}
		if entry.IsDir() {
			return filepath.SkipDir
		}
		return nil
	})
}
