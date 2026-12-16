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

var _ domainrepo.ISkillUsageSettingsRepo = (*MemorySkillUsageSettingsRepo)(nil)

type MemorySkillUsageSettingsRepo struct {
	mu             sync.RWMutex
	items          map[model.SkillUsageSettingsID]model.SkillUsageSettingsSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemorySkillUsageSettingsRepo(codec *pagination.CursorCodec) domainrepo.ISkillUsageSettingsRepo {
	return &MemorySkillUsageSettingsRepo{
		items:          make(map[model.SkillUsageSettingsID]model.SkillUsageSettingsSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemorySkillUsageSettingsRepo) GetSkillUsageSettings(ctx context.Context, id model.SkillUsageSettingsID) (*model.SkillUsageSettings, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("skill_usage_settings %s not found", id)
	}

	return model.RebuildSkillUsageSettings(snapshot), nil
}

func (r *MemorySkillUsageSettingsRepo) ListSkillUsageSettingss(ctx context.Context, query model.ListSkillUsageSettingsQuery) (model.ListSkillUsageSettingsResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.SkillUsageSettingsID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.SkillUsageSettingsID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.SkillUsageSettingsSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "skill_usage_settings", query.Filter)
	if err != nil {
		return model.ListSkillUsageSettingsResult{}, core.NewBadRequestError("resolve skill_usage_settings pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.SkillUsageSettingsID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListSkillUsageSettingsResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListSkillUsageSettingsResult{}, err
		}
	}
	items := make([]*model.SkillUsageSettings, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildSkillUsageSettings(snapshot))
	}

	return model.ListSkillUsageSettingsResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemorySkillUsageSettingsRepo) CreateSkillUsageSettings(ctx context.Context, entity *model.SkillUsageSettings) (*model.SkillUsageSettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("skill_usage_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("skill_usage_settings id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("skill_usage_settings %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildSkillUsageSettings(snapshot), nil
}

func (r *MemorySkillUsageSettingsRepo) UpdateSkillUsageSettings(ctx context.Context, entity *model.SkillUsageSettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("skill_usage_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("skill_usage_settings id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("skill_usage_settings %s not found", snapshot.ID)
	}

	updated := model.RebuildSkillUsageSettings(stored)
	if err := updated.ApplyUpdate(model.UpdateSkillUsageSettingsInput{
		UpdateMask:    updateMask,
		Enabled:       snapshot.Enabled,
		ClientsJson:   snapshot.ClientsJson,
		LookbackDays:  snapshot.LookbackDays,
		LastScannedAt: snapshot.LastScannedAt,
		LastScanError: snapshot.LastScanError,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemorySkillUsageSettingsRepo) DeleteSkillUsageSettings(ctx context.Context, id model.SkillUsageSettingsID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("skill_usage_settings %s not found", id)
	}
	delete(r.items, id)

	return nil
}
