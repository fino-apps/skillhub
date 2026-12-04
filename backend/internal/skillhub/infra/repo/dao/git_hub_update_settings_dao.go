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

//go:generate mockgen -destination=mocks/git_hub_update_settings_dao.go -package=mocks . IGitHubUpdateSettingsDao
type IGitHubUpdateSettingsDao interface {
	Get(ctx context.Context, id model.GitHubUpdateSettingsID, opts ...db.Option) (*pmodel.GitHubUpdateSettings, error)
	List(ctx context.Context, filter model.GitHubUpdateSettingsFilter, afterID model.GitHubUpdateSettingsID, limit int, opts ...db.Option) ([]*pmodel.GitHubUpdateSettings, error)
	Count(ctx context.Context, filter model.GitHubUpdateSettingsFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.GitHubUpdateSettings, opts ...db.Option) (model.GitHubUpdateSettingsID, error)
	Update(ctx context.Context, id model.GitHubUpdateSettingsID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.GitHubUpdateSettingsID, opts ...db.Option) error
}

type GitHubUpdateSettingsDaoImpl struct {
	p db.Provider
}

func NewGitHubUpdateSettingsDaoImpl(p db.Provider) IGitHubUpdateSettingsDao {
	return &GitHubUpdateSettingsDaoImpl{
		p: p,
	}
}

func AutoMigrateGitHubUpdateSettings(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.GitHubUpdateSettings{}); err != nil {
		return fmt.Errorf("auto migrate git_hub_update_settings model: %w", err)
	}

	return nil
}

func (m *GitHubUpdateSettingsDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.GitHubUpdateSettings{})
	return tx
}

func (m *GitHubUpdateSettingsDaoImpl) Get(ctx context.Context, id model.GitHubUpdateSettingsID, opts ...db.Option) (*pmodel.GitHubUpdateSettings, error) {
	record := &pmodel.GitHubUpdateSettings{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("git_hub_update_settings %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *GitHubUpdateSettingsDaoImpl) Create(ctx context.Context, record *pmodel.GitHubUpdateSettings, opts ...db.Option) (model.GitHubUpdateSettingsID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("git_hub_update_settings already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *GitHubUpdateSettingsDaoImpl) filteredQuery(ctx context.Context, filter model.GitHubUpdateSettingsFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *GitHubUpdateSettingsDaoImpl) List(ctx context.Context, filter model.GitHubUpdateSettingsFilter, afterID model.GitHubUpdateSettingsID, limit int, opts ...db.Option) ([]*pmodel.GitHubUpdateSettings, error) {
	var records []*pmodel.GitHubUpdateSettings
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

func (m *GitHubUpdateSettingsDaoImpl) Count(ctx context.Context, filter model.GitHubUpdateSettingsFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *GitHubUpdateSettingsDaoImpl) Update(ctx context.Context, id model.GitHubUpdateSettingsID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("git_hub_update_settings already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("git_hub_update_settings %s not found", id)
	}
	return nil
}

func (m *GitHubUpdateSettingsDaoImpl) Delete(ctx context.Context, id model.GitHubUpdateSettingsID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.GitHubUpdateSettings{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("git_hub_update_settings %s not found", id)
	}
	return nil
}
