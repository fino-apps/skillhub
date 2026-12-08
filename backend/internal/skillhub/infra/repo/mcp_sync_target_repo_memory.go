package repo

import (
	"context"
	"fmt"
	"reflect"
	"sort"
	"sync"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/pagination"
)

var _ domainrepo.IMcpSyncTargetRepo = (*MemoryMcpSyncTargetRepo)(nil)

type MemoryMcpSyncTargetRepo struct {
	mu             sync.RWMutex
	items          map[model.McpSyncTargetID]model.McpSyncTargetSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryMcpSyncTargetRepo(codec *pagination.CursorCodec) domainrepo.IMcpSyncTargetRepo {
	return &MemoryMcpSyncTargetRepo{
		items:          make(map[model.McpSyncTargetID]model.McpSyncTargetSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryMcpSyncTargetRepo) GetMcpSyncTarget(ctx context.Context, id model.McpSyncTargetID) (*model.McpSyncTarget, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("mcp_sync_target %s not found", id)
	}

	return model.RebuildMcpSyncTarget(snapshot), nil
}

func (r *MemoryMcpSyncTargetRepo) ListMcpSyncTargets(ctx context.Context, query model.ListMcpSyncTargetQuery) (model.ListMcpSyncTargetResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.McpSyncTargetID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.McpSyncTargetID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.McpSyncTargetSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_sync_target", query.Filter)
	if err != nil {
		return model.ListMcpSyncTargetResult{}, core.NewBadRequestError("resolve mcp_sync_target pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.McpSyncTargetID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListMcpSyncTargetResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListMcpSyncTargetResult{}, err
		}
	}
	items := make([]*model.McpSyncTarget, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildMcpSyncTarget(snapshot))
	}

	return model.ListMcpSyncTargetResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryMcpSyncTargetRepo) CreateMcpSyncTarget(ctx context.Context, entity *model.McpSyncTarget) (*model.McpSyncTarget, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_sync_target is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("mcp_sync_target id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("mcp_sync_target %s already exists", snapshot.ID)
	}
	if err := r.checkUniqueIndexes(snapshot); err != nil {
		return nil, err
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildMcpSyncTarget(snapshot), nil
}

func (r *MemoryMcpSyncTargetRepo) UpdateMcpSyncTarget(ctx context.Context, entity *model.McpSyncTarget, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_sync_target is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("mcp_sync_target id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("mcp_sync_target %s not found", snapshot.ID)
	}

	updated := model.RebuildMcpSyncTarget(stored)
	if err := updated.ApplyUpdate(model.UpdateMcpSyncTargetInput{
		UpdateMask:  updateMask,
		PathKey:     snapshot.PathKey,
		EntryName:   snapshot.EntryName,
		TargetPath:  snapshot.TargetPath,
		ServerId:    snapshot.ServerId,
		EntryDigest: snapshot.EntryDigest,
		CreateTime:  snapshot.CreateTime,
		UpdateTime:  snapshot.UpdateTime,
	}); err != nil {
		return err
	}
	snapshot = updated.Snapshot()
	if err := r.checkUniqueIndexes(snapshot); err != nil {
		return err
	}
	r.items[snapshot.ID] = snapshot

	return nil
}

func (r *MemoryMcpSyncTargetRepo) DeleteMcpSyncTarget(ctx context.Context, id model.McpSyncTargetID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("mcp_sync_target %s not found", id)
	}
	delete(r.items, id)

	return nil
}

// checkUniqueIndexes is called with the write lock held. Soft-deleted records
// still occupy their unique keys.
func (r *MemoryMcpSyncTargetRepo) checkUniqueIndexes(snapshot model.McpSyncTargetSnapshot) error {
	for id, stored := range r.items {
		if id == snapshot.ID {
			continue
		}
		if reflect.DeepEqual(stored.PathKey, snapshot.PathKey) &&
			reflect.DeepEqual(stored.EntryName, snapshot.EntryName) {
			return core.NewAlreadyExistsError("mcp_sync_target already exists")
		}
	}
	return nil
}
