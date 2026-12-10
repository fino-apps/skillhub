package repo

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/mapper"
	pmodel "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/finokit/db"
	"gorm.io/gorm"
)

type ProjectRecommendationStore struct {
	provider db.Provider
}

func NewProjectRecommendationStore(provider db.Provider) *ProjectRecommendationStore {
	return &ProjectRecommendationStore{provider: provider}
}

func (s *ProjectRecommendationStore) List(ctx context.Context) ([]*model.ProjectRecommendation, error) {
	var rows []*pmodel.ProjectRecommendation
	err := s.provider.NewSession(ctx).
		Order("update_time DESC, id DESC").
		Find(&rows).Error
	if err != nil {
		return nil, err
	}

	return mapper.RecordsToProjectRecommendations(rows), nil
}

func (s *ProjectRecommendationStore) GetByID(ctx context.Context, id model.ProjectRecommendationID) (*model.ProjectRecommendation, error) {
	var row pmodel.ProjectRecommendation
	err := s.provider.NewSession(ctx).Where("id = ?", string(id)).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, domainrepo.ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return mapper.RecordToProjectRecommendation(&row), nil
}

func (s *ProjectRecommendationStore) GetByProjectPath(ctx context.Context, projectPath string) (*model.ProjectRecommendation, error) {
	var row pmodel.ProjectRecommendation
	err := s.provider.NewSession(ctx).Where("project_path = ?", projectPath).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, domainrepo.ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return mapper.RecordToProjectRecommendation(&row), nil
}

func (s *ProjectRecommendationStore) Upsert(ctx context.Context, entity *model.ProjectRecommendation, maxRecords int) (*model.ProjectRecommendation, error) {
	var saved *pmodel.ProjectRecommendation

	err := s.provider.NewSession(ctx).Transaction(func(tx *gorm.DB) error {
		next := mapper.ProjectRecommendationToRecord(entity)

		var existing pmodel.ProjectRecommendation
		findErr := tx.Where("project_path = ?", next.ProjectPath).First(&existing).Error
		switch {
		case findErr == nil:
			next.ID = existing.ID
			next.CreateTime = existing.CreateTime
			if err := tx.Model(&existing).Updates(map[string]any{
				"project_name":          next.ProjectName,
				"source_client":         next.SourceClient,
				"project_tags_json":     next.ProjectTagsJson,
				"summary":               next.Summary,
				"local_items_json":      next.LocalItemsJson,
				"discovery_items_json":  next.DiscoveryItemsJson,
				"custom_proposals_json": next.CustomProposalsJson,
				"existing_skills_json":  next.ExistingSkillsJson,
				"update_time":           next.UpdateTime,
			}).Error; err != nil {
				return err
			}
			saved = next
		case errors.Is(findErr, gorm.ErrRecordNotFound):
			if err := tx.Create(next).Error; err != nil {
				return err
			}
			saved = next
		default:
			return findErr
		}

		if maxRecords > 0 {
			var ids []string
			if err := tx.Model(&pmodel.ProjectRecommendation{}).
				Order("update_time DESC, id DESC").
				Offset(maxRecords).
				Pluck("id", &ids).Error; err != nil {
				return err
			}
			if len(ids) > 0 {
				if err := tx.Where("id IN ?", ids).Delete(&pmodel.ProjectRecommendation{}).Error; err != nil {
					return err
				}
			}
		}

		return nil
	})
	if err != nil {
		return nil, err
	}

	return mapper.RecordToProjectRecommendation(saved), nil
}

func (s *ProjectRecommendationStore) Update(ctx context.Context, entity *model.ProjectRecommendation) error {
	row := mapper.ProjectRecommendationToRecord(entity)
	result := s.provider.NewSession(ctx).
		Model(&pmodel.ProjectRecommendation{}).
		Where("id = ?", row.ID).
		Updates(map[string]any{
			"local_items_json":      row.LocalItemsJson,
			"discovery_items_json":  row.DiscoveryItemsJson,
			"custom_proposals_json": row.CustomProposalsJson,
			"existing_skills_json":  row.ExistingSkillsJson,
			"update_time":           row.UpdateTime,
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return domainrepo.ErrNotFound
	}
	return nil
}

func (s *ProjectRecommendationStore) Delete(ctx context.Context, id model.ProjectRecommendationID) error {
	result := s.provider.NewSession(ctx).Where("id = ?", string(id)).Delete(&pmodel.ProjectRecommendation{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return domainrepo.ErrNotFound
	}
	return nil
}
