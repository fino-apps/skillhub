//go:build (!darwin && !windows) || !skillhub_desktop

package main

import (
	"context"
	"errors"
	"net"
	"os"

	"github.com/fino-apps/skillhub/backend/infra/nacos"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/api"
	skillhttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	skillhubi18n "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/i18n"
	"github.com/fino-io/finokit/config"
	"github.com/fino-io/finokit/logs"
	gokitmetrics "github.com/fino-io/gokit/metrics"
	nserver "github.com/fino-io/gokit/server"
	"github.com/fino-io/gokit/tracing"
	"github.com/joho/godotenv"
)

func loadConfig() (nserver.Config, error) {
	if err := godotenv.Load(); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nserver.Config{}, err
	}
	if _, ok := os.LookupEnv("SERVER_BIND_HOST"); !ok {
		if err := os.Setenv("SERVER_BIND_HOST", "127.0.0.1"); err != nil {
			return nserver.Config{}, err
		}
	}
	if err := nacos.LoadServiceConfig("skillhub-server"); err != nil {
		return nserver.Config{}, err
	}

	var cfg nserver.Config
	if err := config.ScanFrom(&cfg, "skillhubServer", "server"); err != nil {
		return nserver.Config{}, err
	}

	if err := logs.NewConfig(); err != nil {
		return nserver.Config{}, err
	}

	return cfg, nil
}

func serve(ctx context.Context, cfg nserver.Config) error {
	tracer, shutdownTrace, err := tracing.New("skillhub-server")
	if err != nil {
		logs.Warnw("failed to initialize tracing", "error", err)
	}
	defer func() {
		shutdownCtx, cancel := context.WithTimeout(context.Background(), nserver.DefaultShutdownTimeout)
		defer cancel()
		if err := shutdownTrace(shutdownCtx); err != nil {
			logs.Warnw("failed to shut down tracing", "error", err)
		}
	}()

	instrumentation, err := gokitmetrics.New("skillhub")
	if err != nil {
		logs.Warnw("failed to initialize metrics", "error", err)
		instrumentation = gokitmetrics.Disabled()
	}

	paths, err := prepareLibraryPaths()
	if err != nil {
		return err
	}

	infra, err := newInfra(tracer, instrumentation)
	if err != nil {
		return err
	}
	defer func() {
		if err := infra.close(); err != nil {
			logs.Errorw("failed to close infrastructure", "error", err)
		}
	}()

	for _, address := range []string{cfg.HttpAddr, cfg.GrpcAddr, cfg.DebugAddr} {
		host, _, err := net.SplitHostPort(address)
		if err != nil || host != "127.0.0.1" {
			return errors.New("local web HTTP, gRPC, and debug servers must bind to 127.0.0.1")
		}
	}
	server, closeLibrary, err := buildServer(ctx, infra, paths, nil)
	if err != nil {
		return err
	}
	defer closeLibrary()

	skillhttp.SetErrorMessageResolver(skillhubi18n.ResolveErrorMessage)
	return api.RunContext(ctx, cfg, server, tracer, instrumentation)
}
