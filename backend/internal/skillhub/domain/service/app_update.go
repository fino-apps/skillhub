package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	defaultReleasesURL    = "https://github.com/fino-apps/skillhub/releases"
	defaultLatestAPIURL   = "https://api.github.com/repos/fino-apps/skillhub/releases/latest"
	maxReleasePayloadSize = 1 << 20
	appUpdateCheckTimeout = 15 * time.Second

	UpdateModeManual     = "manual"
	UpdateModeSelfUpdate = "self_update"

	UpdateStateIdle        = "idle"
	UpdateStateChecking    = "checking"
	UpdateStateDownloading = "downloading"
	UpdateStateReady       = "ready"
	UpdateStateFailed      = "failed"
)

var (
	// ErrUpdateCheckFailed 表示检查应用更新失败。
	ErrUpdateCheckFailed = errors.New("检查更新失败")
	// ErrUpdateRateLimited 表示 GitHub API 触发匿名限流。
	ErrUpdateRateLimited = errors.New("GitHub API 请求频率超限，请稍后再试")
	// ErrSelfUpdateUnsupported 表示当前运行环境不支持应用内一键更新。
	ErrSelfUpdateUnsupported = errors.New("当前构建不支持应用内自动更新，请前往 Release 页面下载安装包")
	// ErrNoPendingUpdate 表示当前没有待安装的新版本。
	ErrNoPendingUpdate = errors.New("当前没有可安装的更新")
	// ErrUpdateNotReady 表示更新尚未完成下载与校验，不能重启。
	ErrUpdateNotReady = errors.New("更新尚未准备就绪")
)

// AppInfo 描述当前运行的应用版本与环境信息。
type AppInfo struct {
	Version         string
	GitHash         string
	BuildTime       string
	Platform        string
	Arch            string
	IsDesktop       bool
	UpdateSupported bool
	ReleasesURL     string
}

// AppUpdateCheckResult 描述一次应用更新检查的结果。
type AppUpdateCheckResult struct {
	CurrentVersion string
	LatestVersion  string
	HasUpdate      bool
	ReleaseURL     string
	DownloadURL    string
	ReleaseNotes   string
	PublishedAt    string
	CheckedAt      string
	Mode           string
}

// AppUpdateStatus 描述应用内更新下载与安装进度。
type AppUpdateStatus struct {
	State           string
	Version         string
	DownloadedBytes int64
	TotalBytes      int64
	Error           string
	CanRelaunch     bool
}

// SelfUpdateRelease 描述一次可由底层更新器安装的版本。
type SelfUpdateRelease struct {
	Version     string
	Notes       string
	PublishedAt string
	Install     func(ctx context.Context, onProgress func(downloaded, total int64)) error
}

// SelfUpdater 抽象桌面端自我更新能力（例如 MyGo 内置的 Ed25519 签名更新器）。
type SelfUpdater interface {
	Enabled() bool
	Check(ctx context.Context) (*SelfUpdateRelease, error)
	Relaunch()
}

// AppUpdateServiceDeps 配置应用版本与更新检查服务。
type AppUpdateServiceDeps struct {
	Info         AppInfo
	Transport    http.RoundTripper
	LatestAPIURL string
	Now          func() time.Time
	SelfUpdater  SelfUpdater
}

// AppUpdateService 提供应用版本信息、更新检查以及桌面端一键更新能力。
type AppUpdateService struct {
	info         AppInfo
	client       *http.Client
	latestAPIURL string
	now          func() time.Time
	selfUpdater  SelfUpdater

	mu            sync.Mutex
	status        AppUpdateStatus
	pending       *SelfUpdateRelease
	installCancel context.CancelFunc
	wg            sync.WaitGroup
}

type githubReleasePayload struct {
	TagName     string               `json:"tag_name"`
	HTMLURL     string               `json:"html_url"`
	Body        string               `json:"body"`
	PublishedAt string               `json:"published_at"`
	Assets      []githubReleaseAsset `json:"assets"`
}

type githubReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
}

