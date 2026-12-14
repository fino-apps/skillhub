package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/skill_usage_cursor.go -package=mocks . ISkillUsageCursorRepo
type ISkillUsageCursorRepo interface {
	GetSkillUsageCursor(ctx context.Context, id model.SkillUsageCursorID) (*model.SkillUsageCursor, error)
	ListSkillUsageCursors(ctx context.Context, query model.ListSkillUsageCursorQuery) (model.ListSkillUsageCursorResult, error)
	CreateSkillUsageCursor(ctx context.Context, entity *model.SkillUsageCursor) (*model.SkillUsageCursor, error)
	UpdateSkillUsageCursor(ctx context.Context, entity *model.SkillUsageCursor, updateMask []string) error
	DeleteSkillUsageCursor(ctx context.Context, id model.SkillUsageCursorID) error
}
