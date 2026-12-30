package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
	"gopkg.in/yaml.v3"
)

// WorkspaceOperationError contains a user-facing action and keeps the original cause for logs.
type WorkspaceOperationError struct {
	Code    string
	Params  map[string]string
	Message string
	Err     error
}

const (
	WorkspaceErrTargetExists        = "target_exists"
	WorkspaceErrSnapshotUnavailable = "snapshot_unavailable"
	WorkspaceErrInvalidSkillSpec    = "invalid_skill_spec"
	WorkspaceErrCrossDevice         = "cross_device"
)

func (e *WorkspaceOperationError) Error() string {
	return e.Message
}
func (e *WorkspaceOperationError) Unwrap() error {
	return e.Err
}

func workspaceInvalid(message string) error {
	return &WorkspaceOperationError{
		Message: message,
		Err:     ErrInvalid,
	}
}

func workspaceInvalidCoded(code, message string, params map[string]string) error {
	return &WorkspaceOperationError{
		Code:    code,
		Params:  params,
		Message: message,
		Err:     ErrInvalid,
	}
}

var workspaceSkillName = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

// ManageWorkspaceSkill creates, installs, or removes a skill under a workspace root.
func (s *Library) ManageWorkspaceSkill(ctx context.Context, action, root, name, description, skillID, versionID, path, expected string) (string, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	if !filepath.IsAbs(root) {
		return "", ErrInvalid
	}

	if home, homeErr := os.UserHomeDir(); homeErr == nil {
		target := path
		if target != "" && !filepath.IsAbs(target) {
			target = filepath.Join(root, target)
		}
		if IsAntigravityPluginPath(home, root) || (target != "" && IsAntigravityPluginPath(home, target)) {
			return "", invalid(errors.New("插件目录为只读，不支持写入或删除"))
		}
	}

	if action == "create" || action == "install" {
		if err := os.MkdirAll(root, 0700); err != nil {
			return "", err
		}
	}
	base, err := LocalDirectory(root)
	if err != nil {
		return "", err
	}

	switch action {
	case "create", "install":
		var data []byte
		var digest string
		if action == "install" {
			row, err := s.Version(ctx, skillID, versionID)
			if err != nil {
				return "", err
			}

			name = SafeName(row.Name)
			data, err = s.ReadArchive(row)
			if err != nil {
				return "", err
			}

			digest = row.ContentDigest
			if digest == "" || validateBackupSnapshot(data, digest) != nil {
				return "", workspaceInvalidCoded(
					WorkspaceErrSnapshotUnavailable,
					"技能版本快照不可用，请先在技能库中修复",
					nil,
				)
			}
		} else if !workspaceSkillName.MatchString(name) || len(name) > 64 || strings.TrimSpace(description) == "" {
			return "", workspaceInvalidCoded(
				WorkspaceErrInvalidSkillSpec,
				"名称须使用小写字母、数字和连字符，并填写用途",
				nil,
			)
		}
		dir := filepath.Join(base, name)
		if err := os.Mkdir(dir, 0700); err != nil {
			if errors.Is(err, os.ErrExist) {
				return "", workspaceInvalidCoded(
					WorkspaceErrTargetExists,
					fmt.Sprintf("目标目录已存在：%s，请选择其他 Skill 或目录", dir),
					map[string]string{"dir": dir},
				)
			}
			return "", err
		}
		complete := false
		defer func() {
			if !complete {
				_ = os.RemoveAll(dir)
			}
		}()
		if action == "create" {
			header, err := yaml.Marshal(map[string]string{
				"name":        name,
				"description": strings.TrimSpace(description),
			})
			if err != nil {
				return "", err
			}

			err = os.WriteFile(filepath.Join(dir, "SKILL.md"), append(append([]byte("---\n"), header...), []byte("---\n\n# "+name+"\n")...), 0600)
			if err != nil {
				return "", err
			}
		} else {
			if err := Unpack(data, dir); err != nil {
				return "", invalid(err)
			}

			if err := protectGitFiles(dir, nil); err != nil {
				return "", invalid(err)
			}

			id, err := uuid.NewV7()
			if err != nil {
				return "", err
			}

			if err := s.store.PutWorkspaceLink(ctx, repo.WorkspaceLink{
				ID:         id.String(),
				Directory:  dir,
				SkillID:    skillID,
				BaseDigest: digest,
			}); err != nil {
				return "", err
			}
		}
		complete = true
		return dir, nil
	case "delete":
		if path == "" || path == "." || filepath.IsAbs(path) {
			return "", ErrInvalid
		}
		dir := filepath.Join(base, path)
		rel, err := filepath.Rel(base, dir)
		if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			return "", ErrInvalid
		}
		if rel == workspaceTrashDir || strings.HasPrefix(rel, workspaceTrashDir+string(filepath.Separator)) {
			return "", ErrInvalid
		}
		parent := filepath.Dir(dir)
		resolvedParent, err := filepath.EvalSymlinks(parent)
		if err != nil {
			return "", err
		}
		if resolvedParent != parent {
			return "", workspaceInvalid("原目录的上级目录包含符号链接，暂不支持移出")
		}

		linfo, err := os.Lstat(dir)
		if err != nil {
			return "", err
		}
		if linfo.Mode()&os.ModeSymlink != 0 {
			return s.deleteWorkspaceSymlink(base, dir, rel, expected)
		}

		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return "", err
		}
		if resolved != dir {
			return "", workspaceInvalid("目录解析路径不一致，暂不支持删除")
		}
		manifest, err := ReadManifest(dir)
		if err != nil {
			return "", invalid(err)
		}
		data, digest, err := Archive(dir)
		if err != nil {
			return "", invalid(err)
		}
		if expected == "" || digest != expected {
			return "", ErrConflict
		}
		// Refuse to delete a repository, including files omitted by Archive.
		err = filepath.WalkDir(dir, func(path string, entry os.DirEntry, err error) error {
			if err != nil {
				return err
			}

			if entry.Name() == ".git" {
				return workspaceInvalid("技能目录包含 .git，无法删除")
			}
			return nil
		})
		if err != nil {
			return "", invalid(err)
		}
		recovery := filepath.Join(s.snapshots, "workspace-recovery")
		if err := os.MkdirAll(recovery, 0700); err != nil {
			return "", err
		}
		snapshot := uuid.NewString() + ".zip"
		if err := os.WriteFile(filepath.Join(recovery, snapshot), data, 0600); err != nil {
			return "", err
		}
		keepSnapshot := false
		defer func() {
			if !keepSnapshot {
				_ = os.Remove(filepath.Join(recovery, snapshot))
			}
		}()
		// Keep the original directory on the same filesystem. Open file handles can
		// still write after a rename, so a ZIP alone cannot preserve concurrent edits.
		trashDir, err := workspaceTrashRoot(base, true)
		if err != nil {
			return "", err
		}
		recoveryDir, err := os.MkdirTemp(trashDir, "")
		if err != nil {
			return "", err
		}
		link, err := s.store.WorkspaceLink(ctx, dir)
		if err != nil && !errors.Is(err, repo.ErrNotFound) {
			_ = os.Remove(recoveryDir)
			return "", err
		}
		metadata, err := json.Marshal(workspaceTrashMetadata{
			Name:         manifest.Name,
			OriginalPath: rel,
			DeletedAt:    time.Now().UTC(),
			Link:         link,
			Snapshot:     snapshot,
		})
		if err == nil {
			err = os.WriteFile(filepath.Join(recoveryDir, "metadata.json"), metadata, 0600)
		}
		if err != nil {
			_ = os.RemoveAll(recoveryDir)
			return "", err
		}
		recovered := filepath.Join(recoveryDir, filepath.Base(dir))
		if err := os.Rename(dir, recovered); err != nil {
			_ = os.RemoveAll(recoveryDir)
			if errors.Is(err, syscall.EXDEV) {
				return "", workspaceInvalidCoded(
					WorkspaceErrCrossDevice,
					"技能目录与回收站不在同一文件系统，无法安全删除",
					nil,
				)
			}
			return "", err
		}
		keepSnapshot = true
		_, movedDigest, err := Archive(recovered)
		if err != nil || movedDigest != expected {
			// Never overwrite a new directory created at the original path.
			if _, statErr := os.Lstat(dir); errors.Is(statErr, os.ErrNotExist) {
				if restoreErr := renameNoReplace(recovered, dir); restoreErr == nil {
					_ = os.RemoveAll(recoveryDir)
					keepSnapshot = false
					return "", ErrConflict
				}
			}
			return "", workspaceInvalid(fmt.Sprintf("文件发生变化，原目录保存在 %s，请手动恢复", recovered))
		}
		if err := s.store.DeleteWorkspaceLink(ctx, dir); err != nil && !errors.Is(err, repo.ErrNotFound) {
			return "", &WorkspaceOperationError{
				Message: fmt.Sprintf("文件已移至 %s，但关联未移除，请检查后重试", recovered),
				Err:     err,
			}
		}
		return recovered, nil
	case "restore", "purge":
		return s.manageTrash(ctx, base, path, action)
	default:
		return "", ErrInvalid
	}
}