// NewAppUpdateService 创建应用版本与更新检查服务。
func NewAppUpdateService(deps AppUpdateServiceDeps) *AppUpdateService {
	info := deps.Info
	info.Version = normalizeVersion(info.Version)
	if info.Platform == "" {
		info.Platform = runtime.GOOS
	}
	if info.Arch == "" {
		info.Arch = runtime.GOARCH
	}
	if info.ReleasesURL == "" {
		info.ReleasesURL = defaultReleasesURL
	}
	if deps.SelfUpdater != nil && deps.SelfUpdater.Enabled() {
		info.UpdateSupported = true
	}

	latestAPIURL := strings.TrimSpace(deps.LatestAPIURL)
	if latestAPIURL == "" {
		latestAPIURL = defaultLatestAPIURL
	}

	now := deps.Now
	if now == nil {
		now = time.Now
	}

	client := &http.Client{
		Transport: deps.Transport,
		Timeout:   appUpdateCheckTimeout,
	}

	return &AppUpdateService{
		info:         info,
		client:       client,
		latestAPIURL: latestAPIURL,
		now:          now,
		selfUpdater:  deps.SelfUpdater,
		status: AppUpdateStatus{
			State: UpdateStateIdle,
		},
	}
}

// Close 取消进行中的更新安装任务并等待退出。
func (s *AppUpdateService) Close() {
	if s == nil {
		return
	}
	s.mu.Lock()
	cancel := s.installCancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	s.wg.Wait()
}

// Info 返回当前应用版本与运行环境信息。
func (s *AppUpdateService) Info() AppInfo {
	if s == nil {
		return AppInfo{
			Version:     "dev",
			Platform:    runtime.GOOS,
			Arch:        runtime.GOARCH,
			ReleasesURL: defaultReleasesURL,
		}
	}

	info := s.info
	if s.selfUpdater != nil {
		info.UpdateSupported = s.selfUpdater.Enabled()
	}
	return info
}

