package repo

import (
	"context"

	"github.com/fino-io/core/go/fino/core"
)

const (
	SharedWorkspaceID   = "user-agents"
	SharedWorkspaceName = "共享技能"
	WorkspaceScopeUser  = "user"
	WorkspaceScopeProj  = "project"
)

var (
	ErrWorkspaceNotFound  = core.NewNotFoundError("workspace not found")
	ErrWorkspaceConflict  = core.NewAlreadyExistsError("workspace already exists")
	ErrWorkspaceProtected = core.NewInvalidArgumentError("shared workspace cannot be deleted")
)

type WorkspaceItem struct {
	ID               string
	Name             string
	Scope            string
	Path             string
	ExtraDirectories []string
	ProjectRoot      string
	Icon             string
	IconColor        string
	SortOrder        int32
}

type WorkspaceStore interface {
	List(ctx context.Context) ([]WorkspaceItem, error)
	Create(ctx context.Context, item WorkspaceItem) (WorkspaceItem, error)
	Update(ctx context.Context, item WorkspaceItem) (WorkspaceItem, error)
	Delete(ctx context.Context, id string) error
	Replace(ctx context.Context, items []WorkspaceItem) ([]WorkspaceItem, error)
}
