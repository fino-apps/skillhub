package repo

import (
	"context"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/mapper"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
)

const proxySettingsID = "global"

func (r *Library) ProxySettings(ctx context.Context) (domain.ProxySettingsSnapshot, error) {
	var row model.ProxySettings
	if err := r.session(ctx).First(&row, "id = ?", proxySettingsID).Error; err != nil {
		return domain.ProxySettingsSnapshot{}, notFound(err)
	}

	return mapper.RecordToProxySettings(&row).Snapshot(), nil
}

func (r *Library) PutProxySettings(ctx context.Context, settings domain.ProxySettingsSnapshot) error {
	settings.ID = domain.ProxySettingsID(proxySettingsID)
	row := mapper.ProxySettingsToRecord(domain.RebuildProxySettings(settings))

	return r.session(ctx).Save(row).Error
}
