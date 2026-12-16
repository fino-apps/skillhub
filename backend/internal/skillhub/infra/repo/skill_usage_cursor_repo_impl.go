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

var _ domainrepo.ISkillUsageCursorRepo = (*SkillUsageCursorRepoImpl)(nil)

type SkillUsageCursorRepoDeps struct {
	SkillUsageCursorDao dao.ISkillUsageCursorDao
	PageTokenCodec      *pagination.CursorCodec
}

type SkillUsageCursorRepoImpl struct {
	skillUsageCursorDao dao.ISkillUsageCursorDao
	pageTokenCodec      *pagination.CursorCodec
}

func NewSkillUsageCursorRepo(deps SkillUsageCursorRepoDeps) domainrepo.ISkillUsageCursorRepo {
	return &SkillUsageCursorRepoImpl{
		skillUsageCursorDao: deps.SkillUsageCursorDao,
		pageTokenCodec:      deps.PageTokenCodec,
	}
}

func (r *SkillUsageCursorRepoImpl) GetSkillUsageCursor(ctx context.Context, id model.SkillUsageCursorID) (*model.SkillUsageCursor, error) {
	if r.skillUsageCursorDao == nil {
		return nil, fmt.Errorf("skill_usage_cursor dao is nil")
	}

	record, err := r.skillUsageCursorDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get skill_usage_cursor %s: %w", id, err)
	}

	return repomapper.RecordToSkillUsageCursor(record), nil
}

func (r *SkillUsageCursorRepoImpl) ListSkillUsageCursors(ctx context.Context, query model.ListSkillUsageCursorQuery) (model.ListSkillUsageCursorResult, error) {
	if r.skillUsageCursorDao == nil {
		return model.ListSkillUsageCursorResult{}, fmt.Errorf("skill_usage_cursor dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "skill_usage_cursor", query.Filter)
	if err != nil {
		return model.ListSkillUsageCursorResult{}, core.NewBadRequestError("resolve skill_usage_cursor pagination: %v", err)
	}

	records, err := r.skillUsageCursorDao.List(ctx, query.Filter, model.SkillUsageCursorID(afterID), pageSize+1)
	if err != nil {
		return model.ListSkillUsageCursorResult{}, fmt.Errorf("list skill_usage_cursors: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.skillUsageCursorDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListSkillUsageCursorResult{}, fmt.Errorf("count skill_usage_cursors: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListSkillUsageCursorResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListSkillUsageCursorResult{
		Items:         repomapper.RecordsToSkillUsageCursors(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *SkillUsageCursorRepoImpl) CreateSkillUsageCursor(ctx context.Context, entity *model.SkillUsageCursor) (*model.SkillUsageCursor, error) {
	if entity == nil {
		return nil, fmt.Errorf("skill_usage_cursor is nil")
	}

	if r.skillUsageCursorDao == nil {
		return nil, fmt.Errorf("skill_usage_cursor dao is nil")
	}

	record := repomapper.SkillUsageCursorToRecord(entity)
	if _, err := r.skillUsageCursorDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create skill_usage_cursor: %w", err)
	}

	return repomapper.RecordToSkillUsageCursor(record), nil
}

func (r *SkillUsageCursorRepoImpl) UpdateSkillUsageCursor(ctx context.Context, entity *model.SkillUsageCursor, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("skill_usage_cursor is nil")
	}

	if r.skillUsageCursorDao == nil {
		return fmt.Errorf("skill_usage_cursor dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.skillUsageCursorDao.Update(ctx, snapshot.ID, repomapper.SkillUsageCursorFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update skill_usage_cursor %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *SkillUsageCursorRepoImpl) DeleteSkillUsageCursor(ctx context.Context, id model.SkillUsageCursorID) error {
	if r.skillUsageCursorDao == nil {
		return fmt.Errorf("skill_usage_cursor dao is nil")
	}

	if err := r.skillUsageCursorDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete skill_usage_cursor %s: %w", id, err)
	}

	return nil
}
