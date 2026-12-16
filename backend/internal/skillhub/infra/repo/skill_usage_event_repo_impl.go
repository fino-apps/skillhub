package repo

import (
	"context"
	"fmt"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	repomapper "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/mapper"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/pagination"
)

var _ domainrepo.ISkillUsageEventRepo = (*SkillUsageEventRepoImpl)(nil)

type SkillUsageEventRepoDeps struct {
	SkillUsageEventDao dao.ISkillUsageEventDao
	PageTokenCodec     *pagination.CursorCodec
}

type SkillUsageEventRepoImpl struct {
	skillUsageEventDao dao.ISkillUsageEventDao
	pageTokenCodec     *pagination.CursorCodec
}

func NewSkillUsageEventRepo(deps SkillUsageEventRepoDeps) domainrepo.ISkillUsageEventRepo {
	return &SkillUsageEventRepoImpl{
		skillUsageEventDao: deps.SkillUsageEventDao,
		pageTokenCodec:     deps.PageTokenCodec,
	}
}

func (r *SkillUsageEventRepoImpl) GetSkillUsageEvent(ctx context.Context, id model.SkillUsageEventID) (*model.SkillUsageEvent, error) {
	if r.skillUsageEventDao == nil {
		return nil, fmt.Errorf("skill_usage_event dao is nil")
	}

	record, err := r.skillUsageEventDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get skill_usage_event %s: %w", id, err)
	}

	return repomapper.RecordToSkillUsageEvent(record), nil
}

func (r *SkillUsageEventRepoImpl) ListSkillUsageEvents(ctx context.Context, query model.ListSkillUsageEventQuery) (model.ListSkillUsageEventResult, error) {
	if r.skillUsageEventDao == nil {
		return model.ListSkillUsageEventResult{}, fmt.Errorf("skill_usage_event dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "skill_usage_event", query.Filter)
	if err != nil {
		return model.ListSkillUsageEventResult{}, core.NewBadRequestError("resolve skill_usage_event pagination: %v", err)
	}

	records, err := r.skillUsageEventDao.List(ctx, query.Filter, model.SkillUsageEventID(afterID), pageSize+1)
	if err != nil {
		return model.ListSkillUsageEventResult{}, fmt.Errorf("list skill_usage_events: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.skillUsageEventDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListSkillUsageEventResult{}, fmt.Errorf("count skill_usage_events: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListSkillUsageEventResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListSkillUsageEventResult{
		Items:         repomapper.RecordsToSkillUsageEvents(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *SkillUsageEventRepoImpl) CreateSkillUsageEvent(ctx context.Context, entity *model.SkillUsageEvent) (*model.SkillUsageEvent, error) {
	if entity == nil {
		return nil, fmt.Errorf("skill_usage_event is nil")
	}

	if r.skillUsageEventDao == nil {
		return nil, fmt.Errorf("skill_usage_event dao is nil")
	}

	record := repomapper.SkillUsageEventToRecord(entity)
	if _, err := r.skillUsageEventDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create skill_usage_event: %w", err)
	}

	return repomapper.RecordToSkillUsageEvent(record), nil
}

func (r *SkillUsageEventRepoImpl) UpdateSkillUsageEvent(ctx context.Context, entity *model.SkillUsageEvent, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("skill_usage_event is nil")
	}

	if r.skillUsageEventDao == nil {
		return fmt.Errorf("skill_usage_event dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.skillUsageEventDao.Update(ctx, snapshot.ID, repomapper.SkillUsageEventFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update skill_usage_event %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *SkillUsageEventRepoImpl) DeleteSkillUsageEvent(ctx context.Context, id model.SkillUsageEventID) error {
	if r.skillUsageEventDao == nil {
		return fmt.Errorf("skill_usage_event dao is nil")
	}

	if err := r.skillUsageEventDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete skill_usage_event %s: %w", id, err)
	}

	return nil
}
