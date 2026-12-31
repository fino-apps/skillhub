package repo

import (
	"context"
	"fmt"
	"math"
	"sort"
	"sync"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/pagination"
)

var _ domainrepo.IWorkspaceRepo = (*MemoryWorkspaceRepo)(nil)

type MemoryWorkspaceRepo struct {
	mu             sync.RWMutex
	items          map[model.WorkspaceID]model.WorkspaceSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryWorkspaceRepo(codec *pagination.CursorCodec) domainrepo.IWorkspaceRepo {
	return &MemoryWorkspaceRepo{
		items:          make(map[model.WorkspaceID]model.WorkspaceSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryWorkspaceRepo) GetWorkspace(ctx context.Context, id model.WorkspaceID) (*model.Workspace, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("workspace %s not found", id)
	}

	return model.RebuildWorkspace(snapshot), nil
}

func (r *MemoryWorkspaceRepo) ListWorkspaces(ctx context.Context, query model.ListWorkspaceQuery) (model.ListWorkspaceResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.WorkspaceID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.WorkspaceID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.WorkspaceSnapshot, 0, len(r.items))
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
		total := len(snapshots)
		if total > math.MaxInt32 {
			totalCount = math.MaxInt32
		} else {
			totalCount = int32(total)
		}
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "workspace", query.Filter)
	if err != nil {
		return model.ListWorkspaceResult{}, core.NewBadRequestError("resolve workspace pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.WorkspaceID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListWorkspaceResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListWorkspaceResult{}, err
		}
	}
	items := make([]*model.Workspace, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildWorkspace(snapshot))
	}

	return model.ListWorkspaceResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryWorkspaceRepo) CreateWorkspace(ctx context.Context, entity *model.Workspace) (*model.Workspace, error) {
	if entity == nil {
		return nil, fmt.Errorf("workspace is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("workspace id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("workspace %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildWorkspace(snapshot), nil
}

func (r *MemoryWorkspaceRepo) UpdateWorkspace(ctx context.Context, entity *model.Workspace, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("workspace is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("workspace id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("workspace %s not found", snapshot.ID)
	}

	updated := model.RebuildWorkspace(stored)
	if err := updated.ApplyUpdate(model.UpdateWorkspaceInput{
		UpdateMask:           updateMask,
		Name:                 snapshot.Name,
		Scope:                snapshot.Scope,
		Path:                 snapshot.Path,
		ExtraDirectoriesJson: snapshot.ExtraDirectoriesJson,
		ProjectRoot:          snapshot.ProjectRoot,
		Icon:                 snapshot.Icon,
		IconColor:            snapshot.IconColor,
		SortOrder:            snapshot.SortOrder,
		CreateTime:           snapshot.CreateTime,
		UpdateTime:           snapshot.UpdateTime,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryWorkspaceRepo) DeleteWorkspace(ctx context.Context, id model.WorkspaceID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("workspace %s not found", id)
	}
	delete(r.items, id)

	return nil
}
