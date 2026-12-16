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

var _ domainrepo.ISkillUsageSettingsRepo = (*SkillUsageSettingsRepoImpl)(nil)

type SkillUsageSettingsRepoDeps struct {
	SkillUsageSettingsDao dao.ISkillUsageSettingsDao
	PageTokenCodec        *pagination.CursorCodec
}

type SkillUsageSettingsRepoImpl struct {
	skillUsageSettingsDao dao.ISkillUsageSettingsDao
	pageTokenCodec        *pagination.CursorCodec
}

func NewSkillUsageSettingsRepo(deps SkillUsageSettingsRepoDeps) domainrepo.ISkillUsageSettingsRepo {
	return &SkillUsageSettingsRepoImpl{
		skillUsageSettingsDao: deps.SkillUsageSettingsDao,
		pageTokenCodec:        deps.PageTokenCodec,
	}
}

func (r *SkillUsageSettingsRepoImpl) GetSkillUsageSettings(ctx context.Context, id model.SkillUsageSettingsID) (*model.SkillUsageSettings, error) {
	if r.skillUsageSettingsDao == nil {
		return nil, fmt.Errorf("skill_usage_settings dao is nil")
	}

	record, err := r.skillUsageSettingsDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get skill_usage_settings %s: %w", id, err)
	}

	return repomapper.RecordToSkillUsageSettings(record), nil
}

func (r *SkillUsageSettingsRepoImpl) ListSkillUsageSettingss(ctx context.Context, query model.ListSkillUsageSettingsQuery) (model.ListSkillUsageSettingsResult, error) {
	if r.skillUsageSettingsDao == nil {
		return model.ListSkillUsageSettingsResult{}, fmt.Errorf("skill_usage_settings dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "skill_usage_settings", query.Filter)
	if err != nil {
		return model.ListSkillUsageSettingsResult{}, core.NewBadRequestError("resolve skill_usage_settings pagination: %v", err)
	}

	records, err := r.skillUsageSettingsDao.List(ctx, query.Filter, model.SkillUsageSettingsID(afterID), pageSize+1)
	if err != nil {
		return model.ListSkillUsageSettingsResult{}, fmt.Errorf("list skill_usage_settingss: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.skillUsageSettingsDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListSkillUsageSettingsResult{}, fmt.Errorf("count skill_usage_settingss: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListSkillUsageSettingsResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListSkillUsageSettingsResult{
		Items:         repomapper.RecordsToSkillUsageSettingss(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *SkillUsageSettingsRepoImpl) CreateSkillUsageSettings(ctx context.Context, entity *model.SkillUsageSettings) (*model.SkillUsageSettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("skill_usage_settings is nil")
	}

	if r.skillUsageSettingsDao == nil {
		return nil, fmt.Errorf("skill_usage_settings dao is nil")
	}

	record := repomapper.SkillUsageSettingsToRecord(entity)
	if _, err := r.skillUsageSettingsDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create skill_usage_settings: %w", err)
	}

	return repomapper.RecordToSkillUsageSettings(record), nil
}

func (r *SkillUsageSettingsRepoImpl) UpdateSkillUsageSettings(ctx context.Context, entity *model.SkillUsageSettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("skill_usage_settings is nil")
	}

	if r.skillUsageSettingsDao == nil {
		return fmt.Errorf("skill_usage_settings dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.skillUsageSettingsDao.Update(ctx, snapshot.ID, repomapper.SkillUsageSettingsFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update skill_usage_settings %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *SkillUsageSettingsRepoImpl) DeleteSkillUsageSettings(ctx context.Context, id model.SkillUsageSettingsID) error {
	if r.skillUsageSettingsDao == nil {
		return fmt.Errorf("skill_usage_settings dao is nil")
	}

	if err := r.skillUsageSettingsDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete skill_usage_settings %s: %w", id, err)
	}

	return nil
}
