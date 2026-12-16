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

var _ domainrepo.ISkillUsageCursorRepo = (*MemorySkillUsageCursorRepo)(nil)

type MemorySkillUsageCursorRepo struct {
	mu             sync.RWMutex
	items          map[model.SkillUsageCursorID]model.SkillUsageCursorSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemorySkillUsageCursorRepo(codec *pagination.CursorCodec) domainrepo.ISkillUsageCursorRepo {
	return &MemorySkillUsageCursorRepo{
		items:          make(map[model.SkillUsageCursorID]model.SkillUsageCursorSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemorySkillUsageCursorRepo) GetSkillUsageCursor(ctx context.Context, id model.SkillUsageCursorID) (*model.SkillUsageCursor, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("skill_usage_cursor %s not found", id)
	}

	return model.RebuildSkillUsageCursor(snapshot), nil
}

func (r *MemorySkillUsageCursorRepo) ListSkillUsageCursors(ctx context.Context, query model.ListSkillUsageCursorQuery) (model.ListSkillUsageCursorResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.SkillUsageCursorID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.SkillUsageCursorID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.SkillUsageCursorSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "skill_usage_cursor", query.Filter)
	if err != nil {
		return model.ListSkillUsageCursorResult{}, core.NewBadRequestError("resolve skill_usage_cursor pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.SkillUsageCursorID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListSkillUsageCursorResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListSkillUsageCursorResult{}, err
		}
	}
	items := make([]*model.SkillUsageCursor, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildSkillUsageCursor(snapshot))
	}

	return model.ListSkillUsageCursorResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemorySkillUsageCursorRepo) CreateSkillUsageCursor(ctx context.Context, entity *model.SkillUsageCursor) (*model.SkillUsageCursor, error) {
	if entity == nil {
		return nil, fmt.Errorf("skill_usage_cursor is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("skill_usage_cursor id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("skill_usage_cursor %s already exists", snapshot.ID)
	}
	if err := r.checkUniqueIndexes(snapshot); err != nil {
		return nil, err
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildSkillUsageCursor(snapshot), nil
}

func (r *MemorySkillUsageCursorRepo) UpdateSkillUsageCursor(ctx context.Context, entity *model.SkillUsageCursor, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("skill_usage_cursor is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("skill_usage_cursor id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("skill_usage_cursor %s not found", snapshot.ID)
	}

	updated := model.RebuildSkillUsageCursor(stored)
	if err := updated.ApplyUpdate(model.UpdateSkillUsageCursorInput{
		UpdateMask:        updateMask,
		Client:            snapshot.Client,
		FilePath:          snapshot.FilePath,
		FileMtime:         snapshot.FileMtime,
		FileSize:          snapshot.FileSize,
		ByteOffset:        snapshot.ByteOffset,
		SessionId:         snapshot.SessionId,
		ActiveProjectPath: snapshot.ActiveProjectPath,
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

func (r *MemorySkillUsageCursorRepo) DeleteSkillUsageCursor(ctx context.Context, id model.SkillUsageCursorID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("skill_usage_cursor %s not found", id)
	}
	delete(r.items, id)

	return nil
}

// checkUniqueIndexes is called with the write lock held. Soft-deleted records
// still occupy their unique keys.
func (r *MemorySkillUsageCursorRepo) checkUniqueIndexes(snapshot model.SkillUsageCursorSnapshot) error {
	for id, stored := range r.items {
		if id == snapshot.ID {
			continue
		}
		if reflect.DeepEqual(stored.FilePath, snapshot.FilePath) {
			return core.NewAlreadyExistsError("skill_usage_cursor already exists")
		}
	}
	return nil
}