// Status 返回当前应用内更新状态与下载进度。
func (s *AppUpdateService) Status() AppUpdateStatus {
	if s == nil {
		return AppUpdateStatus{State: UpdateStateIdle}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status
}

func (s *AppUpdateService) selfUpdateEnabled() bool {
	return s != nil && s.selfUpdater != nil && s.selfUpdater.Enabled()
}

// CheckUpdate 检查新版本；桌面版启用签名更新时优先走 SelfUpdater，否则回退 GitHub Release API。
func (s *AppUpdateService) CheckUpdate(ctx context.Context) (AppUpdateCheckResult, error) {
	if s.selfUpdateEnabled() {
		return s.checkSelfUpdate(ctx)
	}
	return s.checkGitHubRelease(ctx)
}

func (s *AppUpdateService) checkSelfUpdate(ctx context.Context) (AppUpdateCheckResult, error) {
	info := s.Info()
	checkedAt := s.now().UTC().Format(time.RFC3339)

	release, err := s.selfUpdater.Check(ctx)
	if err != nil {
		if isUpdateManifestNotFound(err) {
			return s.checkGitHubRelease(ctx)
		}
		return AppUpdateCheckResult{}, fmt.Errorf("%w: %w", ErrUpdateCheckFailed, err)
	}

	if release == nil {
		s.mu.Lock()
		if s.status.State != UpdateStateDownloading && s.status.State != UpdateStateReady {
			s.pending = nil
		}
		s.mu.Unlock()

		return AppUpdateCheckResult{
			CurrentVersion: info.Version,
			LatestVersion:  info.Version,
			HasUpdate:      false,
			ReleaseURL:     info.ReleasesURL,
			CheckedAt:      checkedAt,
			Mode:           UpdateModeSelfUpdate,
		}, nil
	}

	latestVersion := normalizeVersion(release.Version)
	releaseURL := fmt.Sprintf("%s/tag/v%s", strings.TrimRight(info.ReleasesURL, "/"), latestVersion)

	s.mu.Lock()
	if s.status.State != UpdateStateDownloading {
		s.pending = release
	}
	s.mu.Unlock()

	return AppUpdateCheckResult{
		CurrentVersion: info.Version,
		LatestVersion:  latestVersion,
		HasUpdate:      true,
		ReleaseURL:     releaseURL,
		DownloadURL:    releaseURL,
		ReleaseNotes:   strings.TrimSpace(release.Notes),
		PublishedAt:    strings.TrimSpace(release.PublishedAt),
		CheckedAt:      checkedAt,
		Mode:           UpdateModeSelfUpdate,
	}, nil
}

// StartInstall 在后台启动应用内下载、校验签名与替换安装。
func (s *AppUpdateService) StartInstall(ctx context.Context) (AppUpdateStatus, error) {
	if !s.selfUpdateEnabled() {
		return AppUpdateStatus{}, ErrSelfUpdateUnsupported
	}

	s.mu.Lock()
	if s.status.State == UpdateStateChecking || s.status.State == UpdateStateDownloading || s.status.State == UpdateStateReady {
		status := s.status
		s.mu.Unlock()
		return status, nil
	}

	pending := s.pending
	if pending == nil {
		s.status = AppUpdateStatus{
			State: UpdateStateChecking,
		}
		s.mu.Unlock()

		checked, err := s.selfUpdater.Check(ctx)
		if err != nil {
			s.mu.Lock()
			s.status = AppUpdateStatus{
				State: UpdateStateFailed,
				Error: err.Error(),
			}
			status := s.status
			s.mu.Unlock()
			return status, fmt.Errorf("%w: %w", ErrUpdateCheckFailed, err)
		}
		if checked == nil {
			s.mu.Lock()
			s.status = AppUpdateStatus{
				State: UpdateStateIdle,
			}
			s.mu.Unlock()
			return AppUpdateStatus{}, ErrNoPendingUpdate
		}

		pending = checked
		s.mu.Lock()
		s.pending = pending
	}

	installCtx, cancel := context.WithCancel(context.Background())
	s.installCancel = cancel
	s.status = AppUpdateStatus{
		State:   UpdateStateDownloading,
		Version: normalizeVersion(pending.Version),
	}
	initial := s.status
	s.wg.Add(1)
	s.mu.Unlock()

	go s.runInstall(installCtx, pending)
	return initial, nil
}

func (s *AppUpdateService) runInstall(ctx context.Context, release *SelfUpdateRelease) {
	defer s.wg.Done()

	version := normalizeVersion(release.Version)
	err := release.Install(ctx, func(downloaded, total int64) {
		s.mu.Lock()
		if s.status.State == UpdateStateDownloading {
			s.status.DownloadedBytes = downloaded
			s.status.TotalBytes = total
		}
		s.mu.Unlock()
	})

	s.mu.Lock()
	defer s.mu.Unlock()

	s.installCancel = nil
	if err != nil {
		s.status = AppUpdateStatus{
			State:   UpdateStateFailed,
			Version: version,
			Error:   err.Error(),
		}
		return
	}

	s.status = AppUpdateStatus{
		State:       UpdateStateReady,
		Version:     version,
		CanRelaunch: true,
	}
}

// Relaunch 在更新安装就绪后重启桌面应用以生效新版本。
func (s *AppUpdateService) Relaunch() error {
	if !s.selfUpdateEnabled() {
		return ErrSelfUpdateUnsupported
	}

	s.mu.Lock()
	ready := s.status.State == UpdateStateReady && s.status.CanRelaunch
	s.mu.Unlock()
	if !ready {
		return ErrUpdateNotReady
	}

	s.selfUpdater.Relaunch()
	return nil
}

func (s *AppUpdateService) checkGitHubRelease(ctx context.Context) (AppUpdateCheckResult, error) {
	info := s.Info()
	checkedAt := s.now().UTC().Format(time.RFC3339)

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.latestAPIURL, nil)
	if err != nil {
		return AppUpdateCheckResult{}, fmt.Errorf("%w: %w", ErrUpdateCheckFailed, err)
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "skillhub/"+info.Version)
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")

	resp, err := s.client.Do(req)
	if err != nil {
		return AppUpdateCheckResult{}, fmt.Errorf("%w: %w", ErrUpdateCheckFailed, err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode == http.StatusNotFound {
		return AppUpdateCheckResult{
			CurrentVersion: info.Version,
			ReleaseURL:     info.ReleasesURL,
			CheckedAt:      checkedAt,
			Mode:           UpdateModeManual,
		}, nil
	}
	if resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests {
		return AppUpdateCheckResult{}, ErrUpdateRateLimited
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return AppUpdateCheckResult{}, fmt.Errorf("%w: HTTP %d", ErrUpdateCheckFailed, resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxReleasePayloadSize))
	if err != nil {
		return AppUpdateCheckResult{}, fmt.Errorf("%w: %w", ErrUpdateCheckFailed, err)
	}

	var release githubReleasePayload
	if err := json.Unmarshal(body, &release); err != nil {
		return AppUpdateCheckResult{}, fmt.Errorf("%w: 无效的响应格式", ErrUpdateCheckFailed)
	}

	latestVersion := normalizeVersion(release.TagName)
	releaseURL := strings.TrimSpace(release.HTMLURL)
	if releaseURL == "" {
		releaseURL = info.ReleasesURL
	}
	downloadURL := selectReleaseDownloadURL(release.Assets, info.Platform, info.Arch)
	if downloadURL == "" {
		downloadURL = releaseURL
	}

	return AppUpdateCheckResult{
		CurrentVersion: info.Version,
		LatestVersion:  latestVersion,
		HasUpdate:      isNewerVersion(latestVersion, info.Version),
		ReleaseURL:     releaseURL,
		DownloadURL:    downloadURL,
		ReleaseNotes:   strings.TrimSpace(release.Body),
		PublishedAt:    strings.TrimSpace(release.PublishedAt),
		CheckedAt:      checkedAt,
		Mode:           UpdateModeManual,
	}, nil
}

func isUpdateManifestNotFound(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return strings.Contains(msg, "404 Not Found") || strings.Contains(msg, "status 404")
}

func normalizeVersion(raw string) string {
	trimmed := strings.TrimSpace(raw)
	trimmed = strings.TrimPrefix(trimmed, "v")
	trimmed = strings.TrimPrefix(trimmed, "V")
	if trimmed == "" {
		return "dev"
	}
	return trimmed
}

func isNewerVersion(candidate, current string) bool {
	cParts, cOK := parseSemverCore(candidate)
	if !cOK {
		return false
	}

	curParts, curOK := parseSemverCore(current)
	if !curOK {
		// 当前为 dev 等非语义化版本时，不强制弹窗提示更新，仍返回最新版本号供参考。
		return false
	}

	for i := range cParts {
		if cParts[i] != curParts[i] {
			return cParts[i] > curParts[i]
		}
	}
	return false
}

func parseSemverCore(raw string) ([3]int, bool) {
	var parts [3]int
	core := normalizeVersion(raw)
	if idx := strings.IndexAny(core, "-+"); idx >= 0 {
		core = core[:idx]
	}

	segments := strings.Split(core, ".")
	if len(segments) < 2 || len(segments) > 3 {
		return parts, false
	}

	for i, seg := range segments {
		n, err := strconv.Atoi(seg)
		if err != nil || n < 0 {
			return parts, false
		}
		parts[i] = n
	}
	return parts, true
}

func selectReleaseDownloadURL(assets []githubReleaseAsset, platform, arch string) string {
	var ext string
	switch platform {
	case "darwin":
		ext = ".dmg"
	case "windows":
		ext = ".exe"
	default:
		return ""
	}
	if arch == "" {
		return ""
	}

	suffix := fmt.Sprintf("-%s-%s%s", platform, arch, ext)
	fallbackSuffix := fmt.Sprintf("-%s%s", arch, ext)
	var fallback string
	for _, asset := range assets {
		url := strings.TrimSpace(asset.BrowserDownloadURL)
		if url == "" {
			continue
		}
		if strings.HasSuffix(asset.Name, suffix) {
			return url
		}
		if fallback == "" && strings.HasSuffix(asset.Name, fallbackSuffix) {
			fallback = url
		}
	}
	return fallback
}
