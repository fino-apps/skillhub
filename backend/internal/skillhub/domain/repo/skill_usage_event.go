package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/skill_usage_event.go -package=mocks . ISkillUsageEventRepo
type ISkillUsageEventRepo interface {
	GetSkillUsageEvent(ctx context.Context, id model.SkillUsageEventID) (*model.SkillUsageEvent, error)
	ListSkillUsageEvents(ctx context.Context, query model.ListSkillUsageEventQuery) (model.ListSkillUsageEventResult, error)
	CreateSkillUsageEvent(ctx context.Context, entity *model.SkillUsageEvent) (*model.SkillUsageEvent, error)
	UpdateSkillUsageEvent(ctx context.Context, entity *model.SkillUsageEvent, updateMask []string) error
	DeleteSkillUsageEvent(ctx context.Context, id model.SkillUsageEventID) error
}
