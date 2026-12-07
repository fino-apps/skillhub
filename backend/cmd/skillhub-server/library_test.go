package main

import (
	"context"
	"os"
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

func TestMcpServerPersistence(t *testing.T) {
	dir := t.TempDir()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "library.db")})
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, provider.Close()) })
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	paths := libraryPaths{snapshots: filepath.Join(dir, "snapshots"), uploads: filepath.Join(dir, "uploads"), exports: filepath.Join(dir, "exports")}
	require.NoError(t, paths.prepare())
	server, closeLibrary, err := buildServer(context.Background(), infra{DB: provider, Pagination: codec}, paths, func(context.Context) (string, error) { return "", nil })
	require.NoError(t, err)
	defer closeLibrary()
	secret := "private-value"
	created, err := server.SaveMcpServer(context.Background(), &pb.SaveMcpServerRequest{Server: &pb.McpServerInput{Name: "test", Transport: "stdio", Command: "npx", Args: []string{"tool"}, Env: []*pb.McpVariableInput{{Name: "TOKEN", Value: &secret}}}})
	require.NoError(t, err)
	require.Equal(t, []string{"TOKEN"}, created.Server.EnvNames)
	updated, err := server.SaveMcpServer(context.Background(), &pb.SaveMcpServerRequest{ServerId: created.Server.Id, Server: &pb.McpServerInput{Name: "updated", Transport: "stdio", Command: "npx", Env: []*pb.McpVariableInput{{Name: "TOKEN"}}}})
	require.NoError(t, err)
	require.Equal(t, "updated", updated.Server.Name)
	var saved string
	require.NoError(t, provider.NewSession(context.Background()).Raw("SELECT env_json FROM mcp_server WHERE id = ?", created.Server.Id).Scan(&saved).Error)
	require.Contains(t, saved, secret)
	listed, err := server.ListMcpServers(context.Background(), &pb.ListMcpServersRequest{})
	require.NoError(t, err)
	require.Len(t, listed.Servers, 1)
	require.Equal(t, "updated", listed.Servers[0].Name)
	_, err = server.DeleteMcpServer(context.Background(), &pb.DeleteMcpServerRequest{ServerId: created.Server.Id})
	require.NoError(t, err)
}

func TestDesktopMcpCommand(t *testing.T) {
	root := filepath.Join(t.TempDir(), "Skill Hub.app", "Contents")
	executable := filepath.Join(root, "MacOS", "skillhub")
	helper := filepath.Join(root, "Resources", "skillhub-mcp")
	require.Empty(t, desktopMcpCommand(executable))
	require.NoError(t, os.MkdirAll(filepath.Dir(helper), 0700))
	require.NoError(t, os.WriteFile(helper, []byte("test"), 0600))
	require.Empty(t, desktopMcpCommand(executable))
	require.NoError(t, os.Chmod(helper, 0700))
	require.Equal(t, helper, desktopMcpCommand(executable))
}
