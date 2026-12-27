package netproxy

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/http/httpproxy"
)

const (
	ModeSystem = "system"
	ModeManual = "manual"
	ModeOff    = "off"

	DefaultNoProxy = "localhost,127.0.0.1,::1"
)

var (
	ErrInvalidMode            = errors.New("代理模式无效，仅支持 system、manual 或 off")
	ErrInvalidProxyURL        = errors.New("代理地址无效，请使用 http://、https:// 或 socks5://")
	ErrInvalidNoProxy         = errors.New("绕过地址包含非法字符")
	ErrInvalidGitHubMirrorURL = errors.New("GitHub 镜像地址无效，仅支持不含认证信息与查询参数的 https:// 地址")
)

// Config 描述网络代理配置。
type Config struct {
	Mode                string
	ProxyURL            string
	NoProxy             string
	ApplyToSubprocesses bool
	GitHubMirrorURL     string
}

// DefaultConfig 返回默认代理配置。
func DefaultConfig() Config {
	return Config{
		Mode:                ModeSystem,
		NoProxy:             DefaultNoProxy,
		ApplyToSubprocesses: true,
	}
}

// NormalizeConfig 校验并规范化代理配置。
func NormalizeConfig(cfg Config) (Config, error) {
	mode := strings.ToLower(strings.TrimSpace(cfg.Mode))
	if mode == "" {
		mode = ModeSystem
	}

	switch mode {
	case ModeSystem, ModeManual, ModeOff:
	default:
		return Config{}, ErrInvalidMode
	}

	if hasControlChars(cfg.ProxyURL) {
		return Config{}, ErrInvalidProxyURL
	}
	if hasControlChars(cfg.NoProxy) {
		return Config{}, ErrInvalidNoProxy
	}

	proxyURL := strings.TrimSpace(cfg.ProxyURL)
	noProxy := strings.TrimSpace(cfg.NoProxy)
	mirrorURL := strings.TrimRight(strings.TrimSpace(cfg.GitHubMirrorURL), "/")

	if proxyURL != "" || mode == ModeManual {
		if err := validateProxyURL(proxyURL); err != nil {
			return Config{}, err
		}
	}
	if mirrorURL != "" {
		if err := validateGitHubMirrorURL(mirrorURL); err != nil {
			return Config{}, err
		}
	}

	return Config{
		Mode:                mode,
		ProxyURL:            proxyURL,
		NoProxy:             noProxy,
		ApplyToSubprocesses: cfg.ApplyToSubprocesses,
		GitHubMirrorURL:     mirrorURL,
	}, nil
}

// ApplyGitHubMirror 在配置了镜像前缀时重写 https://github.com/ 请求地址。
// 原始仓库地址保持不变，避免污染来源标识与数据库去重键。
func ApplyGitHubMirror(rawURL, mirrorURL string) string {
	mirror := strings.TrimRight(strings.TrimSpace(mirrorURL), "/")
	if mirror == "" {
		return rawURL
	}

	if !strings.HasPrefix(strings.ToLower(rawURL), "https://github.com/") && !strings.EqualFold(rawURL, "https://github.com") {
		return rawURL
	}
	return mirror + "/" + rawURL
}

// MaskProxyURL 隐藏代理地址中的密码部分，用于安全返回给前端。
func MaskProxyURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}

	parsed, err := url.Parse(trimmed)
	if err != nil {
		return trimmed
	}
	return parsed.Redacted()
}

// MergeMaskedProxyURL 在前端未修改脱敏密码时保留原有完整代理地址。
func MergeMaskedProxyURL(incoming, existing string) string {
	trimmed := strings.TrimSpace(incoming)
	if trimmed == "" || existing == "" {
		return trimmed
	}

	if trimmed == MaskProxyURL(existing) {
		return existing
	}
	return trimmed
}

// Manager 维护可热更新的 HTTP Transport 与子进程代理环境变量。
type Manager struct {
	mu        sync.RWMutex
	cfg       Config
	transport *http.Transport
}

// NewManager 创建代理管理器。
func NewManager(initial Config) (*Manager, error) {
	normalized, err := NormalizeConfig(initial)
	if err != nil {
		return nil, err
	}

	transport, err := buildTransport(normalized)
	if err != nil {
		return nil, err
	}

	return &Manager{
		cfg:       normalized,
		transport: transport,
	}, nil
}

// Apply 校验并热更新代理配置，同时关闭旧连接池的空闲连接。
func (m *Manager) Apply(cfg Config) error {
	normalized, err := NormalizeConfig(cfg)
	if err != nil {
		return err
	}

	next, err := buildTransport(normalized)
	if err != nil {
		return err
	}

	m.mu.Lock()
	previous := m.transport
	m.cfg = normalized
	m.transport = next
	m.mu.Unlock()

	if previous != nil {
		previous.CloseIdleConnections()
	}
	return nil
}

// Config 返回当前生效的配置快照。
func (m *Manager) Config() Config {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.cfg
}

// RoundTrip 实现 http.RoundTripper，使共享 Client 自动感知最新代理配置。
func (m *Manager) RoundTrip(req *http.Request) (*http.Response, error) {
	m.mu.RLock()
	tr := m.transport
	m.mu.RUnlock()

	return tr.RoundTrip(req)
}

