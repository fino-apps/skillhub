package dao

import (
	"context"
	"errors"
	"fmt"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	pmodel "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"gorm.io/gorm"
)

//go:generate mockgen -destination=mocks/mcp_server_dao.go -package=mocks . IMcpServerDao
type IMcpServerDao interface {
	Get(ctx context.Context, id model.McpServerID, opts ...db.Option) (*pmodel.McpServer, error)
	List(ctx context.Context, filter model.McpServerFilter, afterID model.McpServerID, limit int, opts ...db.Option) ([]*pmodel.McpServer, error)
	Count(ctx context.Context, filter model.McpServerFilter, opts ...db.Option) (int64, error)
	Create(ctx context.Context, record *pmodel.McpServer, opts ...db.Option) (model.McpServerID, error)
	Update(ctx context.Context, id model.McpServerID, fields map[string]interface{}, opts ...db.Option) error
	Delete(ctx context.Context, id model.McpServerID, opts ...db.Option) error
}

type McpServerDaoImpl struct {
	p db.Provider
}

func NewMcpServerDaoImpl(p db.Provider) IMcpServerDao {
	return &McpServerDaoImpl{
		p: p,
	}
}

func AutoMigrateMcpServer(provider db.Provider) error {
	if provider == nil {
		return fmt.Errorf("db provider is nil")
	}

	gdb := provider.NewSession(context.Background())
	if gdb == nil {
		return fmt.Errorf("gorm DB is nil")
	}

	if err := gdb.AutoMigrate(&pmodel.McpServer{}); err != nil {
		return fmt.Errorf("auto migrate mcp_server model: %w", err)
	}

	return nil
}

func (m *McpServerDaoImpl) baseQuery(ctx context.Context, opts ...db.Option) *gorm.DB {
	tx := m.p.NewSession(ctx, opts...).Model(&pmodel.McpServer{})
	return tx
}

func (m *McpServerDaoImpl) Get(ctx context.Context, id model.McpServerID, opts ...db.Option) (*pmodel.McpServer, error) {
	record := &pmodel.McpServer{}
	err := m.baseQuery(ctx, opts...).First(record, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, core.NewNotFoundError("mcp_server %s not found", id)
	}
	if err != nil {
		return nil, err
	}
	return record, nil
}

func (m *McpServerDaoImpl) Create(ctx context.Context, record *pmodel.McpServer, opts ...db.Option) (model.McpServerID, error) {
	result := m.p.NewSession(ctx, opts...).Create(record)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return "", core.NewAlreadyExistsError("mcp_server already exists")
	}
	if result.Error != nil {
		return "", result.Error
	}
	return record.ID, nil
}

func (m *McpServerDaoImpl) filteredQuery(ctx context.Context, filter model.McpServerFilter, opts ...db.Option) *gorm.DB {
	tx := m.baseQuery(ctx, opts...)
	if len(filter.IDs) > 0 {
		tx = tx.Where("id in ?", filter.IDs)
	}
	return tx
}

func (m *McpServerDaoImpl) List(ctx context.Context, filter model.McpServerFilter, afterID model.McpServerID, limit int, opts ...db.Option) ([]*pmodel.McpServer, error) {
	var records []*pmodel.McpServer
	tx := m.filteredQuery(ctx, filter, opts...)
	tx = tx.Order("id DESC")
	if afterID != "" {
		tx = tx.Where("id < ?", afterID)
	}
	if limit > 0 {
		tx = tx.Limit(limit)
	}
	if err := tx.Find(&records).Error; err != nil {
		return nil, err
	}

	return records, nil
}

func (m *McpServerDaoImpl) Count(ctx context.Context, filter model.McpServerFilter, opts ...db.Option) (int64, error) {
	tx := m.filteredQuery(ctx, filter, opts...)
	var count int64
	if err := tx.Count(&count).Error; err != nil {
		return 0, err
	}
	return count, nil
}

func (m *McpServerDaoImpl) Update(ctx context.Context, id model.McpServerID, fields map[string]interface{}, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Updates(fields)
	if errors.Is(result.Error, gorm.ErrDuplicatedKey) {
		return core.NewAlreadyExistsError("mcp_server already exists")
	}
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_server %s not found", id)
	}
	return nil
}

func (m *McpServerDaoImpl) Delete(ctx context.Context, id model.McpServerID, opts ...db.Option) error {
	result := m.baseQuery(ctx, opts...).Where("id = ?", id).Delete(&pmodel.McpServer{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return core.NewNotFoundError("mcp_server %s not found", id)
	}
	return nil
}
