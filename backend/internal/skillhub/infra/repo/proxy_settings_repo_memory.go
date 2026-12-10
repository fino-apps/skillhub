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

var _ domainrepo.IProxySettingsRepo = (*MemoryProxySettingsRepo)(nil)

type MemoryProxySettingsRepo struct {
	mu             sync.RWMutex
	items          map[model.ProxySettingsID]model.ProxySettingsSnapshot
	pageTokenCodec *pagination.CursorCodec
}

func NewMemoryProxySettingsRepo(codec *pagination.CursorCodec) domainrepo.IProxySettingsRepo {
	return &MemoryProxySettingsRepo{
		items:          make(map[model.ProxySettingsID]model.ProxySettingsSnapshot),
		pageTokenCodec: codec,
	}
}

func (r *MemoryProxySettingsRepo) GetProxySettings(ctx context.Context, id model.ProxySettingsID) (*model.ProxySettings, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	snapshot, ok := r.items[id]
	if !ok {
		return nil, core.NewNotFoundError("proxy_settings %s not found", id)
	}

	return model.RebuildProxySettings(snapshot), nil
}

func (r *MemoryProxySettingsRepo) ListProxySettingss(ctx context.Context, query model.ListProxySettingsQuery) (model.ListProxySettingsResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	var ids map[model.ProxySettingsID]struct{}
	if len(query.Filter.IDs) > 0 {
		ids = make(map[model.ProxySettingsID]struct{}, len(query.Filter.IDs))
		for _, id := range query.Filter.IDs {
			ids[id] = struct{}{}
		}
	}

	snapshots := make([]model.ProxySettingsSnapshot, 0, len(r.items))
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

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "proxy_settings", query.Filter)
	if err != nil {
		return model.ListProxySettingsResult{}, core.NewBadRequestError("resolve proxy_settings pagination: %v", err)
	}

	start := 0
	if afterID != "" {
		start = sort.Search(len(snapshots), func(i int) bool {
			return snapshots[i].ID < model.ProxySettingsID(afterID)
		})
	}
	if start >= len(snapshots) {
		return model.ListProxySettingsResult{TotalCount: totalCount}, nil
	}

	end := start + pageSize
	if end > len(snapshots) {
		end = len(snapshots)
	}
	nextPageToken := ""
	if end < len(snapshots) {
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(snapshots[end-1].ID), binding)
		if err != nil {
			return model.ListProxySettingsResult{}, err
		}
	}
	items := make([]*model.ProxySettings, 0, end-start)
	for _, snapshot := range snapshots[start:end] {
		items = append(items, model.RebuildProxySettings(snapshot))
	}

	return model.ListProxySettingsResult{
		Items:         items,
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *MemoryProxySettingsRepo) CreateProxySettings(ctx context.Context, entity *model.ProxySettings) (*model.ProxySettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("proxy_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return nil, fmt.Errorf("proxy_settings id is empty")
	}
	if _, exists := r.items[snapshot.ID]; exists {
		return nil, core.NewAlreadyExistsError("proxy_settings %s already exists", snapshot.ID)
	}

	r.items[snapshot.ID] = snapshot

	return model.RebuildProxySettings(snapshot), nil
}

func (r *MemoryProxySettingsRepo) UpdateProxySettings(ctx context.Context, entity *model.ProxySettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("proxy_settings is nil")
	}

	r.mu.Lock()
	defer r.mu.Unlock()

	snapshot := entity.Snapshot()
	if snapshot.ID == "" {
		return fmt.Errorf("proxy_settings id is empty")
	}

	stored, ok := r.items[snapshot.ID]
	if !ok {
		return core.NewNotFoundError("proxy_settings %s not found", snapshot.ID)
	}

	updated := model.RebuildProxySettings(stored)
	if err := updated.ApplyUpdate(model.UpdateProxySettingsInput{
		UpdateMask:          updateMask,
		Mode:                snapshot.Mode,
		ProxyUrl:            snapshot.ProxyUrl,
		NoProxy:             snapshot.NoProxy,
		ApplyToSubprocesses: snapshot.ApplyToSubprocesses,
	}); err != nil {
		return err
	}
	r.items[snapshot.ID] = updated.Snapshot()

	return nil
}

func (r *MemoryProxySettingsRepo) DeleteProxySettings(ctx context.Context, id model.ProxySettingsID) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	if _, ok := r.items[id]; !ok {
		return core.NewNotFoundError("proxy_settings %s not found", id)
	}
	delete(r.items, id)

	return nil
}
