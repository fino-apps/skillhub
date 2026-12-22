package repo

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/finokit/db"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const skillUsageSettingsRecordID = domain.SkillUsageSettingsID("default")

type SkillUsageStore struct {
	provider db.Provider
	tx       *gorm.DB
}

func NewSkillUsageStore(provider db.Provider) *SkillUsageStore {
	return &SkillUsageStore{provider: provider}
}

func (s *SkillUsageStore) session(ctx context.Context) *gorm.DB {
	return s.provider.NewSession(ctx, db.WithTransaction(s.tx))
}

func (s *SkillUsageStore) GetSettings(ctx context.Context) (port.UsageSettingsRecord, error) {
	var row model.SkillUsageSettings
	err := s.session(ctx).First(&row, "id = ?", skillUsageSettingsRecordID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return port.UsageSettingsRecord{}, port.ErrNotFound
	}
	if err != nil {
		return port.UsageSettingsRecord{}, err
	}

	var clients []string
	if row.ClientsJson != "" {
		_ = json.Unmarshal([]byte(row.ClientsJson), &clients)
	}

	var exclusions []port.UsageExclusion
	if row.ExclusionsJson != "" {
		_ = json.Unmarshal([]byte(row.ExclusionsJson), &exclusions)
	}

	return port.UsageSettingsRecord{
		Exclusions:    exclusions,
		Enabled:       row.Enabled,
		Clients:       clients,
		LookbackDays:  row.LookbackDays,
		LastScannedAt: row.LastScannedAt,
		LastScanError: row.LastScanError,
	}, nil
}

func (s *SkillUsageStore) SaveSettings(ctx context.Context, record port.UsageSettingsRecord) error {
	rawClients, err := json.Marshal(record.Clients)
	if err != nil {
		return err
	}

	rawExclusions, err := json.Marshal(record.Exclusions)
	if err != nil {
		return err
	}

	row := model.SkillUsageSettings{
		ExclusionsJson: string(rawExclusions),
		ID:             skillUsageSettingsRecordID,
		Enabled:        record.Enabled,
		ClientsJson:    string(rawClients),
		LookbackDays:   record.LookbackDays,
		LastScannedAt:  record.LastScannedAt,
		LastScanError:  record.LastScanError,
	}

	return s.session(ctx).Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error
}

func (s *SkillUsageStore) ListCursors(ctx context.Context) ([]port.UsageCursorRecord, error) {
	var rows []model.SkillUsageCursor
	if err := s.session(ctx).Find(&rows).Error; err != nil {
		return nil, err
	}

	out := make([]port.UsageCursorRecord, 0, len(rows))
	for _, row := range rows {
		out = append(out, port.UsageCursorRecord{
			ID:                string(row.ID),
			Client:            row.Client,
			FilePath:          row.FilePath,
			FileMtime:         row.FileMtime,
			FileSize:          row.FileSize,
			ByteOffset:        row.ByteOffset,
			SessionID:         row.SessionId,
			ActiveProjectPath: row.ActiveProjectPath,
			ActiveModel:       row.ActiveModel,
			ActiveEffort:      row.ActiveEffort,
			ActiveSource:      row.ActiveSource,
		})
	}
	return out, nil
}

func (s *SkillUsageStore) UpsertCursor(ctx context.Context, record port.UsageCursorRecord) error {
	row := model.SkillUsageCursor{
		ID:                domain.SkillUsageCursorID(record.ID),
		Client:            record.Client,
		FilePath:          record.FilePath,
		FileMtime:         record.FileMtime,
		FileSize:          record.FileSize,
		ByteOffset:        record.ByteOffset,
		SessionId:         record.SessionID,
		ActiveProjectPath: record.ActiveProjectPath,
		ActiveModel:       record.ActiveModel,
		ActiveEffort:      record.ActiveEffort,
		ActiveSource:      record.ActiveSource,
	}

	return s.session(ctx).Clauses(clause.OnConflict{UpdateAll: true}).Create(&row).Error
}

