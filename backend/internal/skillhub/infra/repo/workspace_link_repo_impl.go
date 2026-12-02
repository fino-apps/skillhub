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

var _ domainrepo.IWorkspaceLinkRepo = (*WorkspaceLinkRepoImpl)(nil)

type WorkspaceLinkRepoDeps struct {
	WorkspaceLinkDao dao.IWorkspaceLinkDao
	PageTokenCodec   *pagination.CursorCodec
}

type WorkspaceLinkRepoImpl struct {
	workspaceLinkDao dao.IWorkspaceLinkDao
	pageTokenCodec   *pagination.CursorCodec
}

func NewWorkspaceLinkRepo(deps WorkspaceLinkRepoDeps) domainrepo.IWorkspaceLinkRepo {
	return &WorkspaceLinkRepoImpl{
		workspaceLinkDao: deps.WorkspaceLinkDao,
		pageTokenCodec:   deps.PageTokenCodec,
	}
}

func (r *WorkspaceLinkRepoImpl) GetWorkspaceLink(ctx context.Context, id model.WorkspaceLinkID) (*model.WorkspaceLink, error) {
	if r.workspaceLinkDao == nil {
		return nil, fmt.Errorf("workspace_link dao is nil")
	}

	record, err := r.workspaceLinkDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get workspace_link %s: %w", id, err)
	}

	return repomapper.RecordToWorkspaceLink(record), nil
}

func (r *WorkspaceLinkRepoImpl) ListWorkspaceLinks(ctx context.Context, query model.ListWorkspaceLinkQuery) (model.ListWorkspaceLinkResult, error) {
	if r.workspaceLinkDao == nil {
		return model.ListWorkspaceLinkResult{}, fmt.Errorf("workspace_link dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "workspace_link", query.Filter)
	if err != nil {
		return model.ListWorkspaceLinkResult{}, core.NewBadRequestError("resolve workspace_link pagination: %v", err)
	}

	records, err := r.workspaceLinkDao.List(ctx, query.Filter, model.WorkspaceLinkID(afterID), pageSize+1)
	if err != nil {
		return model.ListWorkspaceLinkResult{}, fmt.Errorf("list workspace_links: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.workspaceLinkDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListWorkspaceLinkResult{}, fmt.Errorf("count workspace_links: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListWorkspaceLinkResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListWorkspaceLinkResult{
		Items:         repomapper.RecordsToWorkspaceLinks(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *WorkspaceLinkRepoImpl) CreateWorkspaceLink(ctx context.Context, entity *model.WorkspaceLink) (*model.WorkspaceLink, error) {
	if entity == nil {
		return nil, fmt.Errorf("workspace_link is nil")
	}

	if r.workspaceLinkDao == nil {
		return nil, fmt.Errorf("workspace_link dao is nil")
	}

	record := repomapper.WorkspaceLinkToRecord(entity)
	if _, err := r.workspaceLinkDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create workspace_link: %w", err)
	}

	return repomapper.RecordToWorkspaceLink(record), nil
}

func (r *WorkspaceLinkRepoImpl) UpdateWorkspaceLink(ctx context.Context, entity *model.WorkspaceLink, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("workspace_link is nil")
	}

	if r.workspaceLinkDao == nil {
		return fmt.Errorf("workspace_link dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.workspaceLinkDao.Update(ctx, snapshot.ID, repomapper.WorkspaceLinkFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update workspace_link %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *WorkspaceLinkRepoImpl) DeleteWorkspaceLink(ctx context.Context, id model.WorkspaceLinkID) error {
	if r.workspaceLinkDao == nil {
		return fmt.Errorf("workspace_link dao is nil")
	}

	if err := r.workspaceLinkDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete workspace_link %s: %w", id, err)
	}

	return nil
}
