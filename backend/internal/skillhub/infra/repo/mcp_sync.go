package repo

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	stored "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

type McpSyncJournal struct {
	db db.Provider
}

func NewMcpSyncJournal(provider db.Provider) *McpSyncJournal {
	return &McpSyncJournal{db: provider}
}

func (r *McpSyncJournal) Target(ctx context.Context, pathKey, name string) (model.McpSyncTargetSnapshot, error) {
	var row stored.McpSyncTarget
	if err := r.db.NewSession(ctx).Where("path_key = ? AND entry_name = ?", pathKey, name).First(&row).Error; err != nil {
		return model.McpSyncTargetSnapshot{}, notFound(err)
	}
	return model.McpSyncTargetSnapshot(row), nil
}

func (r *McpSyncJournal) Operation(ctx context.Context, id string) (model.McpSyncOperationSnapshot, error) {
	var row stored.McpSyncOperation
	if err := r.db.NewSession(ctx).First(&row, "id = ?", id).Error; err != nil {
		return model.McpSyncOperationSnapshot{}, notFound(err)
	}
	return model.McpSyncOperationSnapshot(row), nil
}

// History limits the returned records; configuration content remains in the
// protected backup files, not in the journal.
func (r *McpSyncJournal) History(ctx context.Context, serverID, before string) ([]model.McpSyncOperationSnapshot, error) {
	var rows []stored.McpSyncOperation
	query := r.db.NewSession(ctx).Where("server_id = ?", serverID)
	if before != "" {
		query = query.Where("id < ?", before)
	}

	if err := query.Order("id DESC").Limit(51).Find(&rows).Error; err != nil {
		return nil, err
	}

	result := make([]model.McpSyncOperationSnapshot, 0, len(rows))
	for _, row := range rows {
		result = append(result, model.McpSyncOperationSnapshot(row))
	}
	return result, nil
}

func (r *McpSyncJournal) Pending(ctx context.Context) ([]model.McpSyncOperationSnapshot, error) {
	var rows []stored.McpSyncOperation
	if err := r.db.NewSession(ctx).
		Where("status IN ?", []string{"prepared", "conflict"}).
		Order("create_time, id").
		Find(&rows).Error; err != nil {
		return nil, err
	}

	result := make([]model.McpSyncOperationSnapshot, 0, len(rows))
	for _, row := range rows {
		result = append(result, model.McpSyncOperationSnapshot(row))
	}
	return result, nil
}

// AbandonConflict acknowledges a conflicting interrupted operation without
// changing its target file or claiming that its desired state was applied.
func (r *McpSyncJournal) AbandonConflict(ctx context.Context, id, serverID string) error {
	result := r.db.NewSession(ctx).
		Model(&stored.McpSyncOperation{}).
		Where("id = ? AND server_id = ? AND status = ?", id, serverID, "conflict").
		Updates(map[string]any{
			"status":      "aborted",
			"update_time": core.Now(),
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return port.ErrMcpSyncConflict
	}
	return nil
}

func (r *McpSyncJournal) ForgetBackup(ctx context.Context, id, serverID, backup string) error {
	result := r.db.NewSession(ctx).
		Model(&stored.McpSyncOperation{}).
		Where("id = ? AND server_id = ? AND backup_path = ? AND status IN ?", id, serverID, backup, []string{"complete", "aborted"}).
		Update("backup_path", "")
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return port.ErrMcpSyncConflict
	}
	return nil
}

func (r *McpSyncJournal) Prepare(ctx context.Context, operation model.McpSyncOperationSnapshot, expectation *port.McpSyncExpectation) error {
	if operation.ID == "" ||
		operation.PathKey == "" ||
		operation.TargetPath == "" ||
		operation.EntryName == "" ||
		operation.ServerId == "" ||
		operation.AfterDigest == "" {
		return errors.New("invalid sync operation")
	}

	now := core.Now()
	operation.Status = "prepared"
	operation.CreateTime = now
	operation.UpdateTime = now

	return r.db.Transaction(ctx, func(tx *gorm.DB) error {
		var count int64
		if err := tx.Model(&stored.McpSyncOperation{}).
			Where("path_key = ? AND status IN ?", operation.PathKey, []string{"prepared", "conflict"}).
			Count(&count).Error; err != nil {
			return err
		}
		if count != 0 {
			return port.ErrMcpSyncConflict
		}

		if expectation != nil && expectation.VerifyServer {
			if err := tx.Model(&stored.McpServer{}).
				Where("id = ? AND name = ?", operation.ServerId, operation.EntryName).
				Count(&count).Error; err != nil {
				return err
			}
			if count != 1 {
				return port.ErrMcpSyncConflict
			}
		}

		var target stored.McpSyncTarget
		err := tx.Where("path_key = ? AND entry_name = ?", operation.PathKey, operation.EntryName).First(&target).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err == nil {
			if target.ServerId != operation.ServerId {
				return port.ErrMcpSyncConflict
			}
			operation.PreviousEntryDigest = target.EntryDigest
		}

		operation.BaselineRecorded = true
		if expectation != nil &&
			((errors.Is(err, gorm.ErrRecordNotFound) && expectation.Owned) ||
				(err == nil && (!expectation.Owned || target.EntryDigest != expectation.Baseline))) {
			return port.ErrMcpSyncConflict
		}

		row := stored.McpSyncOperation(operation)
		return tx.Create(&row).Error
	})
}

func (r *McpSyncJournal) Finish(ctx context.Context, id, status string) error {
	if status != "complete" && status != "aborted" && status != "conflict" {
		return errors.New("invalid sync status")
	}

	return r.db.Transaction(ctx, func(tx *gorm.DB) error {
		var operation stored.McpSyncOperation
		if err := tx.First(&operation, "id = ?", id).Error; err != nil {
			return notFound(err)
		}

		if operation.Status == status {
			return nil
		}
		if operation.Status != "prepared" {
			return port.ErrMcpSyncConflict
		}

		if status == "complete" {
			var target stored.McpSyncTarget
			err := tx.Where("path_key = ? AND entry_name = ?", operation.PathKey, operation.EntryName).First(&target).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if err == nil && target.ServerId != operation.ServerId {
				return port.ErrMcpSyncConflict
			}

			if operation.EntryDigest == "" {
				if err == nil {
					if err := tx.Delete(&target).Error; err != nil {
						return err
					}
				}
			} else if errors.Is(err, gorm.ErrRecordNotFound) {
				id, err := uuid.NewV7()
				if err != nil {
					return err
				}

				now := core.Now()
				target = stored.McpSyncTarget{
					ID:          model.McpSyncTargetID(id.String()),
					PathKey:     operation.PathKey,
					EntryName:   operation.EntryName,
					TargetPath:  operation.TargetPath,
					ServerId:    operation.ServerId,
					EntryDigest: operation.EntryDigest,
					CreateTime:  now,
					UpdateTime:  now,
				}
				if err := tx.Create(&target).Error; err != nil {
					return err
				}
			} else {
				if err := tx.Model(&target).Updates(map[string]any{
					"target_path":  operation.TargetPath,
					"entry_digest": operation.EntryDigest,
					"update_time":  core.Now(),
				}).Error; err != nil {
					return err
				}
			}
		}

		return tx.Model(&operation).Updates(map[string]any{
			"status":      status,
			"update_time": core.Now(),
		}).Error
	})
}
