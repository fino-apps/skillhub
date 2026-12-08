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

var _ domainrepo.IMcpSyncTargetRepo = (*McpSyncTargetRepoImpl)(nil)

type McpSyncTargetRepoDeps struct {
	McpSyncTargetDao dao.IMcpSyncTargetDao
	PageTokenCodec   *pagination.CursorCodec
}

type McpSyncTargetRepoImpl struct {
	mcpSyncTargetDao dao.IMcpSyncTargetDao
	pageTokenCodec   *pagination.CursorCodec
}

func NewMcpSyncTargetRepo(deps McpSyncTargetRepoDeps) domainrepo.IMcpSyncTargetRepo {
	return &McpSyncTargetRepoImpl{
		mcpSyncTargetDao: deps.McpSyncTargetDao,
		pageTokenCodec:   deps.PageTokenCodec,
	}
}

func (r *McpSyncTargetRepoImpl) GetMcpSyncTarget(ctx context.Context, id model.McpSyncTargetID) (*model.McpSyncTarget, error) {
	if r.mcpSyncTargetDao == nil {
		return nil, fmt.Errorf("mcp_sync_target dao is nil")
	}

	record, err := r.mcpSyncTargetDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get mcp_sync_target %s: %w", id, err)
	}

	return repomapper.RecordToMcpSyncTarget(record), nil
}

func (r *McpSyncTargetRepoImpl) ListMcpSyncTargets(ctx context.Context, query model.ListMcpSyncTargetQuery) (model.ListMcpSyncTargetResult, error) {
	if r.mcpSyncTargetDao == nil {
		return model.ListMcpSyncTargetResult{}, fmt.Errorf("mcp_sync_target dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_sync_target", query.Filter)
	if err != nil {
		return model.ListMcpSyncTargetResult{}, core.NewBadRequestError("resolve mcp_sync_target pagination: %v", err)
	}

	records, err := r.mcpSyncTargetDao.List(ctx, query.Filter, model.McpSyncTargetID(afterID), pageSize+1)
	if err != nil {
		return model.ListMcpSyncTargetResult{}, fmt.Errorf("list mcp_sync_targets: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.mcpSyncTargetDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListMcpSyncTargetResult{}, fmt.Errorf("count mcp_sync_targets: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListMcpSyncTargetResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListMcpSyncTargetResult{
		Items:         repomapper.RecordsToMcpSyncTargets(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *McpSyncTargetRepoImpl) CreateMcpSyncTarget(ctx context.Context, entity *model.McpSyncTarget) (*model.McpSyncTarget, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_sync_target is nil")
	}

	if r.mcpSyncTargetDao == nil {
		return nil, fmt.Errorf("mcp_sync_target dao is nil")
	}

	record := repomapper.McpSyncTargetToRecord(entity)
	if _, err := r.mcpSyncTargetDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create mcp_sync_target: %w", err)
	}

	return repomapper.RecordToMcpSyncTarget(record), nil
}

func (r *McpSyncTargetRepoImpl) UpdateMcpSyncTarget(ctx context.Context, entity *model.McpSyncTarget, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_sync_target is nil")
	}

	if r.mcpSyncTargetDao == nil {
		return fmt.Errorf("mcp_sync_target dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.mcpSyncTargetDao.Update(ctx, snapshot.ID, repomapper.McpSyncTargetFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update mcp_sync_target %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *McpSyncTargetRepoImpl) DeleteMcpSyncTarget(ctx context.Context, id model.McpSyncTargetID) error {
	if r.mcpSyncTargetDao == nil {
		return fmt.Errorf("mcp_sync_target dao is nil")
	}

	if err := r.mcpSyncTargetDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete mcp_sync_target %s: %w", id, err)
	}

	return nil
}
