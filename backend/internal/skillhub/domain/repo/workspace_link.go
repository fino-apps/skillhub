package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/workspace_link.go -package=mocks . IWorkspaceLinkRepo
type IWorkspaceLinkRepo interface {
	GetWorkspaceLink(ctx context.Context, id model.WorkspaceLinkID) (*model.WorkspaceLink, error)
	ListWorkspaceLinks(ctx context.Context, query model.ListWorkspaceLinkQuery) (model.ListWorkspaceLinkResult, error)
	CreateWorkspaceLink(ctx context.Context, entity *model.WorkspaceLink) (*model.WorkspaceLink, error)
	UpdateWorkspaceLink(ctx context.Context, entity *model.WorkspaceLink, updateMask []string) error
	DeleteWorkspaceLink(ctx context.Context, id model.WorkspaceLinkID) error
}
