package service

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

type fakeSelfUpdater struct {
	enabled    bool
	release    *SelfUpdateRelease
	checkErr   error
	relaunched atomic.Bool
}

func (f *fakeSelfUpdater) Enabled() bool {
	return f.enabled
}

func (f *fakeSelfUpdater) Check(ctx context.Context) (*SelfUpdateRelease, error) {
	if f.checkErr != nil {
		return nil, f.checkErr
	}
	return f.release, nil
}

func (f *fakeSelfUpdater) Relaunch() {
	f.relaunched.Store(true)
}

func TestAppUpdateServiceCheckUpdateNewerVersion(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"tag_name": "v0.3.0",
			"html_url": "https://github.com/fino-apps/skillhub/releases/tag/v0.3.0",
			"body": "### 更新内容\n- 支持版本展示",
			"published_at": "2026-12-21T10:00:00Z",
			"assets": [
				{
					"name": "skillhub-v0.3.0-darwin-amd64.dmg",
					"browser_download_url": "https://example.com/skillhub-v0.3.0-darwin-amd64.dmg"
				},
				{
					"name": "skillhub-v0.3.0-darwin-arm64.dmg",
					"browser_download_url": "https://example.com/skillhub-v0.3.0-darwin-arm64.dmg"
				}
			]
		}`))
	}))
	defer server.Close()

	svc := NewAppUpdateService(AppUpdateServiceDeps{
		Info: AppInfo{
			Version:   "0.2.0",
			Platform:  "darwin",
			Arch:      "arm64",
			IsDesktop: true,
		},
		LatestAPIURL: server.URL,
		Now: func() time.Time {
			return time.Date(2026, 12, 21, 10, 30, 0, 0, time.UTC)
		},
	})

	res, err := svc.CheckUpdate(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !res.HasUpdate {
		t.Fatalf("expected HasUpdate=true, got false")
	}
	if res.LatestVersion != "0.3.0" {
		t.Fatalf("expected latest 0.3.0, got %q", res.LatestVersion)
	}
	if res.DownloadURL != "https://example.com/skillhub-v0.3.0-darwin-arm64.dmg" {
		t.Fatalf("unexpected download url: %q", res.DownloadURL)
	}
	if res.CheckedAt != "2026-12-21T10:30:00Z" {
		t.Fatalf("unexpected checked_at: %q", res.CheckedAt)
	}
}

func TestSelectReleaseDownloadURLWindowsAMD64(t *testing.T) {
	assets := []githubReleaseAsset{
		{
			Name:               "skillhub-v0.3.0-darwin-amd64.dmg",
			BrowserDownloadURL: "https://example.com/skillhub-v0.3.0-darwin-amd64.dmg",
		},
		{
			Name:               "skillhub-v0.3.0-windows-amd64.exe",
			BrowserDownloadURL: "https://example.com/skillhub-v0.3.0-windows-amd64.exe",
		},
	}

	got := selectReleaseDownloadURL(assets, "windows", "amd64")
	if got != "https://example.com/skillhub-v0.3.0-windows-amd64.exe" {
		t.Fatalf("unexpected windows download url: %q", got)
	}
	if got := selectReleaseDownloadURL(assets, "windows", "arm64"); got != "" {
		t.Fatalf("expected empty url for missing windows arm64 asset, got %q", got)
	}
}

func TestAppUpdateServiceCheckUpdateUpToDateAndDev(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"tag_name":"v0.2.0","html_url":"https://github.com/fino-apps/skillhub/releases/tag/v0.2.0"}`))
	}))
	defer server.Close()

	same := NewAppUpdateService(AppUpdateServiceDeps{
		Info:         AppInfo{Version: "v0.2.0", Platform: "darwin", Arch: "amd64"},
		LatestAPIURL: server.URL,
	})
	res, err := same.CheckUpdate(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if res.HasUpdate {
		t.Fatalf("expected HasUpdate=false for same version")
	}

	dev := NewAppUpdateService(AppUpdateServiceDeps{
		Info:         AppInfo{Version: "dev", Platform: "darwin", Arch: "amd64"},
		LatestAPIURL: server.URL,
	})
	devRes, err := dev.CheckUpdate(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if devRes.HasUpdate {
		t.Fatalf("expected HasUpdate=false for dev version")
	}
	if devRes.LatestVersion != "0.2.0" {
		t.Fatalf("expected latest 0.2.0 for dev build, got %q", devRes.LatestVersion)
	}
}

func TestAppUpdateServiceCheckUpdateRateLimitAndNotFound(t *testing.T) {
	rateLimited := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
	}))
	defer rateLimited.Close()

	svc := NewAppUpdateService(AppUpdateServiceDeps{
		Info:         AppInfo{Version: "0.2.0"},
		LatestAPIURL: rateLimited.URL,
	})
	if _, err := svc.CheckUpdate(context.Background()); !errors.Is(err, ErrUpdateRateLimited) {
		t.Fatalf("expected ErrUpdateRateLimited, got %v", err)
	}

	notFound := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer notFound.Close()

	nfSvc := NewAppUpdateService(AppUpdateServiceDeps{
		Info:         AppInfo{Version: "0.2.0"},
		LatestAPIURL: notFound.URL,
	})
	res, err := nfSvc.CheckUpdate(context.Background())
	if err != nil {
		t.Fatalf("unexpected error on 404: %v", err)
	}
	if res.HasUpdate {
		t.Fatalf("expected HasUpdate=false on 404")
	}
}

