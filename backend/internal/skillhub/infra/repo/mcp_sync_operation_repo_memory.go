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

var _ domainrepo.IMcpSyncOperationRepo = (*MemoryMcpSyncOperationRepo)(nil)

type MemoryMcpSyncOperationRepo struct {
	mu             sync.RWMutex
	items          map[model.McpSyncOperationID]model.McpSyncOperationSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryMcpSyncOperationRepo(codec *pagination.CursorCodec) domainrepo.IMcpSyncOperationRepo {
	return &MemoryMcpSyncOperationRepo{
		items:          make(map[model.McpSyncOperationID]model.McpSyncOperationSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryMcpSyncOperationRepo) GetMcpSyncOperation(ctx context.Context, id model.McpSyncOperationID) (*model.McpSyncOperation, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("mcp_sync_operation %s not found", id)
	}

	return model.RebuildMcpSyncOperation(snapshot), nil
}

func (r *MemoryMcpSyncOperationRepo) ListMcpSyncOperations(ctx context.Context, query model.ListMcpSyncOperationQuery) (model.ListMcpSyncOperationResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.McpSyncOperationID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.McpSyncOperationID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.McpSyncOperationSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "mcp_sync_operation", query.Filter)
	if err != nil {
		return model.ListMcpSyncOperationResult{}, core.NewBadRequestError("resolve mcp_sync_operation pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.McpSyncOperationID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListMcpSyncOperationResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListMcpSyncOperationResult{}, err
		}
	}
	items := make([]*model.McpSyncOperation, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildMcpSyncOperation(snapshot))
	}

	return model.ListMcpSyncOperationResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryMcpSyncOperationRepo) CreateMcpSyncOperation(ctx context.Context, entity *model.McpSyncOperation) (*model.McpSyncOperation, error) {
	if entity == nil {
		return nil, fmt.Errorf("mcp_sync_operation is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("mcp_sync_operation id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("mcp_sync_operation %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildMcpSyncOperation(snapshot), nil
}

func (r *MemoryMcpSyncOperationRepo) UpdateMcpSyncOperation(ctx context.Context, entity *model.McpSyncOperation, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("mcp_sync_operation is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("mcp_sync_operation id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("mcp_sync_operation %s not found", snapshot.ID)
	}

	updated := model.RebuildMcpSyncOperation(stored)
	if err := updated.ApplyUpdate(model.UpdateMcpSyncOperationInput{
		UpdateMask:   updateMask,
		PathKey:      snapshot.PathKey,
		TargetPath:   snapshot.TargetPath,
		EntryName:    snapshot.EntryName,
		ServerId:     snapshot.ServerId,
		EntryDigest:  snapshot.EntryDigest,
		BeforeDigest: snapshot.BeforeDigest,
		AfterDigest:  snapshot.AfterDigest,
		BackupPath:   snapshot.BackupPath,
		BeforeExists: snapshot.BeforeExists,
		Status:       snapshot.Status,
		CreateTime:   snapshot.CreateTime,
		UpdateTime:   snapshot.UpdateTime,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryMcpSyncOperationRepo) DeleteMcpSyncOperation(ctx context.Context, id model.McpSyncOperationID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("mcp_sync_operation %s not found", id)
	}
	delete(r.items, id)

	return nil
}
