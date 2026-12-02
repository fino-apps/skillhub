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

var _ domainrepo.IWorkspaceLinkRepo = (*MemoryWorkspaceLinkRepo)(nil)

type MemoryWorkspaceLinkRepo struct {
	mu             sync.RWMutex
	items          map[model.WorkspaceLinkID]model.WorkspaceLinkSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryWorkspaceLinkRepo(codec *pagination.CursorCodec) domainrepo.IWorkspaceLinkRepo {
	return &MemoryWorkspaceLinkRepo{
		items:          make(map[model.WorkspaceLinkID]model.WorkspaceLinkSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryWorkspaceLinkRepo) GetWorkspaceLink(ctx context.Context, id model.WorkspaceLinkID) (*model.WorkspaceLink, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("workspace_link %s not found", id)
	}

	return model.RebuildWorkspaceLink(snapshot), nil
}

func (r *MemoryWorkspaceLinkRepo) ListWorkspaceLinks(ctx context.Context, query model.ListWorkspaceLinkQuery) (model.ListWorkspaceLinkResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.WorkspaceLinkID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.WorkspaceLinkID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.WorkspaceLinkSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "workspace_link", query.Filter)
	if err != nil {
		return model.ListWorkspaceLinkResult{}, core.NewBadRequestError("resolve workspace_link pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.WorkspaceLinkID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListWorkspaceLinkResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListWorkspaceLinkResult{}, err
		}
	}
	items := make([]*model.WorkspaceLink, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildWorkspaceLink(snapshot))
	}

	return model.ListWorkspaceLinkResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryWorkspaceLinkRepo) CreateWorkspaceLink(ctx context.Context, entity *model.WorkspaceLink) (*model.WorkspaceLink, error) {
	if entity == nil {
		return nil, fmt.Errorf("workspace_link is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("workspace_link id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("workspace_link %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildWorkspaceLink(snapshot), nil
}

func (r *MemoryWorkspaceLinkRepo) UpdateWorkspaceLink(ctx context.Context, entity *model.WorkspaceLink, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("workspace_link is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("workspace_link id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("workspace_link %s not found", snapshot.ID)
	}

	updated := model.RebuildWorkspaceLink(stored)
	if err := updated.ApplyUpdate(model.UpdateWorkspaceLinkInput{
		UpdateMask: updateMask,
		Directory:  snapshot.Directory,
		SkillId:    snapshot.SkillId,
		BaseDigest: snapshot.BaseDigest,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryWorkspaceLinkRepo) DeleteWorkspaceLink(ctx context.Context, id model.WorkspaceLinkID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("workspace_link %s not found", id)
	}
	delete(r.items, id)

	return nil
}