func TestAppUpdateServiceSelfUpdateFlow(t *testing.T) {
	updater := &fakeSelfUpdater{
		enabled: true,
		release: &SelfUpdateRelease{
			Version:     "0.3.0",
			Notes:       "支持一键更新",
			PublishedAt: "2026-12-21T10:00:00Z",
			Install: func(ctx context.Context, onProgress func(downloaded, total int64)) error {
				onProgress(50, 100)
				onProgress(100, 100)
				return nil
			},
		},
	}

	svc := NewAppUpdateService(AppUpdateServiceDeps{
		Info: AppInfo{
			Version:   "0.2.0",
			Platform:  "darwin",
			Arch:      "arm64",
			IsDesktop: true,
		},
		SelfUpdater: updater,
	})
	defer svc.Close()

	if !svc.Info().UpdateSupported {
		t.Fatalf("expected UpdateSupported=true")
	}

	res, err := svc.CheckUpdate(context.Background())
	if err != nil {
		t.Fatalf("unexpected check error: %v", err)
	}
	if !res.HasUpdate || res.Mode != UpdateModeSelfUpdate {
		t.Fatalf("unexpected check result: %+v", res)
	}

	if _, err := svc.StartInstall(context.Background()); err != nil {
		t.Fatalf("unexpected install error: %v", err)
	}

	svc.wg.Wait()
	status := svc.Status()
	if status.State != UpdateStateReady || !status.CanRelaunch {
		t.Fatalf("expected ready status, got %+v", status)
	}

	if err := svc.Relaunch(); err != nil {
		t.Fatalf("unexpected relaunch error: %v", err)
	}
	if !updater.relaunched.Load() {
		t.Fatalf("expected updater.Relaunch to be called")
	}
}

func TestAppUpdateServiceSelfUpdateUnsupported(t *testing.T) {
	svc := NewAppUpdateService(AppUpdateServiceDeps{
		Info: AppInfo{Version: "0.2.0"},
	})
	if _, err := svc.StartInstall(context.Background()); !errors.Is(err, ErrSelfUpdateUnsupported) {
		t.Fatalf("expected ErrSelfUpdateUnsupported, got %v", err)
	}
	if err := svc.Relaunch(); !errors.Is(err, ErrSelfUpdateUnsupported) {
		t.Fatalf("expected ErrSelfUpdateUnsupported, got %v", err)
	}
}

func TestAppUpdateServiceSelfUpdateManifestNotFoundFallback(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"tag_name": "v0.2.0",
			"html_url": "https://github.com/fino-apps/skillhub/releases/tag/v0.2.0"
		}`))
	}))
	defer server.Close()

	svc := NewAppUpdateService(AppUpdateServiceDeps{
		Info: AppInfo{
			Version:   "0.2.0",
			Platform:  "darwin",
			Arch:      "amd64",
			IsDesktop: true,
		},
		LatestAPIURL: server.URL,
		SelfUpdater: &fakeSelfUpdater{
			enabled:  true,
			checkErr: errors.New("mygo: checking for updates: GET https://example.com/update-darwin-amd64.json: 404 Not Found"),
		},
	})

	res, err := svc.CheckUpdate(context.Background())
	if err != nil {
		t.Fatalf("expected fallback to succeed, got error: %v", err)
	}
	if res.Mode != UpdateModeManual {
		t.Fatalf("expected manual fallback mode, got %q", res.Mode)
	}
	if res.HasUpdate {
		t.Fatalf("expected HasUpdate=false for same version")
	}
	if res.LatestVersion != "0.2.0" {
		t.Fatalf("expected latest 0.2.0, got %q", res.LatestVersion)
	}
}
