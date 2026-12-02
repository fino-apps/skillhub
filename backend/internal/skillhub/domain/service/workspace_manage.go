package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
	"gopkg.in/yaml.v3"
)

var workspaceSkillName = regexp.MustCompile(`^[a-z0-9]+(?:-[a-z0-9]+)*$`)

// ManageWorkspaceSkill creates, installs, or removes a skill under a workspace root.
func (s *Library) ManageWorkspaceSkill(ctx context.Context, action, root, name, description, skillID, versionID, path, expected string) (string, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	if !filepath.IsAbs(root) {
		return "", ErrInvalid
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
				return "", invalid(errors.New("技能版本快照不可用"))
			}
		} else if !workspaceSkillName.MatchString(name) || len(name) > 64 || strings.TrimSpace(description) == "" {
			return "", invalid(errors.New("名称须使用小写字母、数字和连字符，并填写用途"))
		}
		dir := filepath.Join(base, name)
		if err := os.Mkdir(dir, 0700); err != nil {
			if errors.Is(err, os.ErrExist) {
				return "", invalid(fmt.Errorf("目标目录已存在：%s", dir))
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
			header, err := yaml.Marshal(map[string]string{"name": name, "description": strings.TrimSpace(description)})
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
			if err := s.store.PutWorkspaceLink(ctx, repo.WorkspaceLink{ID: id.String(), Directory: dir, SkillID: skillID, BaseDigest: digest}); err != nil {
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
		resolved, err := filepath.EvalSymlinks(dir)
		if err != nil {
			return "", err
		}
		if resolved != dir {
			return "", invalid(errors.New("符号链接目录暂不支持删除"))
		}
		if _, err := ReadManifest(dir); err != nil {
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
				return errors.New("技能目录包含 .git，无法删除")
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
		if err := os.WriteFile(filepath.Join(recovery, uuid.NewString()+".zip"), data, 0600); err != nil {
			return "", err
		}
		// Keep the original directory on the same filesystem. Open file handles can
		// still write after a rename, so a ZIP alone cannot preserve concurrent edits.
		recoveryDir, err := os.MkdirTemp(filepath.Dir(dir), ".skillhub-recovery-")
		if err != nil {
			return "", err
		}
		recovered := filepath.Join(recoveryDir, filepath.Base(dir))
		if err := os.Rename(dir, recovered); err != nil {
			_ = os.Remove(recoveryDir)
			return "", err
		}
		_, movedDigest, err := Archive(recovered)
		if err != nil || movedDigest != expected {
			// Never overwrite a new directory created at the original path.
			if _, statErr := os.Lstat(dir); errors.Is(statErr, os.ErrNotExist) {
				if restoreErr := os.Rename(recovered, dir); restoreErr == nil {
					_ = os.Remove(recoveryDir)
					return "", ErrConflict
				}
			}
			return "", invalid(fmt.Errorf("文件发生变化，原目录保存在 %s，请手动恢复", recovered))
		}
		if err := s.store.DeleteWorkspaceLink(ctx, dir); err != nil && !errors.Is(err, repo.ErrNotFound) {
			return "", fmt.Errorf("文件已移至 %s，但关联未移除：%w", recovered, err)
		}
		return recovered, nil
	default:
		return "", ErrInvalid
	}
}
