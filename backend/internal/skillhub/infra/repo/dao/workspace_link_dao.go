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

//go:generate mockgen -destination=mocks/workspace_link_dao.go -package=mocks . IWorkspaceLinkDao
type IWorkspaceLinkDao interface {
	Get(ctx context.Context, id model.WorkspaceLinkID, opts ...db.Option) (*pmodel.WorkspaceLink, error)
	List(ctx context.Context, filter model.WorkspaceLinkFilter, afterID model.WorkspaceLinkID, limit int, opts ...db.Option) ([]*pmodel.WorkspaceLink, error)
	Count(ctx context.Context, filter model.WorkspaceLinkFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.WorkspaceLink, opts ...db.Option) (model.WorkspaceLinkID, error)
	Update(ctx context.Context, id model.WorkspaceLinkID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.WorkspaceLinkID, opts ...db.Option) error
}

type WorkspaceLinkDaoImpl struct {
	p db.Provider
}

func NewWorkspaceLinkDaoImpl(p db.Provider) IWorkspaceLinkDao {
	return &WorkspaceLinkDaoImpl{
		p: p,
	}
}

func AutoMigrateWorkspaceLink(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.WorkspaceLink{}); err != nil {
		return fmt.Errorf("auto migrate workspace_link model: %w", err)
	}

	return nil
}

func (m *WorkspaceLinkDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.WorkspaceLink{})
	return tx
}

func (m *WorkspaceLinkDaoImpl) Get(ctx context.Context, id model.WorkspaceLinkID, opts ...db.Option) (*pmodel.WorkspaceLink, error) {
	record := &pmodel.WorkspaceLink{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("workspace_link %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *WorkspaceLinkDaoImpl) Create(ctx context.Context, record *pmodel.WorkspaceLink, opts ...db.Option) (model.WorkspaceLinkID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("workspace_link already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *WorkspaceLinkDaoImpl) filteredQuery(ctx context.Context, filter model.WorkspaceLinkFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *WorkspaceLinkDaoImpl) List(ctx context.Context, filter model.WorkspaceLinkFilter, afterID model.WorkspaceLinkID, limit int, opts ...db.Option) ([]*pmodel.WorkspaceLink, error) {
	var records []*pmodel.WorkspaceLink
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

func (m *WorkspaceLinkDaoImpl) Count(ctx context.Context, filter model.WorkspaceLinkFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *WorkspaceLinkDaoImpl) Update(ctx context.Context, id model.WorkspaceLinkID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("workspace_link already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("workspace_link %s not found", id)
	}
	return nil
}

func (m *WorkspaceLinkDaoImpl) Delete(ctx context.Context, id model.WorkspaceLinkID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.WorkspaceLink{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("workspace_link %s not found", id)
	}
	return nil
}