func (s *SkillUsageStore) UpsertEvents(ctx context.Context, events []port.UsageEventRecord) (int, error) {
	if len(events) == 0 {
		return 0, nil
	}

	inserted := 0
	const batchSize = 200

	err := s.session(ctx).Transaction(func(tx *gorm.DB) error {
		for start := 0; start < len(events); start += batchSize {
			end := min(start+batchSize, len(events))
			chunk := events[start:end]

			ids := make([]domain.SkillUsageEventID, 0, len(chunk))
			for _, ev := range chunk {
				ids = append(ids, domain.SkillUsageEventID(ev.ID))
			}

			var existingRows []struct {
				ID             domain.SkillUsageEventID
				WorkspaceScope string
			}
			if err := tx.Model(&model.SkillUsageEvent{}).
				Select("id, workspace_scope").
				Where("id IN ?", ids).
				Find(&existingRows).Error; err != nil {
				return err
			}

			existingScope := make(map[string]string, len(existingRows))
			for _, row := range existingRows {
				existingScope[string(row.ID)] = row.WorkspaceScope
			}

			var toInsert []model.SkillUsageEvent
			for _, ev := range chunk {
				prevScope, exists := existingScope[ev.ID]
				if !exists {
					toInsert = append(toInsert, model.SkillUsageEvent{
						ID:             domain.SkillUsageEventID(ev.ID),
						ProjectPath:    ev.ProjectPath,
						SkillId:        ev.SkillID,
						SkillName:      ev.SkillName,
						Client:         ev.Client,
						SessionId:      ev.SessionID,
						WorkspaceScope: ev.WorkspaceScope,
						WorkspacePath:  ev.WorkspacePath,
						WorkspaceLabel: ev.WorkspaceLabel,
						SkillFilePath:  ev.SkillFilePath,
						OccurredAt:     ev.OccurredAt,
						DayKey:         ev.DayKey,
						Model:          ev.Model,
						Effort:         ev.Effort,
						Source:         ev.Source,
					})
					continue
				}

				if ev.ProjectPath != "" {
					if err := tx.Model(&model.SkillUsageEvent{}).Where("id = ? AND project_path = ?", ev.ID, "").Update("project_path", ev.ProjectPath).Error; err != nil {
						return err
					}
				}
				if ev.Model != "" || ev.Effort != "" || ev.Source != "" || filepath.IsAbs(ev.SkillFilePath) {
					updates := map[string]interface{}{}
					if ev.Model != "" {
						updates["model"] = ev.Model
					}
					if ev.Effort != "" {
						updates["effort"] = ev.Effort
					}
					if ev.Source != "" {
						updates["source"] = ev.Source
					}
					if filepath.IsAbs(ev.SkillFilePath) {
						updates["skill_file_path"] = ev.SkillFilePath
					}
					if err := tx.Model(&model.SkillUsageEvent{}).Where("id = ?", ev.ID).Updates(updates).Error; err != nil {
						return err
					}
				}
				if port.UsageScopePriority(ev.WorkspaceScope) > port.UsageScopePriority(prevScope) {
					if err := tx.Model(&model.SkillUsageEvent{}).
						Where("id = ?", ev.ID).
						Updates(map[string]interface{}{
							"skill_id":        ev.SkillID,
							"skill_name":      ev.SkillName,
							"workspace_scope": ev.WorkspaceScope,
							"workspace_path":  ev.WorkspacePath,
							"workspace_label": ev.WorkspaceLabel,
							"skill_file_path": ev.SkillFilePath,
						}).Error; err != nil {
						return err
					}
				}
			}

			if len(toInsert) > 0 {
				if err := tx.Create(&toInsert).Error; err != nil {
					return err
				}
				inserted += len(toInsert)
			}
		}

		return nil
	})
	if err != nil {
		return 0, err
	}

	return inserted, nil
}

func (s *SkillUsageStore) HasLegacyEvents(ctx context.Context, clients []string) (bool, error) {
	var count int64
	err := s.session(ctx).Model(&model.SkillUsageEvent{}).
		Where("client IN ? AND id NOT LIKE ?", clients, port.UsageEventIDPrefix+"%").
		Limit(1).Count(&count).Error
	return count > 0, err
}

func (s *SkillUsageStore) SaveScan(ctx context.Context, settings port.UsageSettingsRecord, events []port.UsageEventRecord, cursors []port.UsageCursorRecord, rebuild bool) (int, error) {
	var inserted int
	err := s.session(ctx).Transaction(func(tx *gorm.DB) error {
		store := &SkillUsageStore{
			provider: s.provider,
			tx:       tx,
		}
		if rebuild {
			if err := tx.Where("client IN ?", settings.Clients).Delete(&model.SkillUsageEvent{}).Error; err != nil {
				return err
			}
			if err := tx.Where("client IN ?", settings.Clients).Delete(&model.SkillUsageCursor{}).Error; err != nil {
				return err
			}
		}

		var err error
		inserted, err = store.UpsertEvents(ctx, events)
		if err != nil {
			return err
		}
		for _, cursor := range cursors {
			if err := store.UpsertCursor(ctx, cursor); err != nil {
				return err
			}
		}
		return store.SaveSettings(ctx, settings)
	})
	if err != nil {
		return 0, err
	}
	return inserted, nil
}

