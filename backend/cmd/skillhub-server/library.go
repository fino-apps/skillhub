package main

import (
	"context"
	"os"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpclient"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpconfig"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/mcpserver"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func buildServer(ctx context.Context, deps infra, paths libraryPaths, pickDirectory func(context.Context) (string, error)) (pb.SkillhubServiceServer, func(), error) {
	if err := migrateSchema(deps.DB); err != nil {
		return nil, nil, err
	}

	libraryRepo := infrarepo.NewLibrary(infrarepo.LibraryDeps{
		DB:             deps.DB,
		PageTokenCodec: deps.Pagination,
	})

	if err := libraryRepo.InitializeGitHubUpdateEntries(ctx); err != nil {
		return nil, nil, err
	}

	libraryService := service.NewLibrary(service.LibraryDeps{
		Store:         libraryRepo,
		SnapshotDir:   paths.snapshots,
		UploadDir:     paths.uploads,
		ExportDir:     paths.exports,
		PickDirectory: pickDirectory,
	})

	home, err := os.UserHomeDir()
	if err != nil {
		return nil, nil, err
	}
	store := infrarepo.NewMcpServerRepo(infrarepo.McpServerRepoDeps{
		McpServerDao: dao.NewMcpServerDaoImpl(deps.DB), PageTokenCodec: deps.Pagination,
	})
	codexHome := os.Getenv("CODEX_HOME")
	scanner := mcpconfig.NewScanner(home, codexHome)
	mcp := service.NewMcpManager(infrarepo.WithMcpServerLifecycle(store, deps.DB), mcpclient.Tester{}, scanner)
	// Automatic writes remain opt-in until the documented macOS client
	// compatibility and recovery checks are complete.
	if os.Getenv("SKILLHUB_MCP_SYNC_EXPERIMENTAL") == "1" {
		mcp.SetSynchronizer(&mcpconfig.Planner{
			Writer:  &mcpconfig.Writer{Journal: infrarepo.NewMcpSyncJournal(deps.DB), VerifyServer: true, BackupDir: filepath.Join(filepath.Dir(paths.snapshots), "mcp-backups")},
			Sources: mcpconfig.Sources(home, codexHome),
		})
	}
	libraryApp := app.NewService(app.ServiceDeps{Library: libraryService})
	runtime, err := mcpserver.NewRuntime(filepath.Join(filepath.Dir(paths.snapshots), "mcp-settings.json"), mcpserver.New(libraryApp, libraryService))
	if err != nil {
		libraryService.Close()
		return nil, nil, err
	}

	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		libraryService.RunGitHubUpdateChecks(workerCtx)
	}()
	return app.NewService(app.ServiceDeps{
			Library:     libraryService,
			Mcp:         mcp,
			McpRuntime:  runtime,
			CodexConfig: scanner,
		}), func() {
			cancel()
			<-done
			runtime.Close()
			libraryService.Close()
		}, nil
}
