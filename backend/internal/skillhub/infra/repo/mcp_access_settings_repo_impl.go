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

var _ domainrepo.IMcpAccessSettingsRepo = (*McpAccessSettingsRepoImpl)(nil)

type McpAccessSettingsRepoDeps struct {
	McpAccessSettingsDao dao.IMcpAccessSettingsDao
	PageTokenCodec       *pagination.CursorCodec
}

type McpAccessSettingsRepoImpl struct {
	mcpAccessSettingsDao dao.IMcpAccessSettingsDao
	pageTokenCodec       *pagination.CursorCodec
}

func NewMcpAccessSettingsRepo(deps McpAccessSettingsRepoDeps) domainrepo.IMcpAccessSettingsRepo {
	return &McpAccessSettingsRepoImpl{
		mcpAccessSettingsDao: deps.McpAccessSettingsDao,
		pageTokenCodec:       deps.PageTokenCodec,
	}
}

func (r *McpAccessSettingsRepoImpl) GetMcpAccessSettings(ctx context.Context, id model.McpAccessSettingsID) (*model.McpAccessSettings, error) {
	if r.mcpAccessSettingsDao == nil {
		return nil, fmt.Errorf("mcp_access_settings dao is nil")
	}

	record, err := r.mcpAccessSettingsDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get mcp_access_settings %s: %w", id, err)
	}

	return repomapper.RecordToMcpAccessSettings(record), nil
}

func (r *McpAccessSettingsRepoImpl) ListMcpAccessSettingss(ctx context.Context, query model.ListMcpAccessSettingsQuery) (model.ListMcpAccessSettingsResult, error) {
	if r.mcpAccessSettingsDao == nil {
		return model.ListMcpAccessSettingsResult{}, fmt.Errorf("mcp_access_settings dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_access_settings", query.Filter)
	if err != nil {
		return model.ListMcpAccessSettingsResult{}, core.NewBadRequestError("resolve mcp_access_settings pagination: %v", err)
	}

	records, err := r.mcpAccessSettingsDao.List(ctx, query.Filter, model.McpAccessSettingsID(afterID), pageSize+1)
	if err != nil {
		return model.ListMcpAccessSettingsResult{}, fmt.Errorf("list mcp_access_settingss: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.mcpAccessSettingsDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListMcpAccessSettingsResult{}, fmt.Errorf("count mcp_access_settingss: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListMcpAccessSettingsResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListMcpAccessSettingsResult{
		Items:         repomapper.RecordsToMcpAccessSettingss(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *McpAccessSettingsRepoImpl) CreateMcpAccessSettings(ctx context.Context, entity *model.McpAccessSettings) (*model.McpAccessSettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_access_settings is nil")
	}

	if r.mcpAccessSettingsDao == nil {
		return nil, fmt.Errorf("mcp_access_settings dao is nil")
	}

	record := repomapper.McpAccessSettingsToRecord(entity)
	if _, err := r.mcpAccessSettingsDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create mcp_access_settings: %w", err)
	}

	return repomapper.RecordToMcpAccessSettings(record), nil
}

func (r *McpAccessSettingsRepoImpl) UpdateMcpAccessSettings(ctx context.Context, entity *model.McpAccessSettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_access_settings is nil")
	}

	if r.mcpAccessSettingsDao == nil {
		return fmt.Errorf("mcp_access_settings dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.mcpAccessSettingsDao.Update(ctx, snapshot.ID, repomapper.McpAccessSettingsFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update mcp_access_settings %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *McpAccessSettingsRepoImpl) DeleteMcpAccessSettings(ctx context.Context, id model.McpAccessSettingsID) error {
	if r.mcpAccessSettingsDao == nil {
		return fmt.Errorf("mcp_access_settings dao is nil")
	}

	if err := r.mcpAccessSettingsDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete mcp_access_settings %s: %w", id, err)
	}

	return nil
}
