package netproxy

import (
	"context"
	"net/http"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNormalizeConfig(t *testing.T) {
	cfg, err := NormalizeConfig(Config{})
	require.NoError(t, err)
	require.Equal(t, ModeSystem, cfg.Mode)

	_, err = NormalizeConfig(Config{Mode: "invalid"})
	require.ErrorIs(t, err, ErrInvalidMode)

	_, err = NormalizeConfig(Config{Mode: ModeManual, ProxyURL: ""})
	require.ErrorIs(t, err, ErrInvalidProxyURL)

	_, err = NormalizeConfig(Config{Mode: ModeManual, ProxyURL: "ftp://127.0.0.1:7890"})
	require.ErrorIs(t, err, ErrInvalidProxyURL)

	_, err = NormalizeConfig(Config{Mode: ModeManual, ProxyURL: "http://127.0.0.1:7890\nFOO=bar"})
	require.ErrorIs(t, err, ErrInvalidProxyURL)

	_, err = NormalizeConfig(Config{Mode: ModeSystem, NoProxy: "localhost\r\n"})
	require.ErrorIs(t, err, ErrInvalidNoProxy)

	valid, err := NormalizeConfig(Config{
		Mode:                ModeManual,
		ProxyURL:            "socks5://user:secret@127.0.0.1:7891",
		NoProxy:             "localhost,127.0.0.1",
		ApplyToSubprocesses: true,
	})
	require.NoError(t, err)
	require.Equal(t, ModeManual, valid.Mode)
	require.Equal(t, "socks5://user:secret@127.0.0.1:7891", valid.ProxyURL)
}

func TestMaskAndMergeProxyURL(t *testing.T) {
	raw := "http://alice:s3cr3t@127.0.0.1:7890"
	masked := MaskProxyURL(raw)
	require.NotContains(t, masked, "s3cr3t")
	require.Contains(t, masked, "alice:")

	require.Equal(t, raw, MergeMaskedProxyURL(masked, raw))
	require.Equal(t, "http://bob:new@127.0.0.1:7890", MergeMaskedProxyURL("http://bob:new@127.0.0.1:7890", raw))
	require.Equal(t, "", MergeMaskedProxyURL("", raw))
}

func TestManagerEnv(t *testing.T) {
	base := []string{"PATH=/usr/bin", "HTTP_PROXY=http://old:8080", "no_proxy=old.local"}

	m, err := NewManager(Config{Mode: ModeSystem, ApplyToSubprocesses: true})
	require.NoError(t, err)
	require.Equal(t, base, m.Env(base))

	require.NoError(t, m.Apply(Config{
		Mode:                ModeManual,
		ProxyURL:            "http://127.0.0.1:7890",
		NoProxy:             "localhost,127.0.0.1",
		ApplyToSubprocesses: false,
	}))
	env := m.Env(base)
	require.Contains(t, env, "PATH=/usr/bin")
	require.NotContains(t, env, "HTTP_PROXY=http://old:8080")
	require.Contains(t, env, "HTTP_PROXY=http://127.0.0.1:7890")
	require.Contains(t, env, "HTTPS_PROXY=http://127.0.0.1:7890")
	require.Contains(t, env, "NO_PROXY=localhost,127.0.0.1")
	require.Equal(t, base, m.EnvForSubprocess(base))

	require.NoError(t, m.Apply(Config{Mode: ModeOff, ApplyToSubprocesses: true}))
	offEnv := m.Env(base)
	require.Equal(t, []string{"PATH=/usr/bin"}, offEnv)
	require.Equal(t, []string{"PATH=/usr/bin"}, m.EnvForSubprocess(base))

	require.NoError(t, m.Apply(Config{
		Mode:                ModeManual,
		ProxyURL:            "socks5://127.0.0.1:7891",
		ApplyToSubprocesses: true,
	}))
	socksEnv := m.Env(base)
	require.Contains(t, socksEnv, "HTTP_PROXY=socks5h://127.0.0.1:7891")
	require.Contains(t, socksEnv, "ALL_PROXY=socks5h://127.0.0.1:7891")
}

func TestManagerHotReloadAndRouting(t *testing.T) {
	m, err := NewManager(Config{Mode: ModeOff})
	require.NoError(t, err)

	req, err := http.NewRequestWithContext(context.Background(), http.MethodGet, "https://api.github.com/", nil)
	require.NoError(t, err)

	m.mu.RLock()
	offProxy := m.transport.Proxy
	m.mu.RUnlock()
	require.Nil(t, offProxy)

	require.NoError(t, m.Apply(Config{
		Mode:     ModeManual,
		ProxyURL: "http://127.0.0.1:7890",
		NoProxy:  "localhost,127.0.0.1,.internal.test",
	}))

	m.mu.RLock()
	manualProxy := m.transport.Proxy
	m.mu.RUnlock()
	require.NotNil(t, manualProxy)

	proxyTarget, err := manualProxy(req)
	require.NoError(t, err)
	require.NotNil(t, proxyTarget)
	require.Equal(t, "http://127.0.0.1:7890", proxyTarget.String())

	bypassReq, err := http.NewRequestWithContext(context.Background(), http.MethodGet, "http://svc.internal.test/ping", nil)
	require.NoError(t, err)
	bypassTarget, err := manualProxy(bypassReq)
	require.NoError(t, err)
	require.Nil(t, bypassTarget)

	localReq, err := http.NewRequestWithContext(context.Background(), http.MethodGet, "http://127.0.0.1:8080/mcp", nil)
	require.NoError(t, err)
	localTarget, err := manualProxy(localReq)
	require.NoError(t, err)
	require.Nil(t, localTarget)

	// Even when NoProxy is empty, loopback hosts must still bypass the proxy.
	require.NoError(t, m.Apply(Config{
		Mode:     ModeManual,
		ProxyURL: "http://127.0.0.1:7890",
		NoProxy:  "",
	}))
	m.mu.RLock()
	emptyNoProxy := m.transport.Proxy
	m.mu.RUnlock()
	loopbackTarget, err := emptyNoProxy(localReq)
	require.NoError(t, err)
	require.Nil(t, loopbackTarget)
}

func TestGitHubMirrorURL(t *testing.T) {
	_, err := NormalizeConfig(Config{
		Mode:            ModeSystem,
		GitHubMirrorURL: "http://mirror.example.com",
	})
	require.ErrorIs(t, err, ErrInvalidGitHubMirrorURL)

	_, err = NormalizeConfig(Config{
		Mode:            ModeSystem,
		GitHubMirrorURL: "https://user:pass@mirror.example.com",
	})
	require.ErrorIs(t, err, ErrInvalidGitHubMirrorURL)

	_, err = NormalizeConfig(Config{
		Mode:            ModeSystem,
		GitHubMirrorURL: "https://mirror.example.com?token=1",
	})
	require.ErrorIs(t, err, ErrInvalidGitHubMirrorURL)

	cfg, err := NormalizeConfig(Config{
		Mode:            ModeSystem,
		GitHubMirrorURL: "https://mirror.example.com/prefix/",
	})
	require.NoError(t, err)
	require.Equal(t, "https://mirror.example.com/prefix", cfg.GitHubMirrorURL)

	rawRepo := "https://github.com/owner/repo"
	require.Equal(t, "https://mirror.example.com/prefix/https://github.com/owner/repo", ApplyGitHubMirror(rawRepo, cfg.GitHubMirrorURL))
	require.Equal(t, rawRepo, ApplyGitHubMirror(rawRepo, ""))
	require.Equal(t, "https://example.com/owner/repo", ApplyGitHubMirror("https://example.com/owner/repo", cfg.GitHubMirrorURL))
}
