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

var _ domainrepo.IGitHubUpdateEntryRepo = (*GitHubUpdateEntryRepoImpl)(nil)

type GitHubUpdateEntryRepoDeps struct {
	GitHubUpdateEntryDao dao.IGitHubUpdateEntryDao
	PageTokenCodec       *pagination.CursorCodec
}

type GitHubUpdateEntryRepoImpl struct {
	gitHubUpdateEntryDao dao.IGitHubUpdateEntryDao
	pageTokenCodec       *pagination.CursorCodec
}

func NewGitHubUpdateEntryRepo(deps GitHubUpdateEntryRepoDeps) domainrepo.IGitHubUpdateEntryRepo {
	return &GitHubUpdateEntryRepoImpl{
		gitHubUpdateEntryDao: deps.GitHubUpdateEntryDao,
		pageTokenCodec:       deps.PageTokenCodec,
	}
}

func (r *GitHubUpdateEntryRepoImpl) GetGitHubUpdateEntry(ctx context.Context, id model.GitHubUpdateEntryID) (*model.GitHubUpdateEntry, error) {
	if r.gitHubUpdateEntryDao == nil {
		return nil, fmt.Errorf("git_hub_update_entry dao is nil")
	}

	record, err := r.gitHubUpdateEntryDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get git_hub_update_entry %s: %w", id, err)
	}

	return repomapper.RecordToGitHubUpdateEntry(record), nil
}

func (r *GitHubUpdateEntryRepoImpl) ListGitHubUpdateEntries(ctx context.Context, query model.ListGitHubUpdateEntryQuery) (model.ListGitHubUpdateEntryResult, error) {
	if r.gitHubUpdateEntryDao == nil {
		return model.ListGitHubUpdateEntryResult{}, fmt.Errorf("git_hub_update_entry dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "git_hub_update_entry", query.Filter)
	if err != nil {
		return model.ListGitHubUpdateEntryResult{}, core.NewBadRequestError("resolve git_hub_update_entry pagination: %v", err)
	}

	records, err := r.gitHubUpdateEntryDao.List(ctx, query.Filter, model.GitHubUpdateEntryID(afterID), pageSize+1)
	if err != nil {
		return model.ListGitHubUpdateEntryResult{}, fmt.Errorf("list git_hub_update_entries: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.gitHubUpdateEntryDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListGitHubUpdateEntryResult{}, fmt.Errorf("count git_hub_update_entries: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListGitHubUpdateEntryResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListGitHubUpdateEntryResult{
		Items:         repomapper.RecordsToGitHubUpdateEntries(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *GitHubUpdateEntryRepoImpl) CreateGitHubUpdateEntry(ctx context.Context, entity *model.GitHubUpdateEntry) (*model.GitHubUpdateEntry, error) {
	if entity == nil {
		return nil, fmt.Errorf("git_hub_update_entry is nil")
	}

	if r.gitHubUpdateEntryDao == nil {
		return nil, fmt.Errorf("git_hub_update_entry dao is nil")
	}

	record := repomapper.GitHubUpdateEntryToRecord(entity)
	if _, err := r.gitHubUpdateEntryDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create git_hub_update_entry: %w", err)
	}

	return repomapper.RecordToGitHubUpdateEntry(record), nil
}

func (r *GitHubUpdateEntryRepoImpl) UpdateGitHubUpdateEntry(ctx context.Context, entity *model.GitHubUpdateEntry, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("git_hub_update_entry is nil")
	}

	if r.gitHubUpdateEntryDao == nil {
		return fmt.Errorf("git_hub_update_entry dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.gitHubUpdateEntryDao.Update(ctx, snapshot.ID, repomapper.GitHubUpdateEntryFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update git_hub_update_entry %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *GitHubUpdateEntryRepoImpl) DeleteGitHubUpdateEntry(ctx context.Context, id model.GitHubUpdateEntryID) error {
	if r.gitHubUpdateEntryDao == nil {
		return fmt.Errorf("git_hub_update_entry dao is nil")
	}

	if err := r.gitHubUpdateEntryDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete git_hub_update_entry %s: %w", id, err)
	}

	return nil
}
