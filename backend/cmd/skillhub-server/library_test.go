package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/pagination"
	"github.com/google/uuid"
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
	require.False(t, settings.Enabled)
	require.EqualValues(t, 24, settings.IntervalHours)

	proxySettings, err := server.GetProxySettings(context.Background(), &pb.GetProxySettingsRequest{})
	require.NoError(t, err)
	require.Equal(t, "system", proxySettings.Mode)
	require.True(t, proxySettings.ApplyToSubprocesses)

	savedProxy, err := server.SetProxySettings(context.Background(), &pb.SetProxySettingsRequest{
		Mode:                "manual",
		ProxyUrl:            "http://user:secret@127.0.0.1:7890",
		NoProxy:             "localhost,127.0.0.1",
		ApplyToSubprocesses: false,
	})
	require.NoError(t, err)
	require.Equal(t, "manual", savedProxy.Mode)
	require.NotContains(t, savedProxy.ProxyUrl, "secret")
	require.False(t, savedProxy.ApplyToSubprocesses)

	updatedProxy, err := server.SetProxySettings(context.Background(), &pb.SetProxySettingsRequest{
		Mode:                "manual",
		ProxyUrl:            savedProxy.ProxyUrl,
		NoProxy:             "localhost,127.0.0.1,.corp.local",
		ApplyToSubprocesses: true,
	})
	require.NoError(t, err)
	require.Equal(t, savedProxy.ProxyUrl, updatedProxy.ProxyUrl)
	require.True(t, updatedProxy.ApplyToSubprocesses)
	capability, err := server.GetSkillhubMcp(context.Background(), &pb.GetSkillhubMcpRequest{})
	require.NoError(t, err)
	require.True(t, capability.Supported)
	closeLibrary()
}

func TestMcpServerPersistence(t *testing.T) {
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "mcp-settings.json"), []byte("{"), 0600))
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
	connection, err := server.GetSkillhubMcp(context.Background(), &pb.GetSkillhubMcpRequest{})
	require.NoError(t, err)
	require.Contains(t, connection.Error, "MCP 配置不可用")
	secret := "private-value"
	created, err := server.SaveMcpServer(context.Background(), &pb.SaveMcpServerRequest{Server: &pb.McpServerInput{Name: "test", Transport: "stdio", Command: "npx", Args: []string{"tool"}, Env: []*pb.McpVariableInput{{Name: "TOKEN", Value: &secret}}}})
	require.NoError(t, err)
	require.Equal(t, []string{"TOKEN"}, created.Server.EnvNames)
	updated, err := server.SaveMcpServer(context.Background(), &pb.SaveMcpServerRequest{ServerId: created.Server.Id, Server: &pb.McpServerInput{Name: "test", Transport: "stdio", Command: "npx", Env: []*pb.McpVariableInput{{Name: "TOKEN"}}}})
	require.NoError(t, err)
	require.Equal(t, "test", updated.Server.Name)
	var saved string
	require.NoError(t, provider.NewSession(context.Background()).Raw("SELECT env_json FROM mcp_server WHERE id = ?", created.Server.Id).Scan(&saved).Error)
	require.True(t, strings.HasPrefix(saved, "enc:v1:"))
	require.NotContains(t, saved, secret)
	listed, err := server.ListMcpServers(context.Background(), &pb.ListMcpServersRequest{})
	require.NoError(t, err)
	require.Len(t, listed.Servers, 1)
	require.Equal(t, "test", listed.Servers[0].Name)
	_, err = server.DeleteMcpServer(context.Background(), &pb.DeleteMcpServerRequest{ServerId: created.Server.Id})
	require.NoError(t, err)
}

func TestLocalWebMcp(t *testing.T) {
	dir := t.TempDir()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "library.db")})
	require.NoError(t, err)
	defer func() { _ = provider.Close() }()
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	paths := libraryPaths{snapshots: filepath.Join(dir, "snapshots"), uploads: filepath.Join(dir, "uploads"), exports: filepath.Join(dir, "exports")}
	require.NoError(t, paths.prepare())
	server, closeLibrary, err := buildServer(context.Background(), infra{DB: provider, Pagination: codec}, paths, nil)
	require.NoError(t, err)
	defer closeLibrary()
	status, err := server.GetSkillhubMcp(context.Background(), &pb.GetSkillhubMcpRequest{})
	require.NoError(t, err)
	require.EqualValues(t, 31201, status.Port)
	require.True(t, status.Supported)
	require.NotEmpty(t, status.Token)
	_, err = server.ListMcpServers(context.Background(), &pb.ListMcpServersRequest{})
	require.NoError(t, err)
}

