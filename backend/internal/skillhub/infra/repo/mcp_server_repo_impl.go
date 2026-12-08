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

var _ domainrepo.IMcpServerRepo = (*McpServerRepoImpl)(nil)

type McpServerRepoDeps struct {
	McpServerDao   dao.IMcpServerDao
	PageTokenCodec *pagination.CursorCodec
}

type McpServerRepoImpl struct {
	mcpServerDao   dao.IMcpServerDao
	pageTokenCodec *pagination.CursorCodec
}

func NewMcpServerRepo(deps McpServerRepoDeps) domainrepo.IMcpServerRepo {
	return &McpServerRepoImpl{
		mcpServerDao:   deps.McpServerDao,
		pageTokenCodec: deps.PageTokenCodec,
	}
}

func (r *McpServerRepoImpl) GetMcpServer(ctx context.Context, id model.McpServerID) (*model.McpServer, error) {
	if r.mcpServerDao == nil {
		return nil, fmt.Errorf("mcp_server dao is nil")
	}

	record, err := r.mcpServerDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get mcp_server %s: %w", id, err)
	}

	return repomapper.RecordToMcpServer(record), nil
}

func (r *McpServerRepoImpl) ListMcpServers(ctx context.Context, query model.ListMcpServerQuery) (model.ListMcpServerResult, error) {
	if r.mcpServerDao == nil {
		return model.ListMcpServerResult{}, fmt.Errorf("mcp_server dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_server", query.Filter)
	if err != nil {
		return model.ListMcpServerResult{}, core.NewBadRequestError("resolve mcp_server pagination: %v", err)
	}

	records, err := r.mcpServerDao.List(ctx, query.Filter, model.McpServerID(afterID), pageSize+1)
	if err != nil {
		return model.ListMcpServerResult{}, fmt.Errorf("list mcp_servers: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.mcpServerDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListMcpServerResult{}, fmt.Errorf("count mcp_servers: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListMcpServerResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListMcpServerResult{
		Items:         repomapper.RecordsToMcpServers(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *McpServerRepoImpl) CreateMcpServer(ctx context.Context, entity *model.McpServer) (*model.McpServer, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_server is nil")
	}

	if r.mcpServerDao == nil {
		return nil, fmt.Errorf("mcp_server dao is nil")
	}

	record := repomapper.McpServerToRecord(entity)
	if _, err := r.mcpServerDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create mcp_server: %w", err)
	}

	return repomapper.RecordToMcpServer(record), nil
}

func (r *McpServerRepoImpl) UpdateMcpServer(ctx context.Context, entity *model.McpServer, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_server is nil")
	}

	if r.mcpServerDao == nil {
		return fmt.Errorf("mcp_server dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.mcpServerDao.Update(ctx, snapshot.ID, repomapper.McpServerFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update mcp_server %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *McpServerRepoImpl) DeleteMcpServer(ctx context.Context, id model.McpServerID) error {
	if r.mcpServerDao == nil {
		return fmt.Errorf("mcp_server dao is nil")
	}

	if err := r.mcpServerDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete mcp_server %s: %w", id, err)
	}

	return nil
}
