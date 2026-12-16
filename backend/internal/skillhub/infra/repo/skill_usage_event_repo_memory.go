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

var _ domainrepo.ISkillUsageEventRepo = (*MemorySkillUsageEventRepo)(nil)

type MemorySkillUsageEventRepo struct {
	mu             sync.RWMutex
	items          map[model.SkillUsageEventID]model.SkillUsageEventSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemorySkillUsageEventRepo(codec *pagination.CursorCodec) domainrepo.ISkillUsageEventRepo {
	return &MemorySkillUsageEventRepo{
		items:          make(map[model.SkillUsageEventID]model.SkillUsageEventSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemorySkillUsageEventRepo) GetSkillUsageEvent(ctx context.Context, id model.SkillUsageEventID) (*model.SkillUsageEvent, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("skill_usage_event %s not found", id)
	}

	return model.RebuildSkillUsageEvent(snapshot), nil
}

func (r *MemorySkillUsageEventRepo) ListSkillUsageEvents(ctx context.Context, query model.ListSkillUsageEventQuery) (model.ListSkillUsageEventResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.SkillUsageEventID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.SkillUsageEventID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.SkillUsageEventSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "skill_usage_event", query.Filter)
	if err != nil {
		return model.ListSkillUsageEventResult{}, core.NewBadRequestError("resolve skill_usage_event pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.SkillUsageEventID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListSkillUsageEventResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListSkillUsageEventResult{}, err
		}
	}
	items := make([]*model.SkillUsageEvent, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildSkillUsageEvent(snapshot))
	}

	return model.ListSkillUsageEventResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemorySkillUsageEventRepo) CreateSkillUsageEvent(ctx context.Context, entity *model.SkillUsageEvent) (*model.SkillUsageEvent, error) {
	if entity == nil {
		return nil, fmt.Errorf("skill_usage_event is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("skill_usage_event id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("skill_usage_event %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildSkillUsageEvent(snapshot), nil
}

func (r *MemorySkillUsageEventRepo) UpdateSkillUsageEvent(ctx context.Context, entity *model.SkillUsageEvent, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("skill_usage_event is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("skill_usage_event id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("skill_usage_event %s not found", snapshot.ID)
	}

	updated := model.RebuildSkillUsageEvent(stored)
	if err := updated.ApplyUpdate(model.UpdateSkillUsageEventInput{
		UpdateMask:     updateMask,
		SkillId:        snapshot.SkillId,
		SkillName:      snapshot.SkillName,
		Client:         snapshot.Client,
		SessionId:      snapshot.SessionId,
		WorkspaceScope: snapshot.WorkspaceScope,
		WorkspacePath:  snapshot.WorkspacePath,
		WorkspaceLabel: snapshot.WorkspaceLabel,
		SkillFilePath:  snapshot.SkillFilePath,
		OccurredAt:     snapshot.OccurredAt,
		DayKey:         snapshot.DayKey,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemorySkillUsageEventRepo) DeleteSkillUsageEvent(ctx context.Context, id model.SkillUsageEventID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("skill_usage_event %s not found", id)
	}
	delete(r.items, id)

	return nil
}
