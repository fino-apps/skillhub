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

//go:generate mockgen -destination=mocks/proxy_settings_dao.go -package=mocks . IProxySettingsDao
type IProxySettingsDao interface {
	Get(ctx context.Context, id model.ProxySettingsID, opts ...db.Option) (*pmodel.ProxySettings, error)
	List(ctx context.Context, filter model.ProxySettingsFilter, afterID model.ProxySettingsID, limit int, opts ...db.Option) ([]*pmodel.ProxySettings, error)
	Count(ctx context.Context, filter model.ProxySettingsFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.ProxySettings, opts ...db.Option) (model.ProxySettingsID, error)
	Update(ctx context.Context, id model.ProxySettingsID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.ProxySettingsID, opts ...db.Option) error
}

type ProxySettingsDaoImpl struct {
	p db.Provider
}

func NewProxySettingsDaoImpl(p db.Provider) IProxySettingsDao {
	return &ProxySettingsDaoImpl{
		p: p,
	}
}

func AutoMigrateProxySettings(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.ProxySettings{}); err != nil {
		return fmt.Errorf("auto migrate proxy_settings model: %w", err)
	}

	return nil
}

func (m *ProxySettingsDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.ProxySettings{})
	return tx
}

func (m *ProxySettingsDaoImpl) Get(ctx context.Context, id model.ProxySettingsID, opts ...db.Option) (*pmodel.ProxySettings, error) {
	record := &pmodel.ProxySettings{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("proxy_settings %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *ProxySettingsDaoImpl) Create(ctx context.Context, record *pmodel.ProxySettings, opts ...db.Option) (model.ProxySettingsID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("proxy_settings already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *ProxySettingsDaoImpl) filteredQuery(ctx context.Context, filter model.ProxySettingsFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *ProxySettingsDaoImpl) List(ctx context.Context, filter model.ProxySettingsFilter, afterID model.ProxySettingsID, limit int, opts ...db.Option) ([]*pmodel.ProxySettings, error) {
	var records []*pmodel.ProxySettings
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

func (m *ProxySettingsDaoImpl) Count(ctx context.Context, filter model.ProxySettingsFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *ProxySettingsDaoImpl) Update(ctx context.Context, id model.ProxySettingsID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("proxy_settings already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("proxy_settings %s not found", id)
	}
	return nil
}

func (m *ProxySettingsDaoImpl) Delete(ctx context.Context, id model.ProxySettingsID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.ProxySettings{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("proxy_settings %s not found", id)
	}
	return nil
}
