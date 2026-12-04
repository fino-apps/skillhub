package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/git_hub_update_settings.go -package=mocks . IGitHubUpdateSettingsRepo
type IGitHubUpdateSettingsRepo interface {
	GetGitHubUpdateSettings(ctx context.Context, id model.GitHubUpdateSettingsID) (*model.GitHubUpdateSettings, error)
	ListGitHubUpdateSettingss(ctx context.Context, query model.ListGitHubUpdateSettingsQuery) (model.ListGitHubUpdateSettingsResult, error)
	CreateGitHubUpdateSettings(ctx context.Context, entity *model.GitHubUpdateSettings) (*model.GitHubUpdateSettings, error)
	UpdateGitHubUpdateSettings(ctx context.Context, entity *model.GitHubUpdateSettings, updateMask []string) error
	DeleteGitHubUpdateSettings(ctx context.Context, id model.GitHubUpdateSettingsID) error
}
