package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/mcp_sync_operation.go -package=mocks . IMcpSyncOperationRepo
type IMcpSyncOperationRepo interface {
	GetMcpSyncOperation(ctx context.Context, id model.McpSyncOperationID) (*model.McpSyncOperation, error)
	ListMcpSyncOperations(ctx context.Context, query model.ListMcpSyncOperationQuery) (model.ListMcpSyncOperationResult, error)
	CreateMcpSyncOperation(ctx context.Context, entity *model.McpSyncOperation) (*model.McpSyncOperation, error)
	UpdateMcpSyncOperation(ctx context.Context, entity *model.McpSyncOperation, updateMask []string) error
	DeleteMcpSyncOperation(ctx context.Context, id model.McpSyncOperationID) error
}
