package repo

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

//go:generate mockgen -destination=mocks/proxy_settings.go -package=mocks . IProxySettingsRepo
type IProxySettingsRepo interface {
	GetProxySettings(ctx context.Context, id model.ProxySettingsID) (*model.ProxySettings, error)
	ListProxySettingss(ctx context.Context, query model.ListProxySettingsQuery) (model.ListProxySettingsResult, error)
	CreateProxySettings(ctx context.Context, entity *model.ProxySettings) (*model.ProxySettings, error)
	UpdateProxySettings(ctx context.Context, entity *model.ProxySettings, updateMask []string) error
	DeleteProxySettings(ctx context.Context, id model.ProxySettingsID) error
}
