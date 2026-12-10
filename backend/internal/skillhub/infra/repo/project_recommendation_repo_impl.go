package repo

import (
	"context"
	"fmt"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	repomapper "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/mapper"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/pagination"
)

var _ domainrepo.IProjectRecommendationRepo = (*ProjectRecommendationRepoImpl)(nil)

type ProjectRecommendationRepoDeps struct {
	ProjectRecommendationDao dao.IProjectRecommendationDao
	PageTokenCodec           *pagination.CursorCodec
}

type ProjectRecommendationRepoImpl struct {
	projectRecommendationDao dao.IProjectRecommendationDao
	pageTokenCodec           *pagination.CursorCodec
}

func NewProjectRecommendationRepo(deps ProjectRecommendationRepoDeps) domainrepo.IProjectRecommendationRepo {
	return &ProjectRecommendationRepoImpl{
		projectRecommendationDao: deps.ProjectRecommendationDao,
		pageTokenCodec:           deps.PageTokenCodec,
	}
}

func (r *ProjectRecommendationRepoImpl) GetProjectRecommendation(ctx context.Context, id model.ProjectRecommendationID) (*model.ProjectRecommendation, error) {
	if r.projectRecommendationDao == nil {
		return nil, fmt.Errorf("project_recommendation dao is nil")
	}

	record, err := r.projectRecommendationDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get project_recommendation %s: %w", id, err)
	}

	return repomapper.RecordToProjectRecommendation(record), nil
}

func (r *ProjectRecommendationRepoImpl) ListProjectRecommendations(ctx context.Context, query model.ListProjectRecommendationQuery) (model.ListProjectRecommendationResult, error) {
	if r.projectRecommendationDao == nil {
		return model.ListProjectRecommendationResult{}, fmt.Errorf("project_recommendation dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "project_recommendation", query.Filter)
	if err != nil {
		return model.ListProjectRecommendationResult{}, core.NewBadRequestError("resolve project_recommendation pagination: %v", err)
	}

	records, err := r.projectRecommendationDao.List(ctx, query.Filter, model.ProjectRecommendationID(afterID), pageSize+1)
	if err != nil {
		return model.ListProjectRecommendationResult{}, fmt.Errorf("list project_recommendations: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.projectRecommendationDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListProjectRecommendationResult{}, fmt.Errorf("count project_recommendations: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListProjectRecommendationResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListProjectRecommendationResult{
		Items:         repomapper.RecordsToProjectRecommendations(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *ProjectRecommendationRepoImpl) CreateProjectRecommendation(ctx context.Context, entity *model.ProjectRecommendation) (*model.ProjectRecommendation, error) {
	if entity == nil {
		return nil, fmt.Errorf("project_recommendation is nil")
	}

	if r.projectRecommendationDao == nil {
		return nil, fmt.Errorf("project_recommendation dao is nil")
	}

	record := repomapper.ProjectRecommendationToRecord(entity)
	if _, err := r.projectRecommendationDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create project_recommendation: %w", err)
	}

	return repomapper.RecordToProjectRecommendation(record), nil
}

func (r *ProjectRecommendationRepoImpl) UpdateProjectRecommendation(ctx context.Context, entity *model.ProjectRecommendation, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("project_recommendation is nil")
	}

	if r.projectRecommendationDao == nil {
		return fmt.Errorf("project_recommendation dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.projectRecommendationDao.Update(ctx, snapshot.ID, repomapper.ProjectRecommendationFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update project_recommendation %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *ProjectRecommendationRepoImpl) DeleteProjectRecommendation(ctx context.Context, id model.ProjectRecommendationID) error {
	if r.projectRecommendationDao == nil {
		return fmt.Errorf("project_recommendation dao is nil")
	}

	if err := r.projectRecommendationDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete project_recommendation %s: %w", id, err)
	}

	return nil
}
