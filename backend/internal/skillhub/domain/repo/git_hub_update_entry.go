package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/git_hub_update_entry.go -package=mocks . IGitHubUpdateEntryRepo
type IGitHubUpdateEntryRepo interface {
	GetGitHubUpdateEntry(ctx context.Context, id model.GitHubUpdateEntryID) (*model.GitHubUpdateEntry, error)
	ListGitHubUpdateEntries(ctx context.Context, query model.ListGitHubUpdateEntryQuery) (model.ListGitHubUpdateEntryResult, error)
	CreateGitHubUpdateEntry(ctx context.Context, entity *model.GitHubUpdateEntry) (*model.GitHubUpdateEntry, error)
	UpdateGitHubUpdateEntry(ctx context.Context, entity *model.GitHubUpdateEntry, updateMask []string) error
	DeleteGitHubUpdateEntry(ctx context.Context, id model.GitHubUpdateEntryID) error
}
