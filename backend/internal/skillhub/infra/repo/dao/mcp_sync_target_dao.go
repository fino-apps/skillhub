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

//go:generate mockgen -destination=mocks/mcp_sync_target_dao.go -package=mocks . IMcpSyncTargetDao
type IMcpSyncTargetDao interface {
	Get(ctx context.Context, id model.McpSyncTargetID, opts ...db.Option) (*pmodel.McpSyncTarget, error)
	List(ctx context.Context, filter model.McpSyncTargetFilter, afterID model.McpSyncTargetID, limit int, opts ...db.Option) ([]*pmodel.McpSyncTarget, error)
	Count(ctx context.Context, filter model.McpSyncTargetFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.McpSyncTarget, opts ...db.Option) (model.McpSyncTargetID, error)
	Update(ctx context.Context, id model.McpSyncTargetID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.McpSyncTargetID, opts ...db.Option) error
}

type McpSyncTargetDaoImpl struct {
	p db.Provider
}

func NewMcpSyncTargetDaoImpl(p db.Provider) IMcpSyncTargetDao {
	return &McpSyncTargetDaoImpl{
		p: p,
	}
}

func AutoMigrateMcpSyncTarget(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.McpSyncTarget{}); err != nil {
		return fmt.Errorf("auto migrate mcp_sync_target model: %w", err)
	}

	return nil
}

func (m *McpSyncTargetDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.McpSyncTarget{})
	return tx
}

func (m *McpSyncTargetDaoImpl) Get(ctx context.Context, id model.McpSyncTargetID, opts ...db.Option) (*pmodel.McpSyncTarget, error) {
	record := &pmodel.McpSyncTarget{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("mcp_sync_target %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *McpSyncTargetDaoImpl) Create(ctx context.Context, record *pmodel.McpSyncTarget, opts ...db.Option) (model.McpSyncTargetID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("mcp_sync_target already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *McpSyncTargetDaoImpl) filteredQuery(ctx context.Context, filter model.McpSyncTargetFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *McpSyncTargetDaoImpl) List(ctx context.Context, filter model.McpSyncTargetFilter, afterID model.McpSyncTargetID, limit int, opts ...db.Option) ([]*pmodel.McpSyncTarget, error) {
	var records []*pmodel.McpSyncTarget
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

func (m *McpSyncTargetDaoImpl) Count(ctx context.Context, filter model.McpSyncTargetFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *McpSyncTargetDaoImpl) Update(ctx context.Context, id model.McpSyncTargetID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("mcp_sync_target already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_sync_target %s not found", id)
	}
	return nil
}

func (m *McpSyncTargetDaoImpl) Delete(ctx context.Context, id model.McpSyncTargetID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.McpSyncTarget{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_sync_target %s not found", id)
	}
	return nil
}
