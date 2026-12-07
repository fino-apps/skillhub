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

//go:generate mockgen -destination=mocks/mcp_access_settings_dao.go -package=mocks . IMcpAccessSettingsDao
type IMcpAccessSettingsDao interface {
	Get(ctx context.Context, id model.McpAccessSettingsID, opts ...db.Option) (*pmodel.McpAccessSettings, error)
	List(ctx context.Context, filter model.McpAccessSettingsFilter, afterID model.McpAccessSettingsID, limit int, opts ...db.Option) ([]*pmodel.McpAccessSettings, error)
	Count(ctx context.Context, filter model.McpAccessSettingsFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.McpAccessSettings, opts ...db.Option) (model.McpAccessSettingsID, error)
	Update(ctx context.Context, id model.McpAccessSettingsID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.McpAccessSettingsID, opts ...db.Option) error
}

type McpAccessSettingsDaoImpl struct {
	p db.Provider
}

func NewMcpAccessSettingsDaoImpl(p db.Provider) IMcpAccessSettingsDao {
	return &McpAccessSettingsDaoImpl{
		p: p,
	}
}

func AutoMigrateMcpAccessSettings(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.McpAccessSettings{}); err != nil {
		return fmt.Errorf("auto migrate mcp_access_settings model: %w", err)
	}

	return nil
}

func (m *McpAccessSettingsDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.McpAccessSettings{})
	return tx
}

func (m *McpAccessSettingsDaoImpl) Get(ctx context.Context, id model.McpAccessSettingsID, opts ...db.Option) (*pmodel.McpAccessSettings, error) {
	record := &pmodel.McpAccessSettings{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("mcp_access_settings %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *McpAccessSettingsDaoImpl) Create(ctx context.Context, record *pmodel.McpAccessSettings, opts ...db.Option) (model.McpAccessSettingsID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("mcp_access_settings already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *McpAccessSettingsDaoImpl) filteredQuery(ctx context.Context, filter model.McpAccessSettingsFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *McpAccessSettingsDaoImpl) List(ctx context.Context, filter model.McpAccessSettingsFilter, afterID model.McpAccessSettingsID, limit int, opts ...db.Option) ([]*pmodel.McpAccessSettings, error) {
	var records []*pmodel.McpAccessSettings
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

func (m *McpAccessSettingsDaoImpl) Count(ctx context.Context, filter model.McpAccessSettingsFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *McpAccessSettingsDaoImpl) Update(ctx context.Context, id model.McpAccessSettingsID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("mcp_access_settings already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_access_settings %s not found", id)
	}
	return nil
}

func (m *McpAccessSettingsDaoImpl) Delete(ctx context.Context, id model.McpAccessSettingsID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.McpAccessSettings{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_access_settings %s not found", id)
	}
	return nil
}
