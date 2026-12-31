package repo

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"gorm.io/gorm"
)

type WorkspaceStore struct {
	provider db.Provider
}

func NewWorkspaceStore(provider db.Provider) *WorkspaceStore {
	return &WorkspaceStore{
		provider: provider,
	}
}

func (s *WorkspaceStore) List(ctx context.Context) ([]port.WorkspaceItem, error) {
	var rows []model.Workspace
	if err := s.provider.NewSession(ctx).
		Order("sort_order ASC, create_time ASC, id ASC").
		Find(&rows).Error; err != nil {
		return nil, err
	}

	items := make([]port.WorkspaceItem, 0, len(rows))
	for _, row := range rows {
		items = append(items, toWorkspaceItem(row))
	}

	return items, nil
}

func (s *WorkspaceStore) Create(ctx context.Context, item port.WorkspaceItem) (port.WorkspaceItem, error) {
	var created port.WorkspaceItem
	err := s.provider.Transaction(ctx, func(tx *gorm.DB) error {
		var count int64
		if err := tx.Model(&model.Workspace{}).Where("id = ?", item.ID).Count(&count).Error; err != nil {
			return err
		}
		if count > 0 {
			return port.ErrWorkspaceConflict
		}

		if err := checkWorkspaceDirConflict(tx, item); err != nil {
			return err
		}

		now := core.Now()
		row := toWorkspaceRow(item, now, now)
		if err := tx.Create(&row).Error; err != nil {
			return err
		}

		created = toWorkspaceItem(row)
		return nil
	})
	if err != nil {
		return port.WorkspaceItem{}, err
	}

	return created, nil
}

func (s *WorkspaceStore) Update(ctx context.Context, item port.WorkspaceItem) (port.WorkspaceItem, error) {
	var updated port.WorkspaceItem
	err := s.provider.Transaction(ctx, func(tx *gorm.DB) error {
		var existing model.Workspace
		if err := tx.First(&existing, "id = ?", item.ID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return port.ErrWorkspaceNotFound
			}
			return err
		}

		if err := checkWorkspaceDirConflict(tx, item); err != nil {
			return err
		}

		existing.Name = item.Name
		existing.Scope = item.Scope
		existing.Path = item.Path
		existing.ExtraDirectoriesJson = marshalExtraDirectories(item.ExtraDirectories)
		existing.ProjectRoot = item.ProjectRoot
		existing.Icon = item.Icon
		existing.IconColor = item.IconColor
		existing.SortOrder = item.SortOrder
		existing.UpdateTime = core.Now()

		if err := tx.Save(&existing).Error; err != nil {
			return err
		}

		updated = toWorkspaceItem(existing)
		return nil
	})
	if err != nil {
		return port.WorkspaceItem{}, err
	}

	return updated, nil
}

func (s *WorkspaceStore) Delete(ctx context.Context, id string) error {
	result := s.provider.NewSession(ctx).Where("id = ?", id).Delete(&model.Workspace{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return port.ErrWorkspaceNotFound
	}

	return nil
}

func (s *WorkspaceStore) Replace(ctx context.Context, items []port.WorkspaceItem) ([]port.WorkspaceItem, error) {
	var saved []port.WorkspaceItem
	err := s.provider.Transaction(ctx, func(tx *gorm.DB) error {
		if err := tx.Session(&gorm.Session{AllowGlobalUpdate: true}).Delete(&model.Workspace{}).Error; err != nil {
			return err
		}

		now := core.Now()
		rows := make([]model.Workspace, 0, len(items))
		for index, item := range items {
			item.SortOrder = int32(index)
			rows = append(rows, toWorkspaceRow(item, now, now))
		}
		if len(rows) > 0 {
			if err := tx.Create(&rows).Error; err != nil {
				return err
			}
		}

		saved = make([]port.WorkspaceItem, 0, len(rows))
		for _, row := range rows {
			saved = append(saved, toWorkspaceItem(row))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	return saved, nil
}

func checkWorkspaceDirConflict(tx *gorm.DB, item port.WorkspaceItem) error {
	if item.ID == port.SharedWorkspaceID || item.Path == "" {
		return nil
	}

	var count int64
	if err := tx.Model(&model.Workspace{}).
		Where("scope = ? AND path = ? AND id <> ?", item.Scope, item.Path, item.ID).
		Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return port.ErrWorkspaceConflict
	}

	return nil
}

func toWorkspaceRow(item port.WorkspaceItem, createTime, updateTime *core.Timestamp) model.Workspace {
	return model.Workspace{
		ID:                   domain.WorkspaceID(item.ID),
		Name:                 item.Name,
		Scope:                item.Scope,
		Path:                 item.Path,
		ExtraDirectoriesJson: marshalExtraDirectories(item.ExtraDirectories),
		ProjectRoot:          item.ProjectRoot,
		Icon:                 item.Icon,
		IconColor:            item.IconColor,
		SortOrder:            item.SortOrder,
		CreateTime:           createTime,
		UpdateTime:           updateTime,
	}
}

func toWorkspaceItem(row model.Workspace) port.WorkspaceItem {
	return port.WorkspaceItem{
		ID:               string(row.ID),
		Name:             row.Name,
		Scope:            row.Scope,
		Path:             row.Path,
		ExtraDirectories: unmarshalExtraDirectories(row.ExtraDirectoriesJson),
		ProjectRoot:      row.ProjectRoot,
		Icon:             row.Icon,
		IconColor:        row.IconColor,
		SortOrder:        row.SortOrder,
	}
}

func marshalExtraDirectories(values []string) string {
	if len(values) == 0 {
		return "[]"
	}

	data, err := json.Marshal(values)
	if err != nil {
		return "[]"
	}

	return string(data)
}

func unmarshalExtraDirectories(raw string) []string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == "[]" {
		return nil
	}

	var values []string
	if err := json.Unmarshal([]byte(trimmed), &values); err != nil {
		return nil
	}

	return values
}
