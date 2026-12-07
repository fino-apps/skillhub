// skillhub-mcp serves the existing desktop skill library over standard input and output.
package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"net/url"
	"os"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/app"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/mcpserver"
	corelogs "github.com/fino-io/core/go/logs"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/logs"
	"github.com/fino-io/finokit/pagination"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	gormlogger "gorm.io/gorm/logger"
)

func run(ctx context.Context, dataDir string) error {
	logger, err := corelogs.NewLoggerWithWriter(&corelogs.Config{Level: "warn"}, os.Stderr)
	if err != nil {
		return err
	}
	logs.SetLogger(logger)
	defer logger.Close()

	if dataDir == "" {
		configDir, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		dataDir = filepath.Join(configDir, "SkillHub")
	}
	dataDir, err = filepath.Abs(dataDir)
	if err != nil {
		return err
	}
	database := filepath.Join(dataDir, "catalog.db")
	if info, err := os.Stat(database); err != nil || !info.Mode().IsRegular() {
		return fmt.Errorf("技能库不存在或不可读取，请先启动 SkillHub")
	}

	uri := url.URL{Scheme: "file", Path: database, RawQuery: "mode=ro&_busy_timeout=5000&_query_only=1"}
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: uri.String()})
	if err != nil {
		return fmt.Errorf("无法打开技能库: %w", err)
	}
	defer provider.Close()
	// The default GORM logger writes to stdout, which is reserved for MCP frames.
	provider.DB.Logger = gormlogger.Default.LogMode(gormlogger.Silent)

	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		return err
	}
	codec, err := pagination.NewCursorCodec(key[:])
	if err != nil {
		return err
	}
	library := service.NewLibrary(service.LibraryDeps{
		Store:       infrarepo.NewLibrary(infrarepo.LibraryDeps{DB: provider, PageTokenCodec: codec}),
		SnapshotDir: filepath.Join(dataDir, "snapshots"),
	})
	defer library.Close()
	server := app.NewService(app.ServiceDeps{Library: library})
	writeURI := url.URL{Scheme: "file", Path: database, RawQuery: "mode=rw&_journal_mode=WAL&_busy_timeout=5000&_foreign_keys=on"}
	writeProvider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: writeURI.String()})
	if err != nil {
		return fmt.Errorf("无法打开技能库写入连接: %w", err)
	}
	defer writeProvider.Close()
	writeProvider.DB.Logger = gormlogger.Default.LogMode(gormlogger.Silent)
	writer := service.NewLibrary(service.LibraryDeps{Store: infrarepo.NewLibrary(infrarepo.LibraryDeps{DB: writeProvider, PageTokenCodec: codec}), SnapshotDir: filepath.Join(dataDir, "snapshots")})
	defer writer.Close()
	return mcpserver.New(server, writer).Run(ctx, &mcp.StdioTransport{})
}

func main() {
	if err := run(context.Background(), os.Getenv("SKILLHUB_DATA_DIR")); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
