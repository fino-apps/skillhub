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

var _ domainrepo.IGitHubUpdateSettingsRepo = (*MemoryGitHubUpdateSettingsRepo)(nil)

type MemoryGitHubUpdateSettingsRepo struct {
	mu             sync.RWMutex
	items          map[model.GitHubUpdateSettingsID]model.GitHubUpdateSettingsSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryGitHubUpdateSettingsRepo(codec *pagination.CursorCodec) domainrepo.IGitHubUpdateSettingsRepo {
	return &MemoryGitHubUpdateSettingsRepo{
		items:          make(map[model.GitHubUpdateSettingsID]model.GitHubUpdateSettingsSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryGitHubUpdateSettingsRepo) GetGitHubUpdateSettings(ctx context.Context, id model.GitHubUpdateSettingsID) (*model.GitHubUpdateSettings, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("git_hub_update_settings %s not found", id)
	}

	return model.RebuildGitHubUpdateSettings(snapshot), nil
}

func (r *MemoryGitHubUpdateSettingsRepo) ListGitHubUpdateSettingss(ctx context.Context, query model.ListGitHubUpdateSettingsQuery) (model.ListGitHubUpdateSettingsResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.GitHubUpdateSettingsID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.GitHubUpdateSettingsID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.GitHubUpdateSettingsSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "git_hub_update_settings", query.Filter)
	if err != nil {
		return model.ListGitHubUpdateSettingsResult{}, core.NewBadRequestError("resolve git_hub_update_settings pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.GitHubUpdateSettingsID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListGitHubUpdateSettingsResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListGitHubUpdateSettingsResult{}, err
		}
	}
	items := make([]*model.GitHubUpdateSettings, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildGitHubUpdateSettings(snapshot))
	}

	return model.ListGitHubUpdateSettingsResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryGitHubUpdateSettingsRepo) CreateGitHubUpdateSettings(ctx context.Context, entity *model.GitHubUpdateSettings) (*model.GitHubUpdateSettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("git_hub_update_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("git_hub_update_settings id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("git_hub_update_settings %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildGitHubUpdateSettings(snapshot), nil
}

func (r *MemoryGitHubUpdateSettingsRepo) UpdateGitHubUpdateSettings(ctx context.Context, entity *model.GitHubUpdateSettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("git_hub_update_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("git_hub_update_settings id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("git_hub_update_settings %s not found", snapshot.ID)
	}

	updated := model.RebuildGitHubUpdateSettings(stored)
	if err := updated.ApplyUpdate(model.UpdateGitHubUpdateSettingsInput{
		UpdateMask:    updateMask,
		Enabled:       snapshot.Enabled,
		IntervalHours: snapshot.IntervalHours,
		AutoSave:      snapshot.AutoSave,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryGitHubUpdateSettingsRepo) DeleteGitHubUpdateSettings(ctx context.Context, id model.GitHubUpdateSettingsID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("git_hub_update_settings %s not found", id)
	}
	delete(r.items, id)

	return nil
}
