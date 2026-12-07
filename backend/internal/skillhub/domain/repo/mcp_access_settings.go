package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/mcp_access_settings.go -package=mocks . IMcpAccessSettingsRepo
type IMcpAccessSettingsRepo interface {
	GetMcpAccessSettings(ctx context.Context, id model.McpAccessSettingsID) (*model.McpAccessSettings, error)
	ListMcpAccessSettingss(ctx context.Context, query model.ListMcpAccessSettingsQuery) (model.ListMcpAccessSettingsResult, error)
	CreateMcpAccessSettings(ctx context.Context, entity *model.McpAccessSettings) (*model.McpAccessSettings, error)
	UpdateMcpAccessSettings(ctx context.Context, entity *model.McpAccessSettings, updateMask []string) error
	DeleteMcpAccessSettings(ctx context.Context, id model.McpAccessSettingsID) error
}
