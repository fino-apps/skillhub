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

var _ domainrepo.IProjectRecommendationRepo = (*MemoryProjectRecommendationRepo)(nil)

type MemoryProjectRecommendationRepo struct {
	mu             sync.RWMutex
	items          map[model.ProjectRecommendationID]model.ProjectRecommendationSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryProjectRecommendationRepo(codec *pagination.CursorCodec) domainrepo.IProjectRecommendationRepo {
	return &MemoryProjectRecommendationRepo{
		items:          make(map[model.ProjectRecommendationID]model.ProjectRecommendationSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryProjectRecommendationRepo) GetProjectRecommendation(ctx context.Context, id model.ProjectRecommendationID) (*model.ProjectRecommendation, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("project_recommendation %s not found", id)
	}

	return model.RebuildProjectRecommendation(snapshot), nil
}

func (r *MemoryProjectRecommendationRepo) ListProjectRecommendations(ctx context.Context, query model.ListProjectRecommendationQuery) (model.ListProjectRecommendationResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.ProjectRecommendationID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.ProjectRecommendationID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.ProjectRecommendationSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "project_recommendation", query.Filter)
	if err != nil {
		return model.ListProjectRecommendationResult{}, core.NewBadRequestError("resolve project_recommendation pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.ProjectRecommendationID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListProjectRecommendationResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListProjectRecommendationResult{}, err
		}
	}
	items := make([]*model.ProjectRecommendation, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildProjectRecommendation(snapshot))
	}

	return model.ListProjectRecommendationResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryProjectRecommendationRepo) CreateProjectRecommendation(ctx context.Context, entity *model.ProjectRecommendation) (*model.ProjectRecommendation, error) {
	if entity == nil {
		return nil, fmt.Errorf("project_recommendation is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("project_recommendation id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("project_recommendation %s already exists", snapshot.ID)
	}
	if err := r.checkUniqueIndexes(snapshot); err != nil {
		return nil, err
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildProjectRecommendation(snapshot), nil
}

func (r *MemoryProjectRecommendationRepo) UpdateProjectRecommendation(ctx context.Context, entity *model.ProjectRecommendation, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("project_recommendation is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("project_recommendation id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("project_recommendation %s not found", snapshot.ID)
	}

	updated := model.RebuildProjectRecommendation(stored)
	if err := updated.ApplyUpdate(model.UpdateProjectRecommendationInput{
		UpdateMask:          updateMask,
		ProjectPath:         snapshot.ProjectPath,
		ProjectName:         snapshot.ProjectName,
		SourceClient:        snapshot.SourceClient,
		ProjectTagsJson:     snapshot.ProjectTagsJson,
		Summary:             snapshot.Summary,
		LocalItemsJson:      snapshot.LocalItemsJson,
		DiscoveryItemsJson:  snapshot.DiscoveryItemsJson,
		CustomProposalsJson: snapshot.CustomProposalsJson,
		CreateTime:          snapshot.CreateTime,
		UpdateTime:          snapshot.UpdateTime,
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

func (r *MemoryProjectRecommendationRepo) DeleteProjectRecommendation(ctx context.Context, id model.ProjectRecommendationID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("project_recommendation %s not found", id)
	}
	delete(r.items, id)

	return nil
}

// checkUniqueIndexes is called with the write lock held. Soft-deleted records
// still occupy their unique keys.
func (r *MemoryProjectRecommendationRepo) checkUniqueIndexes(snapshot model.ProjectRecommendationSnapshot) error {
	for id, stored := range r.items {
		if id == snapshot.ID {
			continue
		}
		if reflect.DeepEqual(stored.ProjectPath, snapshot.ProjectPath) {
			return core.NewAlreadyExistsError("project_recommendation already exists")
		}
	}
	return nil
}
