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

var _ domainrepo.IGitHubUpdateSettingsRepo = (*GitHubUpdateSettingsRepoImpl)(nil)

type GitHubUpdateSettingsRepoDeps struct {
	GitHubUpdateSettingsDao dao.IGitHubUpdateSettingsDao
	PageTokenCodec          *pagination.CursorCodec
}

type GitHubUpdateSettingsRepoImpl struct {
	gitHubUpdateSettingsDao dao.IGitHubUpdateSettingsDao
	pageTokenCodec          *pagination.CursorCodec
}

func NewGitHubUpdateSettingsRepo(deps GitHubUpdateSettingsRepoDeps) domainrepo.IGitHubUpdateSettingsRepo {
	return &GitHubUpdateSettingsRepoImpl{
		gitHubUpdateSettingsDao: deps.GitHubUpdateSettingsDao,
		pageTokenCodec:          deps.PageTokenCodec,
	}
}

func (r *GitHubUpdateSettingsRepoImpl) GetGitHubUpdateSettings(ctx context.Context, id model.GitHubUpdateSettingsID) (*model.GitHubUpdateSettings, error) {
	if r.gitHubUpdateSettingsDao == nil {
		return nil, fmt.Errorf("git_hub_update_settings dao is nil")
	}

	record, err := r.gitHubUpdateSettingsDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get git_hub_update_settings %s: %w", id, err)
	}

	return repomapper.RecordToGitHubUpdateSettings(record), nil
}

func (r *GitHubUpdateSettingsRepoImpl) ListGitHubUpdateSettingss(ctx context.Context, query model.ListGitHubUpdateSettingsQuery) (model.ListGitHubUpdateSettingsResult, error) {
	if r.gitHubUpdateSettingsDao == nil {
		return model.ListGitHubUpdateSettingsResult{}, fmt.Errorf("git_hub_update_settings dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "git_hub_update_settings", query.Filter)
	if err != nil {
		return model.ListGitHubUpdateSettingsResult{}, core.NewBadRequestError("resolve git_hub_update_settings pagination: %v", err)
	}

	records, err := r.gitHubUpdateSettingsDao.List(ctx, query.Filter, model.GitHubUpdateSettingsID(afterID), pageSize+1)
	if err != nil {
		return model.ListGitHubUpdateSettingsResult{}, fmt.Errorf("list git_hub_update_settingss: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.gitHubUpdateSettingsDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListGitHubUpdateSettingsResult{}, fmt.Errorf("count git_hub_update_settingss: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListGitHubUpdateSettingsResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListGitHubUpdateSettingsResult{
		Items:         repomapper.RecordsToGitHubUpdateSettingss(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *GitHubUpdateSettingsRepoImpl) CreateGitHubUpdateSettings(ctx context.Context, entity *model.GitHubUpdateSettings) (*model.GitHubUpdateSettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("git_hub_update_settings is nil")
	}

	if r.gitHubUpdateSettingsDao == nil {
		return nil, fmt.Errorf("git_hub_update_settings dao is nil")
	}

	record := repomapper.GitHubUpdateSettingsToRecord(entity)
	if _, err := r.gitHubUpdateSettingsDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create git_hub_update_settings: %w", err)
	}

	return repomapper.RecordToGitHubUpdateSettings(record), nil
}

func (r *GitHubUpdateSettingsRepoImpl) UpdateGitHubUpdateSettings(ctx context.Context, entity *model.GitHubUpdateSettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("git_hub_update_settings is nil")
	}

	if r.gitHubUpdateSettingsDao == nil {
		return fmt.Errorf("git_hub_update_settings dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.gitHubUpdateSettingsDao.Update(ctx, snapshot.ID, repomapper.GitHubUpdateSettingsFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update git_hub_update_settings %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *GitHubUpdateSettingsRepoImpl) DeleteGitHubUpdateSettings(ctx context.Context, id model.GitHubUpdateSettingsID) error {
	if r.gitHubUpdateSettingsDao == nil {
		return fmt.Errorf("git_hub_update_settings dao is nil")
	}

	if err := r.gitHubUpdateSettingsDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete git_hub_update_settings %s: %w", id, err)
	}

	return nil
}
