package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/mcp_sync_target.go -package=mocks . IMcpSyncTargetRepo
type IMcpSyncTargetRepo interface {
	GetMcpSyncTarget(ctx context.Context, id model.McpSyncTargetID) (*model.McpSyncTarget, error)
	ListMcpSyncTargets(ctx context.Context, query model.ListMcpSyncTargetQuery) (model.ListMcpSyncTargetResult, error)
	CreateMcpSyncTarget(ctx context.Context, entity *model.McpSyncTarget) (*model.McpSyncTarget, error)
	UpdateMcpSyncTarget(ctx context.Context, entity *model.McpSyncTarget, updateMask []string) error
	DeleteMcpSyncTarget(ctx context.Context, id model.McpSyncTargetID) error
}
