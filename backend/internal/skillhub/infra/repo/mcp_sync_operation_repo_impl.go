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

var _ domainrepo.IMcpSyncOperationRepo = (*McpSyncOperationRepoImpl)(nil)

type McpSyncOperationRepoDeps struct {
	McpSyncOperationDao dao.IMcpSyncOperationDao
	PageTokenCodec      *pagination.CursorCodec
}

type McpSyncOperationRepoImpl struct {
	mcpSyncOperationDao dao.IMcpSyncOperationDao
	pageTokenCodec      *pagination.CursorCodec
}

func NewMcpSyncOperationRepo(deps McpSyncOperationRepoDeps) domainrepo.IMcpSyncOperationRepo {
	return &McpSyncOperationRepoImpl{
		mcpSyncOperationDao: deps.McpSyncOperationDao,
		pageTokenCodec:      deps.PageTokenCodec,
	}
}

func (r *McpSyncOperationRepoImpl) GetMcpSyncOperation(ctx context.Context, id model.McpSyncOperationID) (*model.McpSyncOperation, error) {
	if r.mcpSyncOperationDao == nil {
		return nil, fmt.Errorf("mcp_sync_operation dao is nil")
	}

	record, err := r.mcpSyncOperationDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get mcp_sync_operation %s: %w", id, err)
	}

	return repomapper.RecordToMcpSyncOperation(record), nil
}

func (r *McpSyncOperationRepoImpl) ListMcpSyncOperations(ctx context.Context, query model.ListMcpSyncOperationQuery) (model.ListMcpSyncOperationResult, error) {
	if r.mcpSyncOperationDao == nil {
		return model.ListMcpSyncOperationResult{}, fmt.Errorf("mcp_sync_operation dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_sync_operation", query.Filter)
	if err != nil {
		return model.ListMcpSyncOperationResult{}, core.NewBadRequestError("resolve mcp_sync_operation pagination: %v", err)
	}

	records, err := r.mcpSyncOperationDao.List(ctx, query.Filter, model.McpSyncOperationID(afterID), pageSize+1)
	if err != nil {
		return model.ListMcpSyncOperationResult{}, fmt.Errorf("list mcp_sync_operations: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.mcpSyncOperationDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListMcpSyncOperationResult{}, fmt.Errorf("count mcp_sync_operations: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListMcpSyncOperationResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListMcpSyncOperationResult{
		Items:         repomapper.RecordsToMcpSyncOperations(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *McpSyncOperationRepoImpl) CreateMcpSyncOperation(ctx context.Context, entity *model.McpSyncOperation) (*model.McpSyncOperation, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_sync_operation is nil")
	}

	if r.mcpSyncOperationDao == nil {
		return nil, fmt.Errorf("mcp_sync_operation dao is nil")
	}

	record := repomapper.McpSyncOperationToRecord(entity)
	if _, err := r.mcpSyncOperationDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create mcp_sync_operation: %w", err)
	}

	return repomapper.RecordToMcpSyncOperation(record), nil
}

func (r *McpSyncOperationRepoImpl) UpdateMcpSyncOperation(ctx context.Context, entity *model.McpSyncOperation, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_sync_operation is nil")
	}

	if r.mcpSyncOperationDao == nil {
		return fmt.Errorf("mcp_sync_operation dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.mcpSyncOperationDao.Update(ctx, snapshot.ID, repomapper.McpSyncOperationFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update mcp_sync_operation %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *McpSyncOperationRepoImpl) DeleteMcpSyncOperation(ctx context.Context, id model.McpSyncOperationID) error {
	if r.mcpSyncOperationDao == nil {
		return fmt.Errorf("mcp_sync_operation dao is nil")
	}

	if err := r.mcpSyncOperationDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete mcp_sync_operation %s: %w", id, err)
	}

	return nil
}
