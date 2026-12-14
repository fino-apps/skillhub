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

//go:generate mockgen -destination=mocks/skill_usage_event_dao.go -package=mocks . ISkillUsageEventDao
type ISkillUsageEventDao interface {
	Get(ctx context.Context, id model.SkillUsageEventID, opts ...db.Option) (*pmodel.SkillUsageEvent, error)
	List(ctx context.Context, filter model.SkillUsageEventFilter, afterID model.SkillUsageEventID, limit int, opts ...db.Option) ([]*pmodel.SkillUsageEvent, error)
	Count(ctx context.Context, filter model.SkillUsageEventFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.SkillUsageEvent, opts ...db.Option) (model.SkillUsageEventID, error)
	Update(ctx context.Context, id model.SkillUsageEventID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.SkillUsageEventID, opts ...db.Option) error
}

type SkillUsageEventDaoImpl struct {
	p db.Provider
}

func NewSkillUsageEventDaoImpl(p db.Provider) ISkillUsageEventDao {
	return &SkillUsageEventDaoImpl{
		p: p,
	}
}

func AutoMigrateSkillUsageEvent(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.SkillUsageEvent{}); err != nil {
		return fmt.Errorf("auto migrate skill_usage_event model: %w", err)
	}

	return nil
}

func (m *SkillUsageEventDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.SkillUsageEvent{})
	return tx
}

func (m *SkillUsageEventDaoImpl) Get(ctx context.Context, id model.SkillUsageEventID, opts ...db.Option) (*pmodel.SkillUsageEvent, error) {
	record := &pmodel.SkillUsageEvent{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("skill_usage_event %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *SkillUsageEventDaoImpl) Create(ctx context.Context, record *pmodel.SkillUsageEvent, opts ...db.Option) (model.SkillUsageEventID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("skill_usage_event already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *SkillUsageEventDaoImpl) filteredQuery(ctx context.Context, filter model.SkillUsageEventFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *SkillUsageEventDaoImpl) List(ctx context.Context, filter model.SkillUsageEventFilter, afterID model.SkillUsageEventID, limit int, opts ...db.Option) ([]*pmodel.SkillUsageEvent, error) {
	var records []*pmodel.SkillUsageEvent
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

func (m *SkillUsageEventDaoImpl) Count(ctx context.Context, filter model.SkillUsageEventFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *SkillUsageEventDaoImpl) Update(ctx context.Context, id model.SkillUsageEventID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("skill_usage_event already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("skill_usage_event %s not found", id)
	}
	return nil
}

func (m *SkillUsageEventDaoImpl) Delete(ctx context.Context, id model.SkillUsageEventID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.SkillUsageEvent{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("skill_usage_event %s not found", id)
	}
	return nil
}
