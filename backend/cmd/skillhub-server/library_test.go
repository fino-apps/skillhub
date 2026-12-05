package main

import (
	"context"
	"path/filepath"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/pagination"
	"github.com/stretchr/testify/require"
)

func TestBuildServerUpdateLifecycle(t *testing.T) {
	dir := t.TempDir()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(dir, "library.db"),
	})
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, provider.Close())
	})
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	paths := libraryPaths{
		snapshots: filepath.Join(dir, "snapshots"),
		uploads:   filepath.Join(dir, "uploads"),
		exports:   filepath.Join(dir, "exports"),
	}
	require.NoError(t, paths.prepare())
	server, closeLibrary, err := buildServer(context.Background(), infra{
		DB:         provider,
		Pagination: codec,
	}, paths, nil)
	require.NoError(t, err)
	settings, err := server.GetGitHubUpdateSettings(context.Background(), &pb.GetGitHubUpdateSettingsRequest{})
	require.NoError(t, err)
	require.True(t, settings.Enabled)
	require.EqualValues(t, 24, settings.IntervalHours)
	closeLibrary()
}
