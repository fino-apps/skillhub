package app

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

var discoveryClient = &http.Client{Timeout: 10 * time.Second}

func searchDiscovery(ctx context.Context, query string) (*pb.SearchDiscoveryResponse, error) {
	query = strings.TrimSpace(query)
	if len([]rune(query)) < 2 || len([]rune(query)) > 200 {
		return nil, status.Error(codes.InvalidArgument, "请输入 2 至 200 个字符")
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
	return result, nil
}
