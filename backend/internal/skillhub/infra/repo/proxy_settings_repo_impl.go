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

var _ domainrepo.IProxySettingsRepo = (*ProxySettingsRepoImpl)(nil)

type ProxySettingsRepoDeps struct {
	ProxySettingsDao dao.IProxySettingsDao
	PageTokenCodec   *pagination.CursorCodec
}

type ProxySettingsRepoImpl struct {
	proxySettingsDao dao.IProxySettingsDao
	pageTokenCodec   *pagination.CursorCodec
}

func NewProxySettingsRepo(deps ProxySettingsRepoDeps) domainrepo.IProxySettingsRepo {
	return &ProxySettingsRepoImpl{
		proxySettingsDao: deps.ProxySettingsDao,
		pageTokenCodec:   deps.PageTokenCodec,
	}
}

func (r *ProxySettingsRepoImpl) GetProxySettings(ctx context.Context, id model.ProxySettingsID) (*model.ProxySettings, error) {
	if r.proxySettingsDao == nil {
		return nil, fmt.Errorf("proxy_settings dao is nil")
	}

	record, err := r.proxySettingsDao.Get(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("get proxy_settings %s: %w", id, err)
	}

	return repomapper.RecordToProxySettings(record), nil
}

func (r *ProxySettingsRepoImpl) ListProxySettingss(ctx context.Context, query model.ListProxySettingsQuery) (model.ListProxySettingsResult, error) {
	if r.proxySettingsDao == nil {
		return model.ListProxySettingsResult{}, fmt.Errorf("proxy_settings dao is nil")
	}

	afterID, pageSize, binding, err := pagination.ResolveKeyset(r.pageTokenCodec, query.PageToken, query.PageSize, "proxy_settings", query.Filter)
	if err != nil {
		return model.ListProxySettingsResult{}, core.NewBadRequestError("resolve proxy_settings pagination: %v", err)
	}

	records, err := r.proxySettingsDao.List(ctx, query.Filter, model.ProxySettingsID(afterID), pageSize+1)
	if err != nil {
		return model.ListProxySettingsResult{}, fmt.Errorf("list proxy_settingss: %w", err)
	}

	var totalCount int32
	if !query.SkipTotalCount {
		total, countErr := r.proxySettingsDao.Count(ctx, query.Filter)
		if countErr != nil {
			return model.ListProxySettingsResult{}, fmt.Errorf("count proxy_settingss: %w", countErr)
		}
		totalCount = safecount.Int32(total)
	}

	nextPageToken := ""
	if len(records) > pageSize {
		records = records[:pageSize]
		nextPageToken, err = r.pageTokenCodec.EncodeKeyset(string(records[len(records)-1].ID), binding)
		if err != nil {
			return model.ListProxySettingsResult{}, fmt.Errorf("failed to encode page token: %w", err)
		}
	}

	return model.ListProxySettingsResult{
		Items:         repomapper.RecordsToProxySettingss(records),
		TotalCount:    totalCount,
		NextPageToken: nextPageToken,
	}, nil
}

func (r *ProxySettingsRepoImpl) CreateProxySettings(ctx context.Context, entity *model.ProxySettings) (*model.ProxySettings, error) {
	if entity == nil {
		return nil, fmt.Errorf("proxy_settings is nil")
	}

	if r.proxySettingsDao == nil {
		return nil, fmt.Errorf("proxy_settings dao is nil")
	}

	record := repomapper.ProxySettingsToRecord(entity)
	if _, err := r.proxySettingsDao.Create(ctx, record); err != nil {
		return nil, fmt.Errorf("create proxy_settings: %w", err)
	}

	return repomapper.RecordToProxySettings(record), nil
}

func (r *ProxySettingsRepoImpl) UpdateProxySettings(ctx context.Context, entity *model.ProxySettings, updateMask []string) error {
	if entity == nil {
		return fmt.Errorf("proxy_settings is nil")
	}

	if r.proxySettingsDao == nil {
		return fmt.Errorf("proxy_settings dao is nil")
	}

	snapshot := entity.Snapshot()
	if err := r.proxySettingsDao.Update(ctx, snapshot.ID, repomapper.ProxySettingsFields(snapshot, updateMask)); err != nil {
		return fmt.Errorf("update proxy_settings %s: %w", snapshot.ID, err)
	}

	return nil
}

func (r *ProxySettingsRepoImpl) DeleteProxySettings(ctx context.Context, id model.ProxySettingsID) error {
	if r.proxySettingsDao == nil {
		return fmt.Errorf("proxy_settings dao is nil")
	}

	if err := r.proxySettingsDao.Delete(ctx, id); err != nil {
		return fmt.Errorf("delete proxy_settings %s: %w", id, err)
	}

	return nil
}
