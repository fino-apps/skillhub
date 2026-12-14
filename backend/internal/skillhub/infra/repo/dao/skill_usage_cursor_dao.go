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

//go:generate mockgen -destination=mocks/skill_usage_cursor_dao.go -package=mocks . ISkillUsageCursorDao
type ISkillUsageCursorDao interface {
	Get(ctx context.Context, id model.SkillUsageCursorID, opts ...db.Option) (*pmodel.SkillUsageCursor, error)
	List(ctx context.Context, filter model.SkillUsageCursorFilter, afterID model.SkillUsageCursorID, limit int, opts ...db.Option) ([]*pmodel.SkillUsageCursor, error)
	Count(ctx context.Context, filter model.SkillUsageCursorFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.SkillUsageCursor, opts ...db.Option) (model.SkillUsageCursorID, error)
	Update(ctx context.Context, id model.SkillUsageCursorID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.SkillUsageCursorID, opts ...db.Option) error
}

type SkillUsageCursorDaoImpl struct {
	p db.Provider
}

func NewSkillUsageCursorDaoImpl(p db.Provider) ISkillUsageCursorDao {
	return &SkillUsageCursorDaoImpl{
		p: p,
	}
}

func AutoMigrateSkillUsageCursor(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.SkillUsageCursor{}); err != nil {
		return fmt.Errorf("auto migrate skill_usage_cursor model: %w", err)
	}

	return nil
}

func (m *SkillUsageCursorDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.SkillUsageCursor{})
	return tx
}

func (m *SkillUsageCursorDaoImpl) Get(ctx context.Context, id model.SkillUsageCursorID, opts ...db.Option) (*pmodel.SkillUsageCursor, error) {
	record := &pmodel.SkillUsageCursor{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("skill_usage_cursor %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *SkillUsageCursorDaoImpl) Create(ctx context.Context, record *pmodel.SkillUsageCursor, opts ...db.Option) (model.SkillUsageCursorID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("skill_usage_cursor already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *SkillUsageCursorDaoImpl) filteredQuery(ctx context.Context, filter model.SkillUsageCursorFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *SkillUsageCursorDaoImpl) List(ctx context.Context, filter model.SkillUsageCursorFilter, afterID model.SkillUsageCursorID, limit int, opts ...db.Option) ([]*pmodel.SkillUsageCursor, error) {
	var records []*pmodel.SkillUsageCursor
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

func (m *SkillUsageCursorDaoImpl) Count(ctx context.Context, filter model.SkillUsageCursorFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *SkillUsageCursorDaoImpl) Update(ctx context.Context, id model.SkillUsageCursorID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("skill_usage_cursor already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("skill_usage_cursor %s not found", id)
	}
	return nil
}

func (m *SkillUsageCursorDaoImpl) Delete(ctx context.Context, id model.SkillUsageCursorID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.SkillUsageCursor{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("skill_usage_cursor %s not found", id)
	}
	return nil
}
