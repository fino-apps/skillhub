package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

const (
	maxArchiveURLBytes  = 64 << 20 // 64 MiB，与 UploadZip 上限一致。
	archiveURLTimeout   = 30 * time.Second
	maxArchiveRedirects = 5
)

var cgnatPrefix = netip.MustParsePrefix("100.64.0.0/10")

// ArchiveURLPreview 描述从 HTTPS 直链压缩包下载并暂存后的预览结果。
type ArchiveURLPreview struct {
	Upload       *Upload
	ArchiveURL   string
	ETag         string
	LastModified string
}

// ArchiveURLUpdateResult 描述直链压缩包的更新检查结果。
type ArchiveURLUpdateResult struct {
	State        string // current、available 或 error
	Upload       *Upload
	ETag         string
	LastModified string
	Message      string
}

// ArchiveURLImportOptions 描述提交直链 ZIP 技能时的选项。
type ArchiveURLImportOptions struct {
	MakeDefault    bool
	CreateSeparate bool
	ETag           string
	LastModified   string
	Metadata       Metadata
}

// ValidateArchiveURL 校验直链 ZIP 地址仅使用 HTTPS 且不含认证信息、片段或控制字符。
func ValidateArchiveURL(raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, "\r\n\x00") {
		return nil, invalid(errors.New("直链压缩包地址不能为空或包含非法字符"))
	}

	parsed, err := url.Parse(trimmed)
	if err != nil {
		return nil, invalid(errors.New("直链压缩包地址格式无效"))
	}
	if !strings.EqualFold(parsed.Scheme, "https") {
		return nil, invalid(errors.New("直链压缩包仅支持 https:// 地址"))
	}
	if parsed.Host == "" || parsed.Hostname() == "" {
		return nil, invalid(errors.New("直链压缩包地址缺少主机名"))
	}
	if parsed.User != nil || parsed.Fragment != "" {
		return nil, invalid(errors.New("直链压缩包地址不允许包含认证信息或片段"))
	}
	if ip := net.ParseIP(parsed.Hostname()); ip != nil && isBlockedIP(ip) {
		return nil, invalid(errors.New("不允许访问内网、回环或保留地址"))
	}
	return parsed, nil
}

func isBlockedIP(ip net.IP) bool {
	addr, ok := netip.AddrFromSlice(ip)
	if !ok {
		return true
	}
	addr = addr.Unmap()
	return addr.IsLoopback() ||
		addr.IsPrivate() ||
		addr.IsLinkLocalUnicast() ||
		addr.IsLinkLocalMulticast() ||
		addr.IsMulticast() ||
		addr.IsUnspecified() ||
		cgnatPrefix.Contains(addr)
}

func (s *Library) newArchiveHTTPClient(allowPrivate bool) *http.Client {
	base, ok := http.DefaultTransport.(*http.Transport)
	if !ok {
		base = &http.Transport{}
	}
	tr := base.Clone()
	if !allowPrivate {
		dialer := &net.Dialer{Timeout: 10 * time.Second}
		tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}

			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			for _, ipAddr := range ips {
				if isBlockedIP(ipAddr.IP) {
					return nil, errors.New("不允许访问内网、回环或保留地址")
				}
			}
			if len(ips) == 0 {
				return nil, errors.New("无法解析目标主机地址")
			}
			return dialer.DialContext(ctx, network, net.JoinHostPort(ips[0].IP.String(), port))
		}
	}

	var transport http.RoundTripper = tr
	if s.proxy != nil && !allowPrivate && s.proxy.Config().Mode == "manual" {
		transport = s.proxy
	}
	return &http.Client{
		Timeout:   archiveURLTimeout,
		Transport: transport,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= maxArchiveRedirects {
				return errors.New("重定向次数过多")
			}
			if allowPrivate {
				return nil
			}
			_, err := ValidateArchiveURL(req.URL.String())
			return err
		},
	}
}

func (s *Library) PreviewArchiveURL(ctx context.Context, rawURL string) (*ArchiveURLPreview, error) {
	return s.previewArchiveURL(ctx, rawURL, false)
}

