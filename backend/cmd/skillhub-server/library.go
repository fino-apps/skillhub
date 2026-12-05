package main

import (
	"context"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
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

	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		libraryService.RunGitHubUpdateChecks(workerCtx)
	}()
	return app.NewService(app.ServiceDeps{
			Library: libraryService,
		}), func() {
			cancel()
			<-done
			libraryService.Close()
		}, nil
}
