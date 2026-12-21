//go:build darwin && skillhub_desktop

package main

import (
	"context"
	"crypto/rand"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint/middleware"
	skillhttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	"github.com/fino-io/finokit/config"
	"github.com/fino-io/finokit/config/source/memory"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/logs"
	gokitmetrics "github.com/fino-io/gokit/metrics"
	nserver "github.com/fino-io/gokit/server"
	"go.opentelemetry.io/otel/trace/noop"
	gormlogger "gorm.io/gorm/logger"
)

//go:embed all:desktop-assets
var desktopAssets embed.FS

func loadConfig() (nserver.Config, error) {
	return nserver.Config{HttpAddr: "127.0.0.1:0"}, nil
}

func configureDesktop(data, logPath string) error {
	dsn := url.URL{
		Scheme:   "file",
		Path:     filepath.Join(data, "catalog.db"),
		RawQuery: "_journal_mode=WAL&_busy_timeout=5000&_foreign_keys=on",
	}
	var paginationKey [32]byte
	rand.Read(paginationKey[:])
	settings, err := json.Marshal(map[string]any{
		"db": map[string]string{
			"driver": "sqlite",
			"dsn":    dsn.String(),
		},
		"pagination": map[string]string{"encodedKey": base64.StdEncoding.EncodeToString(paginationKey[:])},
		"logs": map[string]any{
			"level":  "info",
			"output": "file",
			"file":   map[string]string{"path": logPath},
		},
	})
	if err != nil {
		return err
	}

	if err := config.InitDefault(config.WithWatcherDisabled(), config.WithSource(memory.NewSource(memory.WithJSON(settings)))); err != nil {
		return err
	}
	return logs.NewConfig()
}

func serve(ctx context.Context, cfg nserver.Config) (err error) {
	bundle, fromImage, err := desktopImageBundle()
	if err != nil {
		mygo.App.WhenReady(func() {
			mygo.Dialog.Error("skillhub 安装提示", err.Error())
			mygo.App.Quit()
		})
		return mygo.App.Run()
	}
	if fromImage {
		return runDesktopImageInstaller(ctx, bundle)
	}

	// Preserve existing desktop data and logs when the display name changes.
	configDir, err := os.UserConfigDir()
	if err != nil {
		return err
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}

	mygo.App.SetPath(mygo.PathUserData, filepath.Join(configDir, "skillhub"))
	mygo.App.SetPath(mygo.PathLogs, filepath.Join(home, "Library", "Logs", "skillhub"))
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}

	logPath := "~/Library/Logs/skillhub/app.log"
	running, logsConfigured := false, false
	defer func() {
		if err != nil && !running {
			mygo.App.WhenReady(func() {
				showDesktopStartupError(err, logPath)
			})
			err = errors.Join(err, mygo.App.Run())
		}
		if logsConfigured {
			logs.DefaultLogger().Close()
		}
	}()

	logDir, err := mygo.App.Path(mygo.PathLogs)
	if err != nil {
		return err
	}

	logPath = filepath.Join(logDir, "app.log")
	data, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		return err
	}

	if err := secureDesktopData(data); err != nil {
		return err
	}
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return err
	}
	if err := configureDesktop(data, logPath); err != nil {
		return err
	}

	logsConfigured = true

	paths := libraryPaths{
		snapshots: filepath.Join(data, "snapshots"),
		exports:   filepath.Join(data, "exports"),
		uploads:   filepath.Join(data, "uploads"),
	}
	if err := paths.prepare(); err != nil {
		return err
	}

	deps, err := newInfra()
	if err != nil {
		return err
	}
	if provider, ok := deps.DB.(*db.DB); ok {
		provider.DB.Logger = gormlogger.New(
			log.New(os.Stderr, "", log.LstdFlags),
			gormlogger.Config{
				LogLevel:             gormlogger.Warn,
				ParameterizedQueries: true,
			},
		)
	}
	defer func() {
		err = errors.Join(err, deps.close())
	}()

	var window atomic.Pointer[mygo.Window]
	pickDirectory := func(ctx context.Context) (string, error) {
		if err := ctx.Err(); err != nil {
			return "", err
		}

		paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
			Parent:    window.Load(),
			Title:     "选择文件夹",
			Directory: true,
		})
		if err != nil || len(paths) == 0 {
			return "", err
		}
		return paths[0], nil
	}

	service, closeLibrary, err := buildServer(ctx, deps, paths, pickDirectory)
	if err != nil {
		return err
	}
	defer closeLibrary()

	assets, err := fs.Sub(desktopAssets, "desktop-assets")
	if err != nil {
		return err
	}

	listener, err := net.Listen("tcp4", cfg.HttpAddr)
	if err != nil {
		return err
	}
	defer listener.Close()

	host := listener.Addr().String()
	logs.Infow("desktop HTTP listening", "address", host)
	origin := "http://" + host
	launchPath := "/__launch/" + rand.Text()
	tracer := noop.NewTracerProvider().Tracer("skillhub-desktop")
	endpoints := middleware.WrapEndpoints(endpoint.NewEndpoints(service), middleware.DefaultOptions(tracer))
	api := skillhttp.NewHandler(endpoints, tracer, gokitmetrics.Disabled().HTTPMiddleware)
	server := &http.Server{
		Handler:           desktopHandler(host, launchPath, rand.Text(), assets, api),
		ReadHeaderTimeout: 5 * time.Second,
	}
	stopped := make(chan error, 1)
	go func() {
		stopped <- server.Serve(listener)
	}()

	mygo.App.OnSecondInstance(func(_ []string, _ string) {
		if win := window.Load(); win != nil {
			win.Restore()
			win.Focus()
		}
	})
	var startupErr error
	mygo.App.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{
			Title:     "skillhub",
			Width:     1200,
			Height:    800,
			MinWidth:  720,
			MinHeight: 520,
			StateKey:  "library",
			URL:       "about:blank",
		})
		window.Store(win)
		attachDesktopNavigation(win, origin)

		loading := true
		fail := func(err error) {
			loading = false
			startupErr = err
			showDesktopStartupError(err, logPath)
		}

		page := win.Page()
		page.OnDidFinishLoad(func() {
			if strings.HasPrefix(page.URL(), origin+"/") {
				loading = false
			}
		})
		page.OnDidFailLoad(func(err *mygo.LoadError) {
			if loading && err.Code != -999 && strings.HasPrefix(err.URL, origin+"/") {
				fail(errors.New(err.Description))
			}
		})
		if err := page.LoadURL(origin + launchPath); err != nil {
			fail(err)
		}
	})
	stop := context.AfterFunc(ctx, mygo.App.Quit)
	defer stop()
	running = true
	runErr := mygo.App.Run()
	err = errors.Join(runErr, startupErr)

	deadline, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if shutdownErr := server.Shutdown(deadline); shutdownErr != nil {
		err = errors.Join(err, shutdownErr, server.Close())
	}
	if serveErr := <-stopped; !errors.Is(serveErr, http.ErrServerClosed) {
		err = errors.Join(err, serveErr)
	}
	return err
}