func TestMcpDeleteReleasesOwnershipAndRejectsStaleSync(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "library.db")})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	paths := libraryPaths{snapshots: filepath.Join(dir, "snapshots"), uploads: filepath.Join(dir, "uploads"), exports: filepath.Join(dir, "exports")}
	require.NoError(t, paths.prepare())
	server, closeServer, err := buildServer(ctx, infra{DB: provider, Pagination: codec}, paths, func(context.Context) (string, error) { return "", nil })
	require.NoError(t, err)
	defer closeServer()
	created, err := server.SaveMcpServer(ctx, &pb.SaveMcpServerRequest{Server: &pb.McpServerInput{Name: "example", Transport: "stdio", Command: "run"}})
	require.NoError(t, err)
	journal := infrarepo.NewMcpSyncJournal(provider)
	id := uuid.NewString()
	op := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(id), ServerId: created.Server.Id, PathKey: "path", TargetPath: "/tmp/config", EntryName: "example", EntryDigest: "digest", AfterDigest: "after"}
	op.BeforeExists, op.BackupPath = true, "/tmp/backup.bak"
	require.NoError(t, journal.Prepare(ctx, op, &port.McpSyncExpectation{VerifyServer: true}))
	_, err = server.DeleteMcpServer(ctx, &pb.DeleteMcpServerRequest{ServerId: created.Server.Id})
	require.Error(t, err)
	require.NoError(t, journal.Finish(ctx, id, "complete"))
	_, err = server.DeleteMcpServer(ctx, &pb.DeleteMcpServerRequest{ServerId: created.Server.Id})
	require.Error(t, err)
	require.NoError(t, journal.ForgetBackup(ctx, id, created.Server.Id, op.BackupPath))
	_, err = server.DeleteMcpServer(ctx, &pb.DeleteMcpServerRequest{ServerId: created.Server.Id})
	require.NoError(t, err)
	_, err = journal.Target(ctx, op.PathKey, op.EntryName)
	require.ErrorIs(t, err, port.ErrNotFound)
	op.ID = model.McpSyncOperationID(uuid.NewString())
	require.ErrorIs(t, journal.Prepare(ctx, op, &port.McpSyncExpectation{VerifyServer: true}), port.ErrMcpSyncConflict)
}

func TestSeedDefaultLibrary(t *testing.T) {
	ctx := context.Background()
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

	server, closeServer, err := buildServer(ctx, infra{
		DB:         provider,
		Pagination: codec,
	}, paths, nil)
	require.NoError(t, err)

	var skillCount, versionCount, tagCount int64
	sess := provider.NewSession(ctx)
	require.NoError(t, sess.Table("skill").Count(&skillCount).Error)
	require.NoError(t, sess.Table("skill_version").Count(&versionCount).Error)
	require.NoError(t, sess.Table("skill_tag").Count(&tagCount).Error)
	require.EqualValues(t, 429, skillCount)
	require.EqualValues(t, 429, versionCount)
	require.EqualValues(t, 1331, tagCount)

	listed, err := server.ListSkills(ctx, &pb.ListSkillsRequest{PageSize: 5})
	require.NoError(t, err)
	require.NotEmpty(t, listed.Skills)
	for _, skill := range listed.Skills {
		require.NotEmpty(t, skill.Category)
		require.NotNil(t, skill.DefaultVersion)
	}

	_, err = server.DeleteSkill(ctx, &pb.DeleteSkillRequest{SkillId: listed.Skills[0].Id})
	require.NoError(t, err)
	closeServer()

	// Rebuilding against the same data directory must not re-seed deleted skills.
	server2, closeServer2, err := buildServer(ctx, infra{
		DB:         provider,
		Pagination: codec,
	}, paths, nil)
	require.NoError(t, err)
	defer closeServer2()

	var afterCount int64
	require.NoError(t, provider.NewSession(ctx).Table("skill").Count(&afterCount).Error)
	require.EqualValues(t, 428, afterCount)

	// Manual preview of the embedded default library remains available for recovery or upgrades.
	preview, err := server2.PreviewDefaultLibraryImport(ctx, &pb.PreviewDefaultLibraryImportRequest{})
	require.NoError(t, err)
	require.NotEmpty(t, preview.UploadId)
	require.Len(t, preview.Items, 429)
}
