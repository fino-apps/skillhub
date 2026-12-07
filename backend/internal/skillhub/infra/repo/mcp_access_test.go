package repo

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	"github.com/fino-io/finokit/db"
	"github.com/stretchr/testify/require"
)

func TestMcpWritePermissionDefaultsOffAndRollsBack(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(t.TempDir(), "test.db")})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })
	require.NoError(t, dao.AutoMigrateMcpAccessSettings(provider))
	library := NewLibrary(LibraryDeps{DB: provider})
	read := func() bool {
		var enabled bool
		require.NoError(t, library.Transaction(ctx, func(tx port.LibraryTx) error { var err error; enabled, err = tx.McpWriteEnabled(); return err }))
		return enabled
	}
	require.False(t, read())
	require.NoError(t, library.Transaction(ctx, func(tx port.LibraryTx) error { return tx.SetMcpWriteEnabled(true) }))
	require.True(t, read())
	cancelled := errors.New("cancel")
	require.ErrorIs(t, library.Transaction(ctx, func(tx port.LibraryTx) error {
		if err := tx.SetMcpWriteEnabled(false); err != nil {
			return err
		}
		return cancelled
	}), cancelled)
	require.True(t, read())
	require.NoError(t, library.Transaction(ctx, func(tx port.LibraryTx) error { return tx.SetMcpWriteEnabled(false) }))
	require.False(t, read())
	require.NoError(t, provider.NewSession(ctx).Exec("UPDATE mcp_access_settings SET schema_version = 2, metadata_write_enabled = 1 WHERE id = 'local'").Error)
	require.False(t, read())
	require.Error(t, library.Transaction(ctx, func(tx port.LibraryTx) error { return tx.SetMcpWriteEnabled(true) }))
}
