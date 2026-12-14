package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/skill_usage_settings.go -package=mocks . ISkillUsageSettingsRepo
type ISkillUsageSettingsRepo interface {
	GetSkillUsageSettings(ctx context.Context, id model.SkillUsageSettingsID) (*model.SkillUsageSettings, error)
	ListSkillUsageSettingss(ctx context.Context, query model.ListSkillUsageSettingsQuery) (model.ListSkillUsageSettingsResult, error)
	CreateSkillUsageSettings(ctx context.Context, entity *model.SkillUsageSettings) (*model.SkillUsageSettings, error)
	UpdateSkillUsageSettings(ctx context.Context, entity *model.SkillUsageSettings, updateMask []string) error
	DeleteSkillUsageSettings(ctx context.Context, id model.SkillUsageSettingsID) error
}
