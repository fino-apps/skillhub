package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/project_recommendation.go -package=mocks . IProjectRecommendationRepo
type IProjectRecommendationRepo interface {
	GetProjectRecommendation(ctx context.Context, id model.ProjectRecommendationID) (*model.ProjectRecommendation, error)
	ListProjectRecommendations(ctx context.Context, query model.ListProjectRecommendationQuery) (model.ListProjectRecommendationResult, error)
	CreateProjectRecommendation(ctx context.Context, entity *model.ProjectRecommendation) (*model.ProjectRecommendation, error)
	UpdateProjectRecommendation(ctx context.Context, entity *model.ProjectRecommendation, updateMask []string) error
	DeleteProjectRecommendation(ctx context.Context, id model.ProjectRecommendationID) error
}
