package repo

import (
	"context"
	"fmt"
	"math"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	repomapper "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/mapper"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/pagination"
)

var _ domainrepo.IWorkspaceRepo = (*WorkspaceRepoImpl)(nil)

type WorkspaceRepoDeps struct {
	WorkspaceDao   dao.IWorkspaceDao
	PageTokenCodec *pagination.CursorCodec
}

type WorkspaceRepoImpl struct {
	workspaceDao   dao.IWorkspaceDao
	pageTokenCodec *pagination.CursorCodec
}

func NewWorkspaceRepo(deps WorkspaceRepoDeps) domainrepo.IWorkspaceRepo {
	return &WorkspaceRepoImpl{
		workspaceDao:   deps.WorkspaceDao,
		pageTokenCodec: deps.PageTokenCodec,
	}
}

func (r *WorkspaceRepoImpl) GetWorkspace(ctx context.Context, id model.WorkspaceID) (*model.Workspace, error) {
	if r.workspaceDao == nil {
		return nil, fmt.Errorf("workspace dao is nil")
	}

	record, err := r.workspaceDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get workspace %s: %w", id, err)
	}

	return repomapper.RecordToWorkspace(record), nil
}

func (r *WorkspaceRepoImpl) ListWorkspaces(ctx context.Context, query model.ListWorkspaceQuery) (model.ListWorkspaceResult, error) {
	if r.workspaceDao == nil {
		return model.ListWorkspaceResult{}, fmt.Errorf("workspace dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "workspace", query.Filter)
	if err != nil {
		return model.ListWorkspaceResult{}, core.NewBadRequestError("resolve workspace pagination: %v", err)
	}

	records, err := r.workspaceDao.List(ctx, query.Filter, model.WorkspaceID(afterID), pageSize+1)
	if err != nil {
		return model.ListWorkspaceResult{}, fmt.Errorf("list workspaces: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.workspaceDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListWorkspaceResult{}, fmt.Errorf("count workspaces: %w", countErr)
		}
		if total < 0 {
			return model.ListWorkspaceResult{}, fmt.Errorf("count workspaces: negative total %d", total)
		}
		if total > math.MaxInt32 {
			totalCount = math.MaxInt32
		} else {
			totalCount = int32(total)
		}
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListWorkspaceResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListWorkspaceResult{
		Items:         repomapper.RecordsToWorkspaces(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *WorkspaceRepoImpl) CreateWorkspace(ctx context.Context, entity *model.Workspace) (*model.Workspace, error) {
	if entity == nil {
		return nil, fmt.Errorf("workspace is nil")
	}

	if r.workspaceDao == nil {
		return nil, fmt.Errorf("workspace dao is nil")
	}

	record := repomapper.WorkspaceToRecord(entity)
	if _, err := r.workspaceDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create workspace: %w", err)
	}

	return repomapper.RecordToWorkspace(record), nil
}

func (r *WorkspaceRepoImpl) UpdateWorkspace(ctx context.Context, entity *model.Workspace, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("workspace is nil")
	}

	if r.workspaceDao == nil {
		return fmt.Errorf("workspace dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.workspaceDao.Update(ctx, snapshot.ID, repomapper.WorkspaceFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update workspace %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *WorkspaceRepoImpl) DeleteWorkspace(ctx context.Context, id model.WorkspaceID) error {
	if r.workspaceDao == nil {
		return fmt.Errorf("workspace dao is nil")
	}

	if err := r.workspaceDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete workspace %s: %w", id, err)
	}

	return nil
}
