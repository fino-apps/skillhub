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

var _ domainrepo.IMcpServerRepo = (*MemoryMcpServerRepo)(nil)

type MemoryMcpServerRepo struct {
	mu             sync.RWMutex
	items          map[model.McpServerID]model.McpServerSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryMcpServerRepo(codec *pagination.CursorCodec) domainrepo.IMcpServerRepo {
	return &MemoryMcpServerRepo{
		items:          make(map[model.McpServerID]model.McpServerSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryMcpServerRepo) GetMcpServer(ctx context.Context, id model.McpServerID) (*model.McpServer, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("mcp_server %s not found", id)
	}

	return model.RebuildMcpServer(snapshot), nil
}

func (r *MemoryMcpServerRepo) ListMcpServers(ctx context.Context, query model.ListMcpServerQuery) (model.ListMcpServerResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.McpServerID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.McpServerID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.McpServerSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_server", query.Filter)
	if err != nil {
		return model.ListMcpServerResult{}, core.NewBadRequestError("resolve mcp_server pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.McpServerID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListMcpServerResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListMcpServerResult{}, err
		}
	}
	items := make([]*model.McpServer, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildMcpServer(snapshot))
	}

	return model.ListMcpServerResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryMcpServerRepo) CreateMcpServer(ctx context.Context, entity *model.McpServer) (*model.McpServer, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_server is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("mcp_server id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("mcp_server %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildMcpServer(snapshot), nil
}

func (r *MemoryMcpServerRepo) UpdateMcpServer(ctx context.Context, entity *model.McpServer, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_server is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("mcp_server id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("mcp_server %s not found", snapshot.ID)
	}

	updated := model.RebuildMcpServer(stored)
	if err := updated.ApplyUpdate(model.UpdateMcpServerInput{
		UpdateMask:  updateMask,
		Name:        snapshot.Name,
		Transport:   snapshot.Transport,
		Command:     snapshot.Command,
		ArgsJson:    snapshot.ArgsJson,
		Url:         snapshot.Url,
		EnvJson:     snapshot.EnvJson,
		HeadersJson: snapshot.HeadersJson,
		Description: snapshot.Description,
		CreateTime:  snapshot.CreateTime,
		UpdateTime:  snapshot.UpdateTime,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryMcpServerRepo) DeleteMcpServer(ctx context.Context, id model.McpServerID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("mcp_server %s not found", id)
	}
	delete(r.items, id)

	return nil
}
