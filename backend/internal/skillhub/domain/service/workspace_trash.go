package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

const workspaceTrashDir = ".skillhub-trash"

type WorkspaceTrashItem struct {
	Path         string
	Name         string
	OriginalPath string
	DeletedAt    string
	State        string
	SnapshotPath string
	Symlink      bool
	LinkTarget   string
}

// WorkspaceRestoredWarning reports a completed file move with follow-up work.
type WorkspaceRestoredWarning struct {
	Message string
}

func (e *WorkspaceRestoredWarning) Error() string {
	return e.Message
}

type workspaceTrashMetadata struct {
	Name         string
	OriginalPath string
	DeletedAt    time.Time
	Link         repo.WorkspaceLink
	Snapshot     string
	Purging      bool
	Symlink      bool
	LinkTarget   string
}

func workspaceTrashRoot(base string, create bool) (string, error) {
	path := filepath.Join(base, workspaceTrashDir)
	if create {
		if err := os.Mkdir(path, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return "", err
		}
	}
	info, err := os.Lstat(path)
	if err != nil {
		return "", err
	}

	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return "", workspaceInvalid("工作区回收站必须是普通目录")
	}
	return path, nil
}

func validTrashOriginal(path string) bool {
	clean := filepath.Clean(path)
	return path != "" && clean == path && !filepath.IsAbs(path) &&
		clean != "." && clean != ".." && !strings.HasPrefix(clean, ".."+string(filepath.Separator)) &&
		clean != workspaceTrashDir && !strings.HasPrefix(clean, workspaceTrashDir+string(filepath.Separator))
}

func (s *Library) ListWorkspaceTrash(root string) ([]WorkspaceTrashItem, error) {
	base, err := LocalDirectory(root)
	if err != nil {
		return nil, err
	}

	trash, err := workspaceTrashRoot(base, false)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	entries, err := os.ReadDir(trash)
	if err != nil {
		return nil, err
	}

	rootDir, err := os.OpenRoot(base)
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = rootDir.Close()
	}()

	var items []WorkspaceTrashItem
	for _, entry := range entries {
		if !entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}

		record := filepath.Join(trash, entry.Name())
		data, err := rootDir.ReadFile(filepath.Join(workspaceTrashDir, entry.Name(), "metadata.json"))
		if err != nil {
			continue
		}

		var metadata workspaceTrashMetadata
		if json.Unmarshal(data, &metadata) != nil || !validTrashOriginal(metadata.OriginalPath) || metadata.DeletedAt.IsZero() {
			continue
		}

		recovered := filepath.Join(record, filepath.Base(metadata.OriginalPath))
		info, err := os.Lstat(recovered)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			continue
		}

		if err == nil {
			if metadata.Symlink {
				if info.Mode()&os.ModeSymlink == 0 {
					continue
				}
			} else if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
				continue
			}
		}

		name := metadata.Name
		if name == "" {
			name = filepath.Base(metadata.OriginalPath)
		}
		state := "ready"
		if metadata.Purging {
			state = "purging"
		} else if errors.Is(err, os.ErrNotExist) {
			state = "missing"
		}
		snapshotPath := ""
		if state != "ready" && validTrashSnapshot(metadata.Snapshot) {
			candidate := filepath.Join(s.snapshots, "workspace-recovery", metadata.Snapshot)
			if info, err := os.Stat(candidate); err == nil && info.Mode().IsRegular() {
				snapshotPath = candidate
			}
		}
		items = append(items, WorkspaceTrashItem{
			Path:         filepath.Join(workspaceTrashDir, entry.Name()),
			Name:         name,
			OriginalPath: metadata.OriginalPath,
			DeletedAt:    metadata.DeletedAt.UTC().Format(time.RFC3339Nano),
			State:        state,
			SnapshotPath: snapshotPath,
			Symlink:      metadata.Symlink,
			LinkTarget:   metadata.LinkTarget,
		})
	}
	sort.Slice(items, func(i, j int) bool {
		return items[i].DeletedAt > items[j].DeletedAt
	})
	return items, nil
}

func validTrashSnapshot(name string) bool {
	id := strings.TrimSuffix(name, ".zip")
	_, err := uuid.Parse(id)
	return err == nil && name == id+".zip"
}

func workspaceCleanupError(stage string, err error) error {
	hint := "请检查目录及磁盘状态后重试"
	if errors.Is(err, os.ErrPermission) {
		hint = "请检查相关目录的访问权限后重试"
	}
	return &WorkspaceOperationError{
		Message: stage + "，" + hint + "。",
		Err:     err,
	}
}

