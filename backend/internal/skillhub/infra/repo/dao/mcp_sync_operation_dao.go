package dao

import (
	"context"
	"errors"
	"fmt"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	pmodel "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"gorm.io/gorm"
)

//go:generate mockgen -destination=mocks/mcp_sync_operation_dao.go -package=mocks . IMcpSyncOperationDao
type IMcpSyncOperationDao interface {
	Get(ctx context.Context, id model.McpSyncOperationID, opts ...db.Option) (*pmodel.McpSyncOperation, error)
	List(ctx context.Context, filter model.McpSyncOperationFilter, afterID model.McpSyncOperationID, limit int, opts ...db.Option) ([]*pmodel.McpSyncOperation, error)
	Count(ctx context.Context, filter model.McpSyncOperationFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.McpSyncOperation, opts ...db.Option) (model.McpSyncOperationID, error)
	Update(ctx context.Context, id model.McpSyncOperationID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.McpSyncOperationID, opts ...db.Option) error
}

type McpSyncOperationDaoImpl struct {
	p db.Provider
}

func NewMcpSyncOperationDaoImpl(p db.Provider) IMcpSyncOperationDao {
	return &McpSyncOperationDaoImpl{
		p: p,
	}
}

func AutoMigrateMcpSyncOperation(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.McpSyncOperation{}); err != nil {
		return fmt.Errorf("auto migrate mcp_sync_operation model: %w", err)
	}

	return nil
}

func (m *McpSyncOperationDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.McpSyncOperation{})
	return tx
}

func (m *McpSyncOperationDaoImpl) Get(ctx context.Context, id model.McpSyncOperationID, opts ...db.Option) (*pmodel.McpSyncOperation, error) {
	record := &pmodel.McpSyncOperation{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("mcp_sync_operation %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *McpSyncOperationDaoImpl) Create(ctx context.Context, record *pmodel.McpSyncOperation, opts ...db.Option) (model.McpSyncOperationID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("mcp_sync_operation already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *McpSyncOperationDaoImpl) filteredQuery(ctx context.Context, filter model.McpSyncOperationFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *McpSyncOperationDaoImpl) List(ctx context.Context, filter model.McpSyncOperationFilter, afterID model.McpSyncOperationID, limit int, opts ...db.Option) ([]*pmodel.McpSyncOperation, error) {
	var records []*pmodel.McpSyncOperation
	tx := m.filteredQuery(ctx, filter, opts...)
	tx = tx.Order("id DESC")
	if afterID != "" {
		tx = tx.Where("id < ?", afterID)
	}
	if limit > 0 {
		tx = tx.Limit(limit)
	}
	if err := tx.Find(&records).Error; err != nil {
		return nil, err
	}

	return records, nil
}

func (m *McpSyncOperationDaoImpl) Count(ctx context.Context, filter model.McpSyncOperationFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *McpSyncOperationDaoImpl) Update(ctx context.Context, id model.McpSyncOperationID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("mcp_sync_operation already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_sync_operation %s not found", id)
	}
	return nil
}

func (m *McpSyncOperationDaoImpl) Delete(ctx context.Context, id model.McpSyncOperationID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.McpSyncOperation{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_sync_operation %s not found", id)
	}
	return nil
}