func (s *Library) previewArchiveURL(ctx context.Context, rawURL string, allowPrivate bool) (*ArchiveURLPreview, error) {
	trimmed := strings.TrimSpace(rawURL)
	if !allowPrivate {
		if _, err := ValidateArchiveURL(trimmed); err != nil {
			return nil, err
		}
	}

	client := s.newArchiveHTTPClient(allowPrivate)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, trimmed, nil)
	if err != nil {
		return nil, invalid(err)
	}
	req.Header.Set("User-Agent", "skillhub")

	resp, err := client.Do(req)
	if err != nil {
		return nil, invalid(fmt.Errorf("下载压缩包失败: %w", err))
	}
	defer func() {
		_ = resp.Body.Close()
	}()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, invalid(fmt.Errorf("下载压缩包失败: HTTP %d", resp.StatusCode))
	}
	if resp.ContentLength > maxArchiveURLBytes {
		return nil, invalid(errors.New("压缩包超过 64 MiB 大小限制"))
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, maxArchiveURLBytes+1))
	if err != nil {
		return nil, invalid(fmt.Errorf("读取压缩包失败: %w", err))
	}
	if len(data) > maxArchiveURLBytes {
		return nil, invalid(errors.New("压缩包超过 64 MiB 大小限制"))
	}

	upload, err := s.StageArchive(data)
	if err != nil {
		return nil, err
	}
	return &ArchiveURLPreview{
		Upload:       upload,
		ArchiveURL:   trimmed,
		ETag:         strings.TrimSpace(resp.Header.Get("ETag")),
		LastModified: strings.TrimSpace(resp.Header.Get("Last-Modified")),
	}, nil
}

func (s *Library) CommitArchiveURL(ctx context.Context, uploadID, rawURL, target string, paths []string, options ArchiveURLImportOptions) (*ImportResult, error) {
	id, err := uuid.Parse(uploadID)
	if err != nil {
		return nil, ErrInvalid
	}
	if target != "" && len(paths) != 1 {
		return nil, ErrInvalid
	}

	trimmedURL := strings.TrimSpace(rawURL)
	if trimmedURL == "" {
		return nil, invalid(errors.New("直链压缩包地址不能为空"))
	}

	metadata, err := prepareImportMetadata(options.Metadata)
	if err != nil {
		return nil, err
	}

	s.commits.Lock()
	defer s.commits.Unlock()
	if err := s.cleanUploads(time.Now()); err != nil {
		return nil, err
	}

	root := filepath.Join(s.uploads, id.String())
	if _, err := os.Stat(root); errors.Is(err, os.ErrNotExist) {
		return nil, repo.ErrNotFound
	} else if err != nil {
		return nil, err
	}

	var result ImportResult
	for _, path := range paths {
		dir, err := Within(root, path)
		created := false
		if err == nil {
			source := Source{
				Kind:                "zip_url",
				Path:                filepath.ToSlash(filepath.Clean(path)),
				ArchiveURL:          trimmedURL,
				ArchiveETag:         strings.TrimSpace(options.ETag),
				ArchiveLastModified: strings.TrimSpace(options.LastModified),
				InitialMetadata:     metadata,
			}
			if source.Path == "." {
				source.Path = ""
			}
			if options.CreateSeparate && target == "" {
				source.SeparateKey = id.String() + "\x00" + dir
			}
			_, created, err = s.saveDirectory(ctx, dir, target, source, VersionInput{MakeDefault: options.MakeDefault})
		}
		accountImport(&result, path, created, err)
	}
	return &result, nil
}

func (s *Library) CheckArchiveURLUpdate(ctx context.Context, skillID string) (*ArchiveURLUpdateResult, error) {
	return s.checkArchiveURLUpdate(ctx, skillID, false)
}

