package repo

import (
	"context"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"gorm.io/gorm"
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
