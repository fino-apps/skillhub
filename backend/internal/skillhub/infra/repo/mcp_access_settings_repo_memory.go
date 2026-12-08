package repo

import (
	"context"
	"fmt"
	"sort"
	"sync"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/pagination"
)

var _ domainrepo.IMcpAccessSettingsRepo = (*MemoryMcpAccessSettingsRepo)(nil)

type MemoryMcpAccessSettingsRepo struct {
	mu             sync.RWMutex
	items          map[model.McpAccessSettingsID]model.McpAccessSettingsSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryMcpAccessSettingsRepo(codec *pagination.CursorCodec) domainrepo.IMcpAccessSettingsRepo {
	return &MemoryMcpAccessSettingsRepo{
		items:          make(map[model.McpAccessSettingsID]model.McpAccessSettingsSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryMcpAccessSettingsRepo) GetMcpAccessSettings(ctx context.Context, id model.McpAccessSettingsID) (*model.McpAccessSettings, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("mcp_access_settings %s not found", id)
	}

	return model.RebuildMcpAccessSettings(snapshot), nil
}

func (r *MemoryMcpAccessSettingsRepo) ListMcpAccessSettingss(ctx context.Context, query model.ListMcpAccessSettingsQuery) (model.ListMcpAccessSettingsResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.McpAccessSettingsID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.McpAccessSettingsID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.McpAccessSettingsSnapshot, 0, len(r.items))
	for id, snapshot := range r.items {
		if ids != nil {
			if _, ok := ids[id]; !ok {
				continue
			}
		}
		snapshots = append(snapshots, snapshot)
	}

	sort.Slice(snapshots, func(i, j int) bool {
		return snapshots[i].ID > snapshots[j].ID
	})

	var totalCount int32
	if !query.SkipTotalCount {
		totalCount = safecount.Int32(int64(len(snapshots)))
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_access_settings", query.Filter)
	if err != nil {
		return model.ListMcpAccessSettingsResult{}, core.NewBadRequestError("resolve mcp_access_settings pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.McpAccessSettingsID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListMcpAccessSettingsResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListMcpAccessSettingsResult{}, err
		}
	}
	items := make([]*model.McpAccessSettings, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildMcpAccessSettings(snapshot))
	}

	return model.ListMcpAccessSettingsResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryMcpAccessSettingsRepo) CreateMcpAccessSettings(ctx context.Context, entity *model.McpAccessSettings) (*model.McpAccessSettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_access_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("mcp_access_settings id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("mcp_access_settings %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildMcpAccessSettings(snapshot), nil
}

func (r *MemoryMcpAccessSettingsRepo) UpdateMcpAccessSettings(ctx context.Context, entity *model.McpAccessSettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_access_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("mcp_access_settings id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("mcp_access_settings %s not found", snapshot.ID)
	}

	updated := model.RebuildMcpAccessSettings(stored)
	if err := updated.ApplyUpdate(model.UpdateMcpAccessSettingsInput{
		UpdateMask:           updateMask,
		SchemaVersion:        snapshot.SchemaVersion,
		MetadataWriteEnabled: snapshot.MetadataWriteEnabled,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryMcpAccessSettingsRepo) DeleteMcpAccessSettings(ctx context.Context, id model.McpAccessSettingsID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("mcp_access_settings %s not found", id)
	}
	delete(r.items, id)

	return nil
}
