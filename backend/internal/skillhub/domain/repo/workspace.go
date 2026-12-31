package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/workspace.go -package=mocks . IWorkspaceRepo
type IWorkspaceRepo interface {
	GetWorkspace(ctx context.Context, id model.WorkspaceID) (*model.Workspace, error)
	ListWorkspaces(ctx context.Context, query model.ListWorkspaceQuery) (model.ListWorkspaceResult, error)
	CreateWorkspace(ctx context.Context, entity *model.Workspace) (*model.Workspace, error)
	UpdateWorkspace(ctx context.Context, entity *model.Workspace, updateMask []string) error
	DeleteWorkspace(ctx context.Context, id model.WorkspaceID) error
}
