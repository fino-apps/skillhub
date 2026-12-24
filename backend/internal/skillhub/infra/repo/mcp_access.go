package repo

import (
	"database/sql"
	"errors"

	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"gorm.io/gorm"
)

// McpWriteEnabled deliberately rejects missing, malformed or unknown settings.
// It must be called inside the transaction that applies MCP metadata changes.
func (tx libraryTx) McpWriteEnabled() (bool, error) {
	var row struct {
		SchemaVersion        sql.NullInt64
		MetadataWriteEnabled sql.NullInt64
	}
	err := tx.db.Table("mcp_access_settings").Select("schema_version, metadata_write_enabled").Where("id = ?", "local").Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !row.SchemaVersion.Valid || row.SchemaVersion.Int64 != 1 || !row.MetadataWriteEnabled.Valid || (row.MetadataWriteEnabled.Int64 != 0 && row.MetadataWriteEnabled.Int64 != 1) {
		return false, nil
	}
	return row.MetadataWriteEnabled.Int64 == 1, nil
}

func (tx libraryTx) SetMcpWriteEnabled(enabled bool) error {
	result := tx.db.Exec(`INSERT INTO mcp_access_settings (id, schema_version, metadata_write_enabled) VALUES (?, 1, ?) ON CONFLICT(id) DO UPDATE SET metadata_write_enabled = excluded.metadata_write_enabled WHERE schema_version = 1`, "local", enabled)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return port.ErrMcpAccessVersion
	}
	return nil
}
