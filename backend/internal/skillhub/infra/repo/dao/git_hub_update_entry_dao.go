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

//go:generate mockgen -destination=mocks/git_hub_update_entry_dao.go -package=mocks . IGitHubUpdateEntryDao
type IGitHubUpdateEntryDao interface {
	Get(ctx context.Context, id model.GitHubUpdateEntryID, opts ...db.Option) (*pmodel.GitHubUpdateEntry, error)
	List(ctx context.Context, filter model.GitHubUpdateEntryFilter, afterID model.GitHubUpdateEntryID, limit int, opts ...db.Option) ([]*pmodel.GitHubUpdateEntry, error)
	Count(ctx context.Context, filter model.GitHubUpdateEntryFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.GitHubUpdateEntry, opts ...db.Option) (model.GitHubUpdateEntryID, error)
	Update(ctx context.Context, id model.GitHubUpdateEntryID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.GitHubUpdateEntryID, opts ...db.Option) error
}

type GitHubUpdateEntryDaoImpl struct {
	p db.Provider
}

func NewGitHubUpdateEntryDaoImpl(p db.Provider) IGitHubUpdateEntryDao {
	return &GitHubUpdateEntryDaoImpl{
		p: p,
	}
}

func AutoMigrateGitHubUpdateEntry(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.GitHubUpdateEntry{}); err != nil {
		return fmt.Errorf("auto migrate git_hub_update_entry model: %w", err)
	}

	return nil
}

func (m *GitHubUpdateEntryDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.GitHubUpdateEntry{})
	return tx
}

func (m *GitHubUpdateEntryDaoImpl) Get(ctx context.Context, id model.GitHubUpdateEntryID, opts ...db.Option) (*pmodel.GitHubUpdateEntry, error) {
	record := &pmodel.GitHubUpdateEntry{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("git_hub_update_entry %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *GitHubUpdateEntryDaoImpl) Create(ctx context.Context, record *pmodel.GitHubUpdateEntry, opts ...db.Option) (model.GitHubUpdateEntryID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("git_hub_update_entry already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *GitHubUpdateEntryDaoImpl) filteredQuery(ctx context.Context, filter model.GitHubUpdateEntryFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *GitHubUpdateEntryDaoImpl) List(ctx context.Context, filter model.GitHubUpdateEntryFilter, afterID model.GitHubUpdateEntryID, limit int, opts ...db.Option) ([]*pmodel.GitHubUpdateEntry, error) {
	var records []*pmodel.GitHubUpdateEntry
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

func (m *GitHubUpdateEntryDaoImpl) Count(ctx context.Context, filter model.GitHubUpdateEntryFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *GitHubUpdateEntryDaoImpl) Update(ctx context.Context, id model.GitHubUpdateEntryID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("git_hub_update_entry already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("git_hub_update_entry %s not found", id)
	}
	return nil
}

func (m *GitHubUpdateEntryDaoImpl) Delete(ctx context.Context, id model.GitHubUpdateEntryID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.GitHubUpdateEntry{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("git_hub_update_entry %s not found", id)
	}
	return nil
}
