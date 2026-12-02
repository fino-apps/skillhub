package service

import (
	"context"
	"encoding/json"
	"errors"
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
	Path, Name, OriginalPath, DeletedAt string
}

type workspaceTrashMetadata struct {
	OriginalPath string
	DeletedAt    time.Time
	Link         repo.WorkspaceLink
	Snapshot     string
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
	return path != "" && clean == path && !filepath.IsAbs(path) && clean != "." && clean != ".." && !strings.HasPrefix(clean, ".."+string(filepath.Separator)) && clean != workspaceTrashDir && !strings.HasPrefix(clean, workspaceTrashDir+string(filepath.Separator))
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
	var items []WorkspaceTrashItem
	for _, entry := range entries {
		if !entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			continue
		}
		record := filepath.Join(trash, entry.Name())
		data, err := os.ReadFile(filepath.Join(record, "metadata.json"))
		if err != nil {
			continue
		}
		var metadata workspaceTrashMetadata
		if json.Unmarshal(data, &metadata) != nil || !validTrashOriginal(metadata.OriginalPath) || metadata.DeletedAt.IsZero() {
			continue
		}
		recovered := filepath.Join(record, filepath.Base(metadata.OriginalPath))
		info, err := os.Lstat(recovered)
		if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			continue
		}
		manifest, err := ReadManifest(recovered)
		if err != nil {
			continue
		}
		items = append(items, WorkspaceTrashItem{Path: filepath.Join(workspaceTrashDir, entry.Name()), Name: manifest.Name, OriginalPath: metadata.OriginalPath, DeletedAt: metadata.DeletedAt.UTC().Format(time.RFC3339Nano)})
	}
	sort.Slice(items, func(i, j int) bool { return items[i].DeletedAt > items[j].DeletedAt })
	return items, nil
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
	data, err := os.ReadFile(filepath.Join(recovery, "metadata.json"))
	if err != nil {
		return "", err
	}
	var metadata workspaceTrashMetadata
	if json.Unmarshal(data, &metadata) != nil || metadata.OriginalPath != item.OriginalPath {
		return "", workspaceInvalid("回收站记录无效，请检查原目录")
	}
	if action == "purge" {
		if metadata.Snapshot != "" {
			id := strings.TrimSuffix(metadata.Snapshot, ".zip")
			if _, err := uuid.Parse(id); err != nil || metadata.Snapshot != id+".zip" {
				return "", workspaceInvalid("回收站快照记录无效")
			}
			if err := os.Remove(filepath.Join(s.snapshots, "workspace-recovery", metadata.Snapshot)); err != nil && !errors.Is(err, os.ErrNotExist) {
				return "", err
			}
		}
		if err := os.RemoveAll(recovery); err != nil {
			return "", err
		}
		return "", nil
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
			return "", workspaceInvalid("文件已恢复，但关联恢复失败，请重新关联")
		}
	}
	if err := os.RemoveAll(recovery); err != nil {
		return "", workspaceInvalid("文件已恢复，但回收站记录清理失败")
	}
	return original, nil
}
