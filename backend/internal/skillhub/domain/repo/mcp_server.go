package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/mcp_server.go -package=mocks . IMcpServerRepo
type IMcpServerRepo interface {
	GetMcpServer(ctx context.Context, id model.McpServerID) (*model.McpServer, error)
	ListMcpServers(ctx context.Context, query model.ListMcpServerQuery) (model.ListMcpServerResult, error)
	CreateMcpServer(ctx context.Context, entity *model.McpServer) (*model.McpServer, error)
	UpdateMcpServer(ctx context.Context, entity *model.McpServer, updateMask []string) error
	DeleteMcpServer(ctx context.Context, id model.McpServerID) error
}