func (s *Library) checkArchiveURLUpdate(ctx context.Context, skillID string, allowPrivate bool) (*ArchiveURLUpdateResult, error) {
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(skill.ArchiveUrl) == "" {
		return nil, invalid(errors.New("该技能未配置直链压缩包来源"))
	}

	if !allowPrivate {
		if _, err := ValidateArchiveURL(skill.ArchiveUrl); err != nil {
			return &ArchiveURLUpdateResult{
				State:   "error",
				Message: err.Error(),
			}, nil
		}
	}

	client := s.newArchiveHTTPClient(allowPrivate)
	headReq, err := http.NewRequestWithContext(ctx, http.MethodHead, skill.ArchiveUrl, nil)
	if err != nil {
		return &ArchiveURLUpdateResult{
			State:   "error",
			Message: err.Error(),
		}, nil
	}
	headReq.Header.Set("User-Agent", "skillhub")
	if skill.ArchiveEtag != "" {
		headReq.Header.Set("If-None-Match", skill.ArchiveEtag)
	}
	if skill.ArchiveLastModified != "" {
		headReq.Header.Set("If-Modified-Since", skill.ArchiveLastModified)
	}

	if headResp, headErr := client.Do(headReq); headErr == nil {
		_ = headResp.Body.Close()
		if headResp.StatusCode == http.StatusNotModified {
			return &ArchiveURLUpdateResult{
				State:        "current",
				ETag:         skill.ArchiveEtag,
				LastModified: skill.ArchiveLastModified,
				Message:      "远端未变化（HTTP 304）",
			}, nil
		}
		if headResp.StatusCode >= 200 && headResp.StatusCode < 300 {
			etag := strings.TrimSpace(headResp.Header.Get("ETag"))
			lastMod := strings.TrimSpace(headResp.Header.Get("Last-Modified"))
			if (skill.ArchiveEtag != "" && etag == skill.ArchiveEtag) ||
				(skill.ArchiveEtag == "" && skill.ArchiveLastModified != "" && lastMod == skill.ArchiveLastModified) {
				return &ArchiveURLUpdateResult{
					State:        "current",
					ETag:         etag,
					LastModified: lastMod,
					Message:      "远端缓存标识未变化",
				}, nil
			}
		}
	}

	preview, err := s.previewArchiveURL(ctx, skill.ArchiveUrl, allowPrivate)
	if err != nil {
		return &ArchiveURLUpdateResult{
			State:   "error",
			Message: err.Error(),
		}, nil
	}

	matched, matchErr := matchArchiveCandidate(preview.Upload.Items, skill.RepositoryPath, skill.Name)
	if matchErr != nil {
		return &ArchiveURLUpdateResult{
			State:   "error",
			Message: matchErr.Error(),
		}, nil
	}
	preview.Upload.Items = []Candidate{matched}

	var defaultDigest string
	if skill.DefaultVersionId != "" {
		if ver, verErr := s.store.Version(ctx, skillID, skill.DefaultVersionId); verErr == nil {
			defaultDigest = ver.ContentDigest
		}
	}
	if defaultDigest != "" && matched.ContentDigest == defaultDigest {
		return &ArchiveURLUpdateResult{
			State:        "current",
			Upload:       preview.Upload,
			ETag:         preview.ETag,
			LastModified: preview.LastModified,
			Message:      "内容摘要与默认版本一致",
		}, nil
	}
	return &ArchiveURLUpdateResult{
		State:        "available",
		Upload:       preview.Upload,
		ETag:         preview.ETag,
		LastModified: preview.LastModified,
		Message:      "检测到新的压缩包内容",
	}, nil
}

func matchArchiveCandidate(items []Candidate, repoPath, skillName string) (Candidate, error) {
	if len(items) == 0 {
		return Candidate{}, errors.New("压缩包中未找到有效技能")
	}

	normalizedPath := filepath.ToSlash(filepath.Clean(strings.TrimSpace(repoPath)))
	if normalizedPath == "." {
		normalizedPath = ""
	}
	for _, item := range items {
		itemPath := filepath.ToSlash(filepath.Clean(strings.TrimSpace(item.Path)))
		if itemPath == "." {
			itemPath = ""
		}
		if itemPath == normalizedPath {
			return item, nil
		}
	}

	if trimmedName := strings.TrimSpace(skillName); trimmedName != "" {
		var byName []Candidate
		for _, item := range items {
			if strings.EqualFold(strings.TrimSpace(item.Name), trimmedName) {
				byName = append(byName, item)
			}
		}
		if len(byName) == 1 {
			return byName[0], nil
		}
	}

	if len(items) == 1 {
		return items[0], nil
	}
	return Candidate{}, errors.New("压缩包包含多个技能，无法唯一定位当前技能，请通过「导入技能 → ZIP 直链」重新选择")
}
