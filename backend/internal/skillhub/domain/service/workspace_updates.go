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

// WorkspaceUpdate binds an existing recovery archive to one installation and file state.
type WorkspaceUpdate struct {
	ID         string
	Directory  string
	UpdatedAt  time.Time
	Restored   bool
	LinkID     string
	SkillID    string
	BaseDigest string
	Before     string
	After      string
}

func (s *Library) recordWorkspaceUpdate(link repo.WorkspaceLink, data []byte, before, after string, restoring bool) (string, error) {
	item := WorkspaceUpdate{
		ID:         uuid.NewString(),
		Directory:  link.Directory,
		UpdatedAt:  time.Now().UTC(),
		Restored:   restoring,
		LinkID:     link.ID,
		SkillID:    link.SkillID,
		BaseDigest: link.BaseDigest,
		Before:     before,
		After:      after,
	}
	index, err := json.Marshal(item)
	if err != nil {
		return "", err
	}

	recovery := filepath.Join(s.snapshots, "workspace-recovery")
	history := filepath.Join(s.snapshots, "workspace-history")
	for _, dir := range []string{recovery, history} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			return "", err
		}
	}

	archive := filepath.Join(recovery, item.ID+".zip")
	if err := os.WriteFile(archive, data, 0600); err != nil {
		return "", err
	}

	if err := os.WriteFile(filepath.Join(history, item.ID+".json"), index, 0600); err != nil {
		return "", err
	}
	return archive, nil
}

func (s *Library) workspaceUpdate(id string) (WorkspaceUpdate, error) {
	parsed, err := uuid.Parse(id)
	if err != nil || parsed.String() != id {
		return WorkspaceUpdate{}, ErrInvalid
	}

	data, err := os.ReadFile(filepath.Join(s.snapshots, "workspace-history", id+".json")) // #nosec G304 -- id is a canonical UUID inside snapshots/workspace-history.
	if err != nil {
		return WorkspaceUpdate{}, invalid(errors.New("更新记录不存在或无法读取"))
	}

	var item WorkspaceUpdate
	if json.Unmarshal(data, &item) != nil || item.ID != id || item.Before == "" || item.After == "" {
		return WorkspaceUpdate{}, invalid(errors.New("更新记录不完整"))
	}
	return item, nil
}

func (s *Library) ListWorkspaceUpdates(directory string) ([]WorkspaceUpdate, error) {
	root, err := LocalDirectory(directory)
	if err != nil {
		return nil, err
	}

	files, err := os.ReadDir(filepath.Join(s.snapshots, "workspace-history"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	var items []WorkspaceUpdate
	for _, file := range files {
		if !file.Type().IsRegular() || filepath.Ext(file.Name()) != ".json" {
			continue
		}

		item, err := s.workspaceUpdate(strings.TrimSuffix(file.Name(), ".json"))
		if err != nil {
			continue
		}

		rel, err := filepath.Rel(root, item.Directory)
		if err == nil && filepath.IsLocal(rel) {
			items = append(items, item)
		}
	}
	sort.Slice(items, func(i, j int) bool { return items[i].UpdatedAt.After(items[j].UpdatedAt) })
	return items, nil
}

func (s *Library) RestoreWorkspaceUpdate(ctx context.Context, path, id string) (WorkspaceLinkStatus, error) {
	s.writes.Lock()
	defer s.writes.Unlock()

	item, err := s.workspaceUpdate(id)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	dir, err := LocalDirectory(path)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if dir != item.Directory || path != dir {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	link, err := s.store.WorkspaceLink(ctx, dir)
	if err != nil {
		return WorkspaceLinkStatus{}, err
	}

	if link.ID != item.LinkID || link.SkillID != item.SkillID {
		return WorkspaceLinkStatus{}, ErrConflict
	}

	data, err := os.ReadFile(filepath.Join(s.snapshots, "workspace-recovery", id+".zip")) // #nosec G304 -- id is a canonical UUID inside snapshots/workspace-recovery.
	if err != nil || validateBackupSnapshot(data, item.Before) != nil {
		return WorkspaceLinkStatus{}, invalid(errors.New("更新前的备份缺失或损坏，未修改当前文件"))
	}

	return s.replaceLinkedVersion(ctx, link, data, item.After, item.Before, item.BaseDigest, true)
}
