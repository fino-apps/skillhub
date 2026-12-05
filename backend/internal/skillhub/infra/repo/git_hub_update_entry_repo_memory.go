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

var _ domainrepo.IGitHubUpdateEntryRepo = (*MemoryGitHubUpdateEntryRepo)(nil)

type MemoryGitHubUpdateEntryRepo struct {
	mu             sync.RWMutex
	items          map[model.GitHubUpdateEntryID]model.GitHubUpdateEntrySnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryGitHubUpdateEntryRepo(codec *pagination.CursorCodec) domainrepo.IGitHubUpdateEntryRepo {
	return &MemoryGitHubUpdateEntryRepo{
		items:          make(map[model.GitHubUpdateEntryID]model.GitHubUpdateEntrySnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryGitHubUpdateEntryRepo) GetGitHubUpdateEntry(ctx context.Context, id model.GitHubUpdateEntryID) (*model.GitHubUpdateEntry, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("git_hub_update_entry %s not found", id)
	}

	return model.RebuildGitHubUpdateEntry(snapshot), nil
}

func (r *MemoryGitHubUpdateEntryRepo) ListGitHubUpdateEntries(ctx context.Context, query model.ListGitHubUpdateEntryQuery) (model.ListGitHubUpdateEntryResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.GitHubUpdateEntryID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.GitHubUpdateEntryID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.GitHubUpdateEntrySnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "git_hub_update_entry", query.Filter)
	if err != nil {
		return model.ListGitHubUpdateEntryResult{}, core.NewBadRequestError("resolve git_hub_update_entry pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.GitHubUpdateEntryID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListGitHubUpdateEntryResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListGitHubUpdateEntryResult{}, err
		}
	}
	items := make([]*model.GitHubUpdateEntry, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildGitHubUpdateEntry(snapshot))
	}

	return model.ListGitHubUpdateEntryResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryGitHubUpdateEntryRepo) CreateGitHubUpdateEntry(ctx context.Context, entity *model.GitHubUpdateEntry) (*model.GitHubUpdateEntry, error) {
	if entity == nil {
		return nil, fmt.Errorf("git_hub_update_entry is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("git_hub_update_entry id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("git_hub_update_entry %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildGitHubUpdateEntry(snapshot), nil
}

func (r *MemoryGitHubUpdateEntryRepo) UpdateGitHubUpdateEntry(ctx context.Context, entity *model.GitHubUpdateEntry, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("git_hub_update_entry is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("git_hub_update_entry id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("git_hub_update_entry %s not found", snapshot.ID)
	}

	updated := model.RebuildGitHubUpdateEntry(stored)
	if err := updated.ApplyUpdate(model.UpdateGitHubUpdateEntryInput{
		UpdateMask:     updateMask,
		Policy:         snapshot.Policy,
		SourceRef:      snapshot.SourceRef,
		RepositoryUrl:  snapshot.RepositoryUrl,
		RepositoryPath: snapshot.RepositoryPath,
		CheckedRef:     snapshot.CheckedRef,
		CommitSha:      snapshot.CommitSha,
		ContentDigest:  snapshot.ContentDigest,
		CheckedAt:      snapshot.CheckedAt,
		AttemptedAt:    snapshot.AttemptedAt,
		CheckError:     snapshot.CheckError,
		SaveError:      snapshot.SaveError,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryGitHubUpdateEntryRepo) DeleteGitHubUpdateEntry(ctx context.Context, id model.GitHubUpdateEntryID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("git_hub_update_entry %s not found", id)
	}
	delete(r.items, id)

	return nil
}