func runDesktopImageInstaller(ctx context.Context, bundle string) error {
	stop := context.AfterFunc(ctx, mygo.App.Quit)
	defer stop()

	mygo.App.WhenReady(func() {
		go func() {
			defer mygo.App.Quit()

			if err := installDesktopBundle(bundle, "/Applications", confirmDesktopReplace); err != nil {
				mygo.Dialog.Error("skillhub 安装提示", err.Error())
			}
		}()
	})
	return mygo.App.Run()
}

func confirmDesktopReplace(existingVersion, newVersion string) (bool, error) {
	message := "「应用程序」中已存在不同版本的 skillhub，是否替换为当前版本？"
	if existingVersion != "" && newVersion != "" && existingVersion != newVersion {
		message = fmt.Sprintf(
			"「应用程序」中已安装 skillhub（v%s），是否替换为 v%s？",
			strings.TrimPrefix(existingVersion, "v"),
			strings.TrimPrefix(newVersion, "v"),
		)
	}

	result, err := mygo.Dialog.Message(mygo.MessageOptions{
		Type:          mygo.MessageQuestion,
		Title:         "更新 skillhub",
		Message:       message,
		Detail:        "替换前会自动退出正在运行的旧版本，本地技能库数据不会丢失。",
		Buttons:       []string{"替换并打开", "取消"},
		DefaultButton: 0,
		CancelButton:  1,
	})
	if err != nil {
		return false, err
	}
	return result.Button == 0, nil
}

func showDesktopStartupError(err error, logPath string) {
	logs.Errorw("failed to start desktop", "error", err)
	mygo.Dialog.Error("skillhub 启动失败", err.Error()+"\n\n日志位置："+logPath)
	mygo.App.Quit()
}

func attachDesktopNavigation(win *mygo.Window, origin string) {
	openExternal := func(rawURL string) {
		u, err := url.Parse(rawURL)
		if err == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https") {
			go func() {
				if err := mygo.Shell.OpenExternal(rawURL); err != nil {
					logs.Warnw("failed to open external link", "error", err)
				}
			}()
		}
	}

	win.Page().OnWillNavigate(func(event *mygo.NavigateEvent) {
		if strings.HasPrefix(event.URL, origin+"/") || strings.HasPrefix(event.URL, "blob:"+origin+"/") {
			return
		}

		event.PreventDefault()
		if event.UserInitiated {
			openExternal(event.URL)
		}
	})
	win.Page().SetWindowOpenHandler(func(request mygo.WindowOpenRequest) *mygo.WindowOptions {
		if request.UserInitiated {
			openExternal(request.URL)
		}
		return nil
	})
}