func (s *SkillUsageStore) ListEvents(ctx context.Context, query port.UsageEventQuery) ([]port.UsageEventRecord, error) {
	tx := s.session(ctx).Model(&model.SkillUsageEvent{})
	if query.StartUnix > 0 {
		tx = tx.Where("occurred_at >= ?", query.StartUnix)
	}
	if query.EndUnix > 0 {
		tx = tx.Where("occurred_at < ?", query.EndUnix)
	}
	if query.WorkspacePath != "" && query.WorkspaceScope == "project" {
		tx = tx.Where("project_path = ? OR (project_path = '' AND workspace_scope = ? AND workspace_path = ?)", query.WorkspacePath, "project", query.WorkspacePath)
	} else {
		if query.WorkspacePath != "" {
			tx = tx.Where("workspace_path = ?", query.WorkspacePath)
		}
		if query.WorkspaceScope != "" {
			tx = tx.Where("workspace_scope = ?", query.WorkspaceScope)
		}
	}

	var rows []model.SkillUsageEvent
	if err := tx.Order("occurred_at DESC").Find(&rows).Error; err != nil {
		return nil, err
	}

	out := make([]port.UsageEventRecord, 0, len(rows))
	for _, row := range rows {
		out = append(out, port.UsageEventRecord{
			ID:             string(row.ID),
			ProjectPath:    row.ProjectPath,
			SkillID:        row.SkillId,
			SkillName:      row.SkillName,
			Client:         row.Client,
			SessionID:      row.SessionId,
			WorkspaceScope: row.WorkspaceScope,
			WorkspacePath:  row.WorkspacePath,
			WorkspaceLabel: row.WorkspaceLabel,
			SkillFilePath:  row.SkillFilePath,
			OccurredAt:     row.OccurredAt,
			DayKey:         row.DayKey,
			Model:          row.Model,
			Effort:         row.Effort,
			Source:         row.Source,
		})
	}
	return out, nil
}

func (s *SkillUsageStore) DeleteWorkspaceEvents(ctx context.Context, path, scope string) (int64, error) {
	tx := s.session(ctx)
	if scope == "project" {
		tx = tx.Where("project_path = ? OR (project_path = '' AND workspace_path = ? AND workspace_scope = ?)", path, path, scope)
	} else {
		tx = tx.Where("workspace_path = ? AND workspace_scope = ?", path, scope)
	}
	result := tx.Delete(&model.SkillUsageEvent{})
	return result.RowsAffected, result.Error
}

func (s *SkillUsageStore) ListWorkspaceSummary(ctx context.Context) ([]port.UsageWorkspaceSummary, error) {
	type summaryRow struct {
		WorkspacePath  string
		WorkspaceScope string
		WorkspaceLabel string
		Calls          int64
	}

	var rows []summaryRow
	err := s.session(ctx).
		Model(&model.SkillUsageEvent{}).
		Select("workspace_path, workspace_scope, MAX(workspace_label) AS workspace_label, COUNT(*) AS calls").
		Where("workspace_path <> '' AND (workspace_scope <> ? OR project_path = '')", "project").
		Group("workspace_path, workspace_scope").
		Order("calls DESC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	out := make([]port.UsageWorkspaceSummary, 0, len(rows))
	for _, row := range rows {
		out = append(out, port.UsageWorkspaceSummary{
			WorkspacePath:  row.WorkspacePath,
			WorkspaceScope: row.WorkspaceScope,
			WorkspaceLabel: row.WorkspaceLabel,
			Calls:          row.Calls,
		})
	}
	var projects []summaryRow
	err = s.session(ctx).Model(&model.SkillUsageEvent{}).
		Select("project_path AS workspace_path, COUNT(*) AS calls").
		Where("project_path <> ''").Group("project_path").Scan(&projects).Error
	if err != nil {
		return nil, err
	}
	for _, project := range projects {
		found := false
		for i := range out {
			if out[i].WorkspaceScope == "project" && out[i].WorkspacePath == project.WorkspacePath {
				out[i].Calls += project.Calls
				found = true
				break
			}
		}
		if !found {
			out = append(out, port.UsageWorkspaceSummary{
				WorkspacePath:  project.WorkspacePath,
				WorkspaceScope: "project",
				Calls:          project.Calls,
			})
		}
	}
	return out, nil
}

func (s *SkillUsageStore) StatsMeta(ctx context.Context) (int64, int64, error) {
	var totalEvents int64
	if err := s.session(ctx).Model(&model.SkillUsageEvent{}).Count(&totalEvents).Error; err != nil {
		return 0, 0, err
	}

	var trackedFiles int64
	if err := s.session(ctx).Model(&model.SkillUsageCursor{}).Count(&trackedFiles).Error; err != nil {
		return 0, 0, err
	}

	return totalEvents, trackedFiles, nil
}

func (s *SkillUsageStore) ListWorkspaceLinks(ctx context.Context) ([]port.WorkspaceLink, error) {
	var rows []model.WorkspaceLink
	if err := s.session(ctx).Find(&rows).Error; err != nil {
		return nil, err
	}

	out := make([]port.WorkspaceLink, 0, len(rows))
	for _, row := range rows {
		out = append(out, port.WorkspaceLink{
			ID:         string(row.ID),
			Directory:  row.Directory,
			SkillID:    row.SkillId,
			BaseDigest: row.BaseDigest,
		})
	}
	return out, nil
}

func (s *SkillUsageStore) ClearAll(ctx context.Context) error {
	return s.session(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("1 = 1").Delete(&model.SkillUsageEvent{}).Error; err != nil {
			return err
		}
		return tx.Where("1 = 1").Delete(&model.SkillUsageCursor{}).Error
	})
}
