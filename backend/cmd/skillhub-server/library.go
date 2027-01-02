package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpclient"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpconfig"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/usagesource"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/mcpserver"
	"github.com/fino-apps/skillhub/backend/pkg/netproxy"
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

	proxyManager, err := netproxy.NewManager(netproxy.DefaultConfig())
	if err != nil {
		return nil, nil, err
	}

	libraryService := service.NewLibrary(service.LibraryDeps{
		Store:         libraryRepo,
		Proxy:         proxyManager,
		SnapshotDir:   paths.snapshots,
		UploadDir:     paths.uploads,
		ExportDir:     paths.exports,
		PickDirectory: pickDirectory,
	})
	if err := libraryService.LoadProxySettings(ctx); err != nil {
		libraryService.Close()
		return nil, nil, err
	}

	archive, err := loadDefaultLibraryArchive()
	if err != nil {
		libraryService.Close()
		return nil, nil, err
	}

	if err := seedDefaultLibrary(ctx, deps.DB, libraryService, paths.snapshots, archive); err != nil {
		libraryService.Close()
		return nil, nil, err
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return nil, nil, err
	}

	store := infrarepo.NewMcpServerRepo(infrarepo.McpServerRepoDeps{
		McpServerDao:   dao.NewMcpServerDaoImpl(deps.DB),
		PageTokenCodec: deps.Pagination,
	})
	if key, keyErr := infrarepo.LoadOrCreateMcpKey(filepath.Dir(paths.snapshots)); keyErr == nil {
		if mcpCipher, cipherErr := infrarepo.NewMcpCredentialCipher(key); cipherErr == nil {
			store = infrarepo.WithMcpCredentialEncryption(store, mcpCipher)
		}
	}
	mcpBackupDir := filepath.Join(filepath.Dir(paths.snapshots), "mcp-backups")
	scanner := mcpconfig.NewScanner(home)
	scanner.SetBackupDir(mcpBackupDir)
	mcp := service.NewMcpManager(
		infrarepo.WithMcpServerLifecycle(store, deps.DB),
		mcpclient.Tester{
			HTTPTransport: proxyManager,
			EnvProvider:   proxyManager.EnvForSubprocess,
		},
		scanner,
	)
	if os.Getenv("SKILLHUB_MCP_SYNC_EXPERIMENTAL") != "0" {
		mcp.SetSynchronizer(&mcpconfig.Planner{
			Writer: &mcpconfig.Writer{
				Journal:      infrarepo.NewMcpSyncJournal(deps.DB),
				VerifyServer: true,
				BackupDir:    mcpBackupDir,
			},
			Sources: mcpconfig.Sources(home),
		})
	}

	recommendationService := service.NewRecommendationService(
		infrarepo.NewProjectRecommendationStore(deps.DB),
		libraryService,
	)

	usageService := service.NewUsageService(service.UsageServiceDeps{
		Store:          infrarepo.NewSkillUsageStore(deps.DB),
		Library:        libraryRepo,
		OpenCodeReader: usagesource.OpenCodeReader{},
		HomeDir:        home,
	})

	globalInstructionsService := service.NewGlobalInstructionsService(home, filepath.Dir(paths.snapshots))

	appUpdateService := service.NewAppUpdateService(service.AppUpdateServiceDeps{
		Info:        currentAppInfo(),
		Transport:   proxyManager,
		SelfUpdater: newSelfUpdater(),
	})

	workspaceService := service.NewWorkspaceService(infrarepo.NewWorkspaceStore(deps.DB))

	libraryApp := app.NewService(app.ServiceDeps{Library: libraryService})
	runtime, err := mcpserver.NewRuntime(
		filepath.Join(filepath.Dir(paths.snapshots), "mcp-settings.json"),
		mcpserver.New(libraryApp, libraryService, recommendationService),
	)
	if err != nil {
		libraryService.Close()
		return nil, nil, err
	}

	recommendationRunner := service.NewRecommendationRunner(service.RecommendationRunnerDeps{
		EndpointProvider: func() (service.RecommendationEndpoint, error) {
			status := runtime.Status()
			if !status.Running {
				port := status.Port
				if port == 0 {
					port = 31201
				}
				updated, err := runtime.Update(true, port)
				if err != nil {
					return service.RecommendationEndpoint{}, err
				}
				status = updated
			}
			if !status.Running || status.Token == "" {
				return service.RecommendationEndpoint{}, errors.New("local skillhub MCP server is not running; enable it on the MCP Service page first")
			}

			return service.RecommendationEndpoint{
				URL:   fmt.Sprintf("http://127.0.0.1:%d/mcp", status.Port),
				Token: status.Token,
			}, nil
		},
		Lookup: func(lookupCtx context.Context, projectPath string) (service.ProjectRecommendationRecord, error) {
			return recommendationService.Get(lookupCtx, "", projectPath)
		},
		EnvProvider: proxyManager.EnvForSubprocess,
	})

	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		libraryService.RunGitHubUpdateChecks(workerCtx)
	}()

	return app.NewService(app.ServiceDeps{
			Library:               libraryService,
			Proxy:                 proxyManager,
			Recommendations:       recommendationService,
			RecommendationRunner:  recommendationRunner,
			Mcp:                   mcp,
			McpRuntime:            runtime,
			McpConfig:             scanner,
			Usage:                 usageService,
			GlobalInstructions:    globalInstructionsService,
			AppUpdate:             appUpdateService,
			Workspaces:            workspaceService,
			DefaultLibraryArchive: archive,
		}), func() {
			recommendationRunner.Close()
			cancel()
			<-done
			appUpdateService.Close()
			runtime.Close()
			libraryService.Close()
		}, nil
}
