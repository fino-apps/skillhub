package service

import (
	"context"
	"strings"

	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-io/core/go/fino/core"
	"github.com/google/uuid"
)

type WorkspaceItem = port.WorkspaceItem

const (
	SharedWorkspaceID   = port.SharedWorkspaceID
	SharedWorkspaceName = port.SharedWorkspaceName
	WorkspaceScopeUser  = port.WorkspaceScopeUser
	WorkspaceScopeProj  = port.WorkspaceScopeProj
)

var (
	ErrWorkspaceNotFound  = port.ErrWorkspaceNotFound
	ErrWorkspaceConflict  = port.ErrWorkspaceConflict
	ErrWorkspaceProtected = port.ErrWorkspaceProtected
)

type WorkspaceService struct {
	store port.WorkspaceStore
}

func NewWorkspaceService(store port.WorkspaceStore) *WorkspaceService {
	return &WorkspaceService{
		store: store,
	}
}

func (s *WorkspaceService) List(ctx context.Context) ([]WorkspaceItem, error) {
	return s.store.List(ctx)
}

func (s *WorkspaceService) Create(ctx context.Context, item WorkspaceItem) (WorkspaceItem, error) {
	normalized, err := normalizeWorkspace(item, false)
	if err != nil {
		return WorkspaceItem{}, err
	}
	if normalized.ID == "" {
		id, err := uuid.NewV7()
		if err != nil {
			return WorkspaceItem{}, err
		}
		normalized.ID = id.String()
	}

	return s.store.Create(ctx, normalized)
}

func (s *WorkspaceService) Update(ctx context.Context, item WorkspaceItem) (WorkspaceItem, error) {
	normalized, err := normalizeWorkspace(item, true)
	if err != nil {
		return WorkspaceItem{}, err
	}

	return s.store.Update(ctx, normalized)
}

func (s *WorkspaceService) Delete(ctx context.Context, id string) error {
	trimmed := strings.TrimSpace(id)
	if trimmed == "" {
		return core.NewInvalidArgumentError("workspace id is required")
	}
	if trimmed == SharedWorkspaceID {
		return ErrWorkspaceProtected
	}

	return s.store.Delete(ctx, trimmed)
}

func (s *WorkspaceService) Replace(ctx context.Context, items []WorkspaceItem) ([]WorkspaceItem, error) {
	normalized := make([]WorkspaceItem, 0, len(items)+1)
	seenIDs := make(map[string]struct{}, len(items)+1)
	seenDirs := make(map[string]struct{}, len(items)+1)
	hasShared := false

	for _, raw := range items {
		item, err := normalizeWorkspace(raw, false)
		if err != nil {
			return nil, err
		}
		if item.ID == "" {
			id, err := uuid.NewV7()
			if err != nil {
				return nil, err
			}
			item.ID = id.String()
		}
		if _, exists := seenIDs[item.ID]; exists {
			return nil, core.NewInvalidArgumentError("duplicate workspace id: %s", item.ID)
		}
		seenIDs[item.ID] = struct{}{}

		if item.ID == SharedWorkspaceID {
			hasShared = true
		} else if item.Path != "" {
			dirKey := item.Scope + "\x00" + item.Path
			if _, exists := seenDirs[dirKey]; exists {
				return nil, core.NewInvalidArgumentError("duplicate workspace directory: %s", item.Path)
			}
			seenDirs[dirKey] = struct{}{}
		}

		normalized = append(normalized, item)
	}

	if !hasShared {
		shared := WorkspaceItem{
			ID:        SharedWorkspaceID,
			Name:      SharedWorkspaceName,
			Scope:     WorkspaceScopeUser,
			SortOrder: 0,
		}
		normalized = append([]WorkspaceItem{shared}, normalized...)
	}

	return s.store.Replace(ctx, normalized)
}

func normalizeWorkspace(item WorkspaceItem, requireID bool) (WorkspaceItem, error) {
	item.ID = strings.TrimSpace(item.ID)
	item.Name = strings.TrimSpace(item.Name)
	item.Scope = strings.TrimSpace(item.Scope)
	item.Path = normalizeWorkspaceDir(item.Path)
	item.ProjectRoot = normalizeWorkspaceDir(item.ProjectRoot)
	item.Icon = strings.TrimSpace(item.Icon)
	item.IconColor = strings.TrimSpace(item.IconColor)
	item.ExtraDirectories = normalizeExtraDirectories(item.ExtraDirectories, item.Path)

	if requireID && item.ID == "" {
		return WorkspaceItem{}, core.NewInvalidArgumentError("workspace id is required")
	}
	if item.ID == SharedWorkspaceID {
		item.Scope = WorkspaceScopeUser
		if item.Name == "" {
			item.Name = SharedWorkspaceName
		}
	}
	if item.Name == "" {
		return WorkspaceItem{}, core.NewInvalidArgumentError("workspace name is required")
	}
	if item.Scope != WorkspaceScopeUser && item.Scope != WorkspaceScopeProj {
		return WorkspaceItem{}, core.NewInvalidArgumentError("workspace scope must be user or project")
	}
	if item.Scope == WorkspaceScopeProj && item.Path == "" {
		return WorkspaceItem{}, core.NewInvalidArgumentError("project workspace path is required")
	}

	return item, nil
}

func normalizeWorkspaceDir(value string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return ""
	}
	if trimmed == "/" {
		return "/"
	}

	return strings.TrimRight(trimmed, "/")
}

func normalizeExtraDirectories(values []string, primary string) []string {
	if len(values) == 0 {
		return nil
	}

	seen := make(map[string]struct{}, len(values)+1)
	if primary != "" {
		seen[primary] = struct{}{}
	}

	result := make([]string, 0, len(values))
	for _, value := range values {
		dir := normalizeWorkspaceDir(value)
		if dir == "" {
			continue
		}
		if _, exists := seen[dir]; exists {
			continue
		}
		seen[dir] = struct{}{}
		result = append(result, dir)
	}

	return result
}
