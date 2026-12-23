package repo

import (
	"context"
	"errors"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (r *Library) WorkspaceLink(ctx context.Context, id string) (port.WorkspaceLink, error) {
	var row model.WorkspaceLink
	err := r.session(ctx).First(&row, "directory = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return port.WorkspaceLink{}, port.ErrNotFound
	}
	return port.WorkspaceLink{
		ID:         string(row.ID),
		Directory:  row.Directory,
		SkillID:    row.SkillId,
		BaseDigest: row.BaseDigest,
	}, err
}

func (r *Library) PutWorkspaceLink(ctx context.Context, link port.WorkspaceLink) error {
	row := model.WorkspaceLink{
		ID:         domain.WorkspaceLinkID(link.ID),
		Directory:  link.Directory,
		SkillId:    link.SkillID,
		BaseDigest: link.BaseDigest,
	}
	return r.session(ctx).Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "directory"}},
		DoUpdates: clause.AssignmentColumns([]string{"skill_id", "base_digest"}),
	}).Create(&row).Error
}

func (r *Library) DeleteWorkspaceLink(ctx context.Context, id string) error {
	return r.session(ctx).Where("directory = ?", id).Delete(&model.WorkspaceLink{}).Error
}

func (tx libraryTx) WorkspaceLinks() ([]port.WorkspaceLink, error) {
	var rows []model.WorkspaceLink
	if err := tx.db.Where("skill_id IN (?)", tx.db.Model(&model.Skill{}).Select("id")).Order("directory").Find(&rows).Error; err != nil {
		return nil, err
	}

	links := make([]port.WorkspaceLink, 0, len(rows))
	for _, row := range rows {
		links = append(links, port.WorkspaceLink{
			ID:         string(row.ID),
			Directory:  row.Directory,
			SkillID:    row.SkillId,
			BaseDigest: row.BaseDigest,
		})
	}
	return links, nil
}

func (tx libraryTx) CreateWorkspaceLinkIfAbsent(link port.WorkspaceLink) error {
	row := model.WorkspaceLink{
		ID:         domain.WorkspaceLinkID(link.ID),
		Directory:  link.Directory,
		SkillId:    link.SkillID,
		BaseDigest: link.BaseDigest,
	}
	return tx.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error
}