func (s *Library) manageTrash(ctx context.Context, base, path, action string) (string, error) {
	items, err := s.ListWorkspaceTrash(base)
	if err != nil {
		return "", err
	}

	var item *WorkspaceTrashItem
	for i := range items {
		if items[i].Path == path {
			item = &items[i]
			break
		}
	}
	if item == nil {
		return "", workspaceInvalid("回收站记录不存在或不可用")
	}

	recovery := filepath.Join(base, item.Path)
	original := filepath.Join(base, item.OriginalPath)
	recovered := filepath.Join(recovery, filepath.Base(original))
	rootDir, err := os.OpenRoot(base)
	if err != nil {
		return "", err
	}
	defer func() {
		_ = rootDir.Close()
	}()
	data, err := rootDir.ReadFile(filepath.Join(item.Path, "metadata.json"))
	if err != nil {
		return "", err
	}

	var metadata workspaceTrashMetadata
	if json.Unmarshal(data, &metadata) != nil || metadata.OriginalPath != item.OriginalPath {
		return "", workspaceInvalid("回收站记录无效，请检查原目录")
	}

	if metadata.Snapshot != "" {
		if !validTrashSnapshot(metadata.Snapshot) {
			return "", workspaceInvalid("回收站快照记录无效")
		}
	}
	if action == "purge" {
		if !metadata.Purging {
			metadata.Purging = true
			data, err := json.Marshal(metadata)
			if err != nil {
				return "", err
			}

			temp, err := os.CreateTemp(recovery, ".metadata-*")
			if err != nil {
				return "", workspaceCleanupError("无法更新回收站记录", err)
			}
			defer func() {
				_ = os.Remove(temp.Name())
			}()
			_, writeErr := temp.Write(data)
			closeErr := temp.Close()
			if writeErr != nil {
				return "", workspaceCleanupError("无法更新回收站记录", writeErr)
			}

			if closeErr != nil {
				return "", workspaceCleanupError("无法更新回收站记录", closeErr)
			}

			if err := os.Rename(temp.Name(), filepath.Join(recovery, "metadata.json")); err != nil {
				return "", workspaceCleanupError("无法更新回收站记录", err)
			}
		}
		if metadata.Symlink {
			if err := os.Remove(recovered); err != nil && !errors.Is(err, os.ErrNotExist) {
				return "", workspaceCleanupError("符号链接清理未完成", err)
			}
		} else if err := os.RemoveAll(recovered); err != nil {
			return "", workspaceCleanupError("原目录清理未完成，可在回收站查看删除前快照", err)
		}
	} else {
		if metadata.Purging {
			if metadata.Symlink {
				return "", workspaceInvalid("永久删除未完成，符号链接可能已移除")
			}
			return "", workspaceInvalid(fmt.Sprintf("永久删除未完成，原目录可能不完整；删除前快照位于 %s", filepath.Join(s.snapshots, "workspace-recovery", metadata.Snapshot)))
		}

		parent := filepath.Dir(original)
		resolved, err := filepath.EvalSymlinks(parent)
		if err != nil {
			return "", workspaceInvalid("原目录的上级目录不存在或不可访问")
		}

		if resolved != parent {
			return "", workspaceInvalid("原目录的上级目录包含符号链接，无法安全恢复")
		}

		if err := renameNoReplace(recovered, original); err != nil {
			if errors.Is(err, os.ErrExist) {
				return "", workspaceInvalid("原目录已存在，请先处理同名目录")
			}
			return "", err
		}

		if metadata.Link.SkillID != "" {
			metadata.Link.Directory = original
			if err := s.store.PutWorkspaceLink(ctx, metadata.Link); err != nil {
				return original, &WorkspaceRestoredWarning{Message: "文件已恢复，但技能库关联恢复失败，请重新关联；回收站记录保留。"}
			}
		}
	}
	if metadata.Snapshot != "" {
		if err := os.Remove(filepath.Join(s.snapshots, "workspace-recovery", metadata.Snapshot)); err != nil && !errors.Is(err, os.ErrNotExist) {
			if action == "restore" {
				return original, &WorkspaceRestoredWarning{Message: "文件已恢复，但快照清理失败；可在回收站清理记录。"}
			}
			return "", workspaceCleanupError("原目录已清理，但快照清理未完成", err)
		}
	}
	if err := os.RemoveAll(recovery); err != nil {
		if action == "restore" {
			return original, &WorkspaceRestoredWarning{Message: fmt.Sprintf("文件已恢复，但回收站目录清理失败，请检查 %s。", recovery)}
		}
		return "", workspaceCleanupError("回收站记录清理未完成", err)
	}

	if action == "purge" {
		return "", nil
	}
	return original, nil
}
