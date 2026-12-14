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

//go:generate mockgen -destination=mocks/skill_usage_settings_dao.go -package=mocks . ISkillUsageSettingsDao
type ISkillUsageSettingsDao interface {
	Get(ctx context.Context, id model.SkillUsageSettingsID, opts ...db.Option) (*pmodel.SkillUsageSettings, error)
	List(ctx context.Context, filter model.SkillUsageSettingsFilter, afterID model.SkillUsageSettingsID, limit int, opts ...db.Option) ([]*pmodel.SkillUsageSettings, error)
	Count(ctx context.Context, filter model.SkillUsageSettingsFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.SkillUsageSettings, opts ...db.Option) (model.SkillUsageSettingsID, error)
	Update(ctx context.Context, id model.SkillUsageSettingsID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.SkillUsageSettingsID, opts ...db.Option) error
}

type SkillUsageSettingsDaoImpl struct {
	p db.Provider
}

func NewSkillUsageSettingsDaoImpl(p db.Provider) ISkillUsageSettingsDao {
	return &SkillUsageSettingsDaoImpl{
		p: p,
	}
}

func AutoMigrateSkillUsageSettings(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.SkillUsageSettings{}); err != nil {
		return fmt.Errorf("auto migrate skill_usage_settings model: %w", err)
	}

	return nil
}

func (m *SkillUsageSettingsDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.SkillUsageSettings{})
	return tx
}

func (m *SkillUsageSettingsDaoImpl) Get(ctx context.Context, id model.SkillUsageSettingsID, opts ...db.Option) (*pmodel.SkillUsageSettings, error) {
	record := &pmodel.SkillUsageSettings{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("skill_usage_settings %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *SkillUsageSettingsDaoImpl) Create(ctx context.Context, record *pmodel.SkillUsageSettings, opts ...db.Option) (model.SkillUsageSettingsID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("skill_usage_settings already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *SkillUsageSettingsDaoImpl) filteredQuery(ctx context.Context, filter model.SkillUsageSettingsFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *SkillUsageSettingsDaoImpl) List(ctx context.Context, filter model.SkillUsageSettingsFilter, afterID model.SkillUsageSettingsID, limit int, opts ...db.Option) ([]*pmodel.SkillUsageSettings, error) {
	var records []*pmodel.SkillUsageSettings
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

func (m *SkillUsageSettingsDaoImpl) Count(ctx context.Context, filter model.SkillUsageSettingsFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *SkillUsageSettingsDaoImpl) Update(ctx context.Context, id model.SkillUsageSettingsID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("skill_usage_settings already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("skill_usage_settings %s not found", id)
	}
	return nil
}

func (m *SkillUsageSettingsDaoImpl) Delete(ctx context.Context, id model.SkillUsageSettingsID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.SkillUsageSettings{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("skill_usage_settings %s not found", id)
	}
	return nil
}
