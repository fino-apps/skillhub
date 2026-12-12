package repo

import (
	"context"
	"encoding/hex"
	"strings"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const githubUpdateSettingsID = "global"

func (r *Library) GitHubUpdateSettings(ctx context.Context) (domain.GitHubUpdateSettingsSnapshot, error) {
	var row model.GitHubUpdateSettings
	if err := r.session(ctx).First(&row, "id = ?", githubUpdateSettingsID).Error; err != nil {
		return domain.GitHubUpdateSettingsSnapshot{}, notFound(err)
	}
	return domain.GitHubUpdateSettingsSnapshot(row), nil
}

func (r *Library) PutGitHubUpdateSettings(ctx context.Context, settings domain.GitHubUpdateSettingsSnapshot) error {
	settings.ID = domain.GitHubUpdateSettingsID(githubUpdateSettingsID)
	row := model.GitHubUpdateSettings(settings)
	return r.session(ctx).Save(&row).Error
}

func (r *Library) GitHubUpdateEntry(ctx context.Context, skillID string) (domain.GitHubUpdateEntrySnapshot, error) {
	var row model.GitHubUpdateEntry
	if err := r.session(ctx).First(&row, "id = ?", skillID).Error; err != nil {
		return domain.GitHubUpdateEntrySnapshot{}, notFound(err)
	}
	return domain.GitHubUpdateEntrySnapshot(row), nil
}

func (r *Library) PutGitHubUpdateEntry(ctx context.Context, entry domain.GitHubUpdateEntrySnapshot) error {
	return r.session(ctx).Transaction(func(tx *gorm.DB) error {
		var skill model.Skill
		if err := tx.First(&skill, "id = ?", entry.ID).Error; err != nil {
			return notFound(err)
		}

		row := model.GitHubUpdateEntry(entry)
		return tx.Save(&row).Error
	})
}

func (r *Library) GitHubUpdateCandidateIDs(ctx context.Context) ([]string, error) {
	var ids []string
	err := r.session(ctx).Table("git_hub_update_entry AS e").
		Select("e.id").
		Joins("JOIN skill AS s ON s.id = e.id").
		Where("s.repository_url <> '' AND e.content_digest <> '' AND e.check_error = '' AND e.save_error = '' AND e.repository_url = s.repository_url AND e.repository_path = s.repository_path AND e.checked_ref = e.source_ref").
		Where("EXISTS (SELECT 1 FROM skill_version AS v WHERE v.id = s.default_version_id AND v.skill_id = s.id AND v.content_digest <> '')").
		Where("NOT EXISTS (SELECT 1 FROM skill_version AS v WHERE v.skill_id = s.id AND (v.content_digest = '' OR v.content_digest = e.content_digest))").
		Pluck("e.id", &ids).Error
	if err != nil {
		return nil, err
	}

	return ids, nil
}

// InitializeGitHubUpdateEntries freezes the current tracked ref for legacy
// Skills before the server accepts changes to their default versions.
func (r *Library) InitializeGitHubUpdateEntries(ctx context.Context) error {
	type source struct {
		ID        string
		SourceRef string
	}
	return r.session(ctx).Transaction(func(tx *gorm.DB) error {
		var sources []source
		if err := tx.Table("skill AS s").Select("s.id, COALESCE(v.source_ref, '') AS source_ref").
			Joins("LEFT JOIN skill_version AS v ON v.id = s.default_version_id AND v.skill_id = s.id").
			Joins("LEFT JOIN git_hub_update_entry AS e ON e.id = s.id").
			Where("s.repository_url <> '' AND e.id IS NULL").Scan(&sources).Error; err != nil {
			return err
		}

		for _, source := range sources {
			ref := strings.TrimSpace(source.SourceRef)
			if len(ref) == 40 {
				if _, err := hex.DecodeString(ref); err == nil {
					ref = strings.ToLower(ref)
				}
			}
			entry := model.GitHubUpdateEntry{
				ID:        domain.GitHubUpdateEntryID(source.ID),
				Policy:    "follow",
				SourceRef: ref,
			}
			if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&entry).Error; err != nil {
				return err
			}
		}
		return nil
	})
}
