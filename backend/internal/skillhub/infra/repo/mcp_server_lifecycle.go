package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	stored "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"gorm.io/gorm"
)

type mcpServerLifecycle struct {
	port.IMcpServerRepo
	db db.Provider
}

// WithMcpServerLifecycle keeps client entries intact when a definition is
// deleted and releases their ownership in the same database transaction.
func WithMcpServerLifecycle(store port.IMcpServerRepo, provider db.Provider) port.IMcpServerRepo {
	return &mcpServerLifecycle{
		IMcpServerRepo: store,
		db:             provider,
	}
}

func (r *mcpServerLifecycle) DeleteMcpServer(ctx context.Context, id model.McpServerID) error {
	return r.db.Transaction(ctx, func(tx *gorm.DB) error {
		var count int64
		if err := tx.Model(&stored.McpSyncOperation{}).
			Where("server_id = ? AND (status IN ? OR backup_path <> '')", id, []string{"prepared", "conflict"}).
			Count(&count).Error; err != nil {
			return err
		}
		if count != 0 {
			return port.ErrMcpSyncConflict
		}

		if err := tx.Where("server_id = ?", id).Delete(&stored.McpSyncTarget{}).Error; err != nil {
			return err
		}

		result := tx.Where("id = ?", id).Delete(&stored.McpServer{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return core.NewNotFoundError("mcp server not found")
		}

		return nil
	})
}
