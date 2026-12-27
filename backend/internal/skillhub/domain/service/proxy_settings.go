package service

import (
	"context"
	"errors"
	"fmt"
	"os"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/pkg/netproxy"
)

// ProxySettings 返回当前保存的网络代理设置；未配置时返回默认值。
func (s *Library) ProxySettings(ctx context.Context) (netproxy.Config, error) {
	row, err := s.store.ProxySettings(ctx)
	if errors.Is(err, repo.ErrNotFound) {
		return netproxy.DefaultConfig(), nil
	}
	if err != nil {
		return netproxy.Config{}, err
	}

	return netproxy.NormalizeConfig(netproxy.Config{
		Mode:                row.Mode,
		ProxyURL:            row.ProxyUrl,
		NoProxy:             row.NoProxy,
		ApplyToSubprocesses: row.ApplyToSubprocesses,
		GitHubMirrorURL:     row.GithubMirrorUrl,
	})
}

// LoadProxySettings 在启动时加载数据库中的代理配置并应用到 ProxyManager。
func (s *Library) LoadProxySettings(ctx context.Context) error {
	if s.proxy == nil {
		return nil
	}

	cfg, err := s.ProxySettings(ctx)
	if err != nil {
		return err
	}
	return s.proxy.Apply(cfg)
}

// SetProxySettings 校验、持久化并热更新网络代理设置。
func (s *Library) SetProxySettings(ctx context.Context, input netproxy.Config) (netproxy.Config, error) {
	existing, err := s.ProxySettings(ctx)
	if err != nil {
		return netproxy.Config{}, err
	}

	input.ProxyURL = netproxy.MergeMaskedProxyURL(input.ProxyURL, existing.ProxyURL)
	normalized, err := netproxy.NormalizeConfig(input)
	if err != nil {
		return netproxy.Config{}, fmt.Errorf("%w: %s", ErrInvalid, err.Error())
	}

	if err := s.store.PutProxySettings(ctx, model.ProxySettingsSnapshot{
		Mode:                normalized.Mode,
		ProxyUrl:            normalized.ProxyURL,
		NoProxy:             normalized.NoProxy,
		ApplyToSubprocesses: normalized.ApplyToSubprocesses,
		GithubMirrorUrl:     normalized.GitHubMirrorURL,
	}); err != nil {
		return netproxy.Config{}, err
	}

	if s.proxy != nil {
		if err := s.proxy.Apply(normalized); err != nil {
			return netproxy.Config{}, fmt.Errorf("%w: %s", ErrInvalid, err.Error())
		}
	}
	return normalized, nil
}

// ResolveProxyTestConfig 将表单中可能包含脱敏密码的代理地址还原为可测试的完整配置。
func (s *Library) ResolveProxyTestConfig(ctx context.Context, input netproxy.Config) (netproxy.Config, error) {
	existing, err := s.ProxySettings(ctx)
	if err != nil {
		return netproxy.Config{}, err
	}

	input.ProxyURL = netproxy.MergeMaskedProxyURL(input.ProxyURL, existing.ProxyURL)
	normalized, err := netproxy.NormalizeConfig(input)
	if err != nil {
		return netproxy.Config{}, fmt.Errorf("%w: %s", ErrInvalid, err.Error())
	}
	return normalized, nil
}

func (s *Library) gitEnv() []string {
	if s.proxy == nil {
		return nil
	}
	return s.proxy.Env(os.Environ())
}

func (s *Library) githubFetchURL(repository string) string {
	if s.proxy == nil {
		return repository
	}
	return netproxy.ApplyGitHubMirror(repository, s.proxy.Config().GitHubMirrorURL)
}