func (s *Library) deleteWorkspaceSymlink(base, dir, rel, expected string) (string, error) {
	linkTarget, err := os.Readlink(dir)
	if err != nil {
		return "", err
	}

	resolved, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}

	manifest, err := ReadManifest(resolved)
	if err != nil {
		return "", invalid(err)
	}

	_, digest, err := Archive(resolved)
	if err != nil {
		return "", invalid(err)
	}
	if expected == "" || digest != expected {
		return "", ErrConflict
	}

	// Only move the symlink entry into trash; the target directory is untouched.
	trashDir, err := workspaceTrashRoot(base, true)
	if err != nil {
		return "", err
	}

	recoveryDir, err := os.MkdirTemp(trashDir, "")
	if err != nil {
		return "", err
	}

	metadata, err := json.Marshal(workspaceTrashMetadata{
		Name:         manifest.Name,
		OriginalPath: rel,
		DeletedAt:    time.Now().UTC(),
		Symlink:      true,
		LinkTarget:   linkTarget,
	})
	if err == nil {
		err = os.WriteFile(filepath.Join(recoveryDir, "metadata.json"), metadata, 0600)
	}
	if err != nil {
		_ = os.RemoveAll(recoveryDir)
		return "", err
	}

	recovered := filepath.Join(recoveryDir, filepath.Base(dir))
	if err := os.Rename(dir, recovered); err != nil {
		_ = os.RemoveAll(recoveryDir)
		if errors.Is(err, syscall.EXDEV) {
			return "", workspaceInvalid("符号链接与回收站不在同一文件系统，无法安全删除")
		}
		return "", err
	}

	movedTarget, err := os.Readlink(recovered)
	if err != nil || movedTarget != linkTarget {
		if _, statErr := os.Lstat(dir); errors.Is(statErr, os.ErrNotExist) {
			if restoreErr := renameNoReplace(recovered, dir); restoreErr == nil {
				_ = os.RemoveAll(recoveryDir)
				return "", ErrConflict
			}
		}
		return "", workspaceInvalid(fmt.Sprintf("符号链接发生变化，原链接保存在 %s，请手动恢复", recovered))
	}

	return recovered, nil
}
