package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const (
	searchCacheTTL        = 5 * time.Minute
	searchCacheMaxEntries = 64
)

var discoveryClient = &http.Client{Timeout: 10 * time.Second}

var searchCache = struct {
	sync.Mutex
	entries map[string]searchCacheEntry
}{entries: make(map[string]searchCacheEntry)}

type searchCacheEntry struct {
	skills  []*pb.DiscoverySkill
	expires time.Time
}

func getCachedSearch(key string, now time.Time) ([]*pb.DiscoverySkill, bool) {
	searchCache.Lock()
	defer searchCache.Unlock()

	entry, ok := searchCache.entries[key]
	if !ok {
		return nil, false
	}
	if !now.Before(entry.expires) {
		delete(searchCache.entries, key)
		return nil, false
	}
	return entry.skills, true
}

func putCachedSearch(key string, skills []*pb.DiscoverySkill, now time.Time) {
	searchCache.Lock()
	defer searchCache.Unlock()

	if _, exists := searchCache.entries[key]; !exists && len(searchCache.entries) >= searchCacheMaxEntries {
		for k, entry := range searchCache.entries {
			if !now.Before(entry.expires) {
				delete(searchCache.entries, k)
			}
		}
		if len(searchCache.entries) >= searchCacheMaxEntries {
			var oldestKey string
			var oldestExpires time.Time
			for k, entry := range searchCache.entries {
				if oldestKey == "" || entry.expires.Before(oldestExpires) {
					oldestKey = k
					oldestExpires = entry.expires
				}
			}
			if oldestKey != "" {
				delete(searchCache.entries, oldestKey)
			}
		}
	}

	searchCache.entries[key] = searchCacheEntry{
		skills:  skills,
		expires: now.Add(searchCacheTTL),
	}
}

func searchDiscovery(ctx context.Context, query string) (*pb.SearchDiscoveryResponse, error) {
	query = strings.TrimSpace(query)
	if len([]rune(query)) < 2 || len([]rune(query)) > 200 {
		return nil, status.Error(codes.InvalidArgument, "请输入 2 至 200 个字符")
	}

	cacheKey := strings.ToLower(query)
	if skills, ok := getCachedSearch(cacheKey, time.Now()); ok {
		return &pb.SearchDiscoveryResponse{Skills: skills}, nil
	}

	endpoint := "https://skills.sh/api/search?" + url.Values{"q": {query}}.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, status.Error(codes.Internal, "无法创建搜索请求")
	}

	resp, err := discoveryClient.Do(req)
	if err != nil {
		return nil, status.Error(codes.Unavailable, "无法连接 skills.sh，请稍后重试")
	}
	defer func() {
		_ = resp.Body.Close()
	}()
	if resp.StatusCode != http.StatusOK {
		return nil, status.Errorf(codes.Unavailable, "skills.sh 搜索暂不可用（HTTP %d）", resp.StatusCode)
	}

	var data struct {
		Skills []struct {
			ID       string `json:"id"`
			Name     string `json:"name"`
			Source   string `json:"source"`
			Installs int64  `json:"installs"`
		} `json:"skills"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&data); err != nil {
		return nil, status.Error(codes.Unavailable, "无法读取 skills.sh 搜索结果")
	}

	result := &pb.SearchDiscoveryResponse{}
	for _, skill := range data.Skills {
		result.Skills = append(result.Skills, &pb.DiscoverySkill{
			Id:       skill.ID,
			Name:     skill.Name,
			Source:   skill.Source,
			Installs: skill.Installs,
		})
	}
	putCachedSearch(cacheKey, result.Skills, time.Now())
	return result, nil
}
