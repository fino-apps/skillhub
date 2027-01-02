//go:build (darwin || windows) && skillhub_desktop

package main

import (
	"context"
	"crypto/rand"
	"embed"
	"errors"
	"fmt"
	"io/fs"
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
	skillhubi18n "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/i18n"
	"github.com/fino-io/finokit/logs"
	gokitmetrics "github.com/fino-io/gokit/metrics"
	nserver "github.com/fino-io/gokit/server"
	"go.opentelemetry.io/otel/trace/noop"
)

const (
	desktopMode        = true
	defaultDesktopAddr = "127.0.0.1:31200"
)

//go:embed all:desktop-assets
var desktopAssets embed.FS

func loadConfig() (nserver.Config, error) {
	return nserver.Config{HttpAddr: defaultDesktopAddr}, nil
}

func listenDesktop(preferredAddr string) (net.Listener, error) {
	addr := strings.TrimSpace(preferredAddr)
	if addr == "" {
		addr = defaultDesktopAddr
	}
	if listener, err := net.Listen("tcp4", addr); err == nil {
		return listener, nil
	} else {
		logs.Warnw("preferred desktop port unavailable, falling back to ephemeral port", "address", addr, "error", err)
	}

	return net.Listen("tcp4", "127.0.0.1:0")
}

func serve(ctx context.Context, cfg nserver.Config) (err error) {
	bundle, fromImage, err := desktopImageBundle()
	if err != nil {
		mygo.App.WhenReady(func() {
			mygo.Dialog.Error("skillhub Installation", err.Error())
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

	dataDir := filepath.Join(configDir, "skillhub")
	defaultLogDir, logPath, err := desktopLogDir(dataDir)
	if err != nil {
		return err
	}

	mygo.App.SetPath(mygo.PathUserData, dataDir)
	mygo.App.SetPath(mygo.PathLogs, defaultLogDir)
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}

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

	tracer := noop.NewTracerProvider().Tracer("skillhub-desktop")
	deps, err := newInfra(tracer, gokitmetrics.Disabled())
	if err != nil {
		return err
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
			Title:     "Select Folder",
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

	listener, err := listenDesktop(cfg.HttpAddr)
	if err != nil {
		return err
	}
	defer listener.Close()

	host := listener.Addr().String()
	logs.Infow("desktop HTTP listening", "address", host)
	origin := "http://" + host
	launchPath := "/__launch/" + rand.Text()
	skillhttp.SetErrorMessageResolver(skillhubi18n.ResolveErrorMessage)
	endpoints := middleware.WrapEndpoints(endpoint.NewEndpoints(service), middleware.DefaultOptions(tracer))
	api := skillhttp.NewHandler(endpoints, tracer, gokitmetrics.Disabled().HTTPMiddleware, nil)
	server := &http.Server{
		Handler:           desktopHandler(host, launchPath, rand.Text(), assets, api, setDesktopTheme),
		ReadHeaderTimeout: 5 * time.Second,
	}
	stopped := make(chan error, 1)
	go func() {
		stopped <- server.Serve(listener)
	}()

	resumeCtx, stopResumeWork := context.WithCancel(ctx)
	defer stopResumeWork()
	var suspendedAt atomic.Int64
	stopSuspend := mygo.Power.OnSuspend(func() {
		suspendedAt.Store(time.Now().UnixMilli())
	})
	defer stopSuspend()

	var resumeRunning atomic.Bool
	stopResume := mygo.Power.OnResume(func() {
		win := window.Load()
		if win == nil || !resumeRunning.CompareAndSwap(false, true) {
			return
		}

		script := fmt.Sprintf(`window.dispatchEvent(new CustomEvent("skillhub:resume", {detail: %d}))`, suspendedAt.Swap(0))
		go func() {
			defer resumeRunning.Store(false)
			retryResumeNotification(resumeCtx, time.Second, func(ctx context.Context) error {
				if win.IsDestroyed() {
					return context.Canceled
				}
				attemptCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
				defer cancel()
				_, err := win.Page().EvalContext(attemptCtx, script)
				return err
			})
		}()
	})
	defer stopResume()

	mygo.App.OnSecondInstance(func(_ []string, _ string) {
		if win := window.Load(); win != nil {
			win.Restore()
			win.Focus()
		}
	})
	var startupErr error
	mygo.App.WhenReady(func() {
		win := mygo.NewWindow(mygo.WindowOptions{
			Title:                "skillhub",
			Width:                1200,
			Height:               800,
			MinWidth:             720,
			MinHeight:            520,
			TitleBarStyle:        mygo.TitleBarHiddenInset,
			TrafficLightPosition: &mygo.Point{X: 16, Y: 16},
			BackgroundColor:      "light-dark(#ffffff, #181818)",
			StateKey:             "library",
			URL:                  "about:blank",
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

func setDesktopTheme(theme string) {
	switch theme {
	case "light":
		mygo.Theme.SetSource(mygo.ThemeLight)
	case "dark":
		mygo.Theme.SetSource(mygo.ThemeDark)
	}
}

func showDesktopStartupError(err error, logPath string) {
	logs.Errorw("failed to start desktop", "error", err)
	mygo.Dialog.Error("Failed to Start skillhub", err.Error()+"\n\nLog file: "+logPath)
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