// NewClient 返回使用当前 Manager 作为 Transport 的 HTTP 客户端。
func (m *Manager) NewClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: m,
	}
}

// Env 返回注入代理变量后的环境变量切片（适用于 git 等网络工具）。
func (m *Manager) Env(base []string) []string {
	cfg := m.Config()
	return applyProxyEnv(base, cfg)
}

// EnvForSubprocess 在启用子进程代理时注入代理变量，否则原样返回。
func (m *Manager) EnvForSubprocess(base []string) []string {
	cfg := m.Config()
	if !cfg.ApplyToSubprocesses {
		return base
	}
	return applyProxyEnv(base, cfg)
}

// TestConnection 使用给定配置向目标地址发起一次探测请求并返回耗时。
func TestConnection(ctx context.Context, cfg Config, targetURL string) (time.Duration, error) {
	normalized, err := NormalizeConfig(cfg)
	if err != nil {
		return 0, err
	}

	tr, err := buildTransport(normalized)
	if err != nil {
		return 0, err
	}
	defer tr.CloseIdleConnections()

	client := &http.Client{
		Timeout:   10 * time.Second,
		Transport: tr,
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodHead, targetURL, nil)
	if err != nil {
		return 0, err
	}

	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	_ = resp.Body.Close()

	if resp.StatusCode == http.StatusMethodNotAllowed {
		getReq, getErr := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
		if getErr != nil {
			return 0, getErr
		}

		start = time.Now()
		getResp, getErr := client.Do(getReq)
		if getErr != nil {
			return 0, getErr
		}
		_ = getResp.Body.Close()
		resp = getResp
	}

	if resp.StatusCode >= 400 {
		return 0, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return time.Since(start), nil
}

func validateGitHubMirrorURL(raw string) error {
	if raw == "" || hasControlChars(raw) {
		return ErrInvalidGitHubMirrorURL
	}

	parsed, err := url.Parse(raw)
	if err != nil || !strings.EqualFold(parsed.Scheme, "https") || parsed.Host == "" || parsed.Hostname() == "" ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return ErrInvalidGitHubMirrorURL
	}
	return nil
}

func validateProxyURL(raw string) error {
	if raw == "" || hasControlChars(raw) {
		return ErrInvalidProxyURL
	}

	parsed, err := url.Parse(raw)
	if err != nil {
		return ErrInvalidProxyURL
	}

	switch strings.ToLower(parsed.Scheme) {
	case "http", "https", "socks5", "socks5h":
	default:
		return ErrInvalidProxyURL
	}

	if parsed.Host == "" || parsed.Hostname() == "" {
		return ErrInvalidProxyURL
	}
	if port := parsed.Port(); port != "" {
		if _, err := net.LookupPort("tcp", port); err != nil {
			return ErrInvalidProxyURL
		}
	}
	return nil
}

func hasControlChars(value string) bool {
	return strings.ContainsAny(value, "\r\n\x00")
}

func buildTransport(cfg Config) (*http.Transport, error) {
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		base = &http.Transport{}
	}
	tr := base.Clone()

	switch cfg.Mode {
	case ModeSystem:
		tr.Proxy = http.ProxyFromEnvironment
	case ModeOff:
		tr.Proxy = nil
	case ModeManual:
		proxyCfg := &httpproxy.Config{
			HTTPProxy:  cfg.ProxyURL,
			HTTPSProxy: cfg.ProxyURL,
			NoProxy:    cfg.NoProxy,
		}
		proxyFunc := proxyCfg.ProxyFunc()
		tr.Proxy = func(req *http.Request) (*url.URL, error) {
			if isLoopbackHost(req.URL.Hostname()) {
				return nil, nil
			}
			return proxyFunc(req.URL)
		}
	default:
		return nil, ErrInvalidMode
	}

	return tr, nil
}

func applyProxyEnv(base []string, cfg Config) []string {
	if cfg.Mode == ModeSystem {
		return base
	}

	filtered := make([]string, 0, len(base)+8)
	for _, entry := range base {
		if isProxyEnvKey(entry) {
			continue
		}
		filtered = append(filtered, entry)
	}

	if cfg.Mode == ModeOff {
		return filtered
	}

	envProxyURL := subprocessProxyURL(cfg.ProxyURL)
	filtered = append(
		filtered,
		"HTTP_PROXY="+envProxyURL,
		"HTTPS_PROXY="+envProxyURL,
		"ALL_PROXY="+envProxyURL,
		"http_proxy="+envProxyURL,
		"https_proxy="+envProxyURL,
		"all_proxy="+envProxyURL,
	)
	if cfg.NoProxy != "" {
		filtered = append(
			filtered,
			"NO_PROXY="+cfg.NoProxy,
			"no_proxy="+cfg.NoProxy,
		)
	}
	return filtered
}

func isProxyEnvKey(entry string) bool {
	key, _, ok := strings.Cut(entry, "=")
	if !ok {
		return false
	}

	switch strings.ToUpper(key) {
	case "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY":
		return true
	default:
		return false
	}
}

func isLoopbackHost(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// subprocessProxyURL 将 socks5:// 转为 socks5h://，使 git/curl 等子进程通过代理远程解析 DNS。
func subprocessProxyURL(raw string) string {
	if strings.HasPrefix(strings.ToLower(raw), "socks5://") {
		return "socks5h://" + raw[len("socks5://"):]
	}
	return raw
}
