package app

import (
	"context"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"sync"
	"time"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// skills.sh embeds its leaderboard in serialized page data. Its format is not a public API.
var leaderboardItem = regexp.MustCompile(`(?:\\)?"source(?:\\)?":(?:\\)?"([^"\\]+)(?:\\)?",(?:[^{}]|\\.)*?(?:(?:\\)?"skillId(?:\\)?"|(?:\\)?"skill_id(?:\\)?"):(?:\\)?"([^"\\]+)(?:\\)?",(?:[^{}]|\\.)*?(?:\\)?"name(?:\\)?":(?:\\)?"([^"\\]*)(?:\\)?",(?:[^{}]|\\.)*?(?:\\)?"installs(?:\\)?":(\d+)`)

var leaderboardCache = struct {
	sync.Mutex
	entry  leaderboardEntry
	nextID uint64
}{}

type leaderboardEntry struct {
	skills    []*pb.DiscoverySkill
	expires   time.Time
	requestID uint64
}

func listDiscovery(ctx context.Context, board string, refresh bool) (*pb.ListDiscoveryResponse, error) {
	if board != "" && board != "all-time" {
		return nil, status.Error(codes.InvalidArgument, "无效的榜单类型")
	}
	const path = "https://skills.sh/"

	leaderboardCache.Lock()
	entry := leaderboardCache.entry
	if !refresh && time.Now().Before(entry.expires) {
		leaderboardCache.Unlock()
		return &pb.ListDiscoveryResponse{Skills: entry.skills}, nil
	}
	leaderboardCache.nextID++
	requestID := leaderboardCache.nextID
	leaderboardCache.Unlock()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, status.Error(codes.Internal, "无法创建榜单请求")
	}

	resp, err := discoveryClient.Do(req)
	if err != nil {
		return nil, status.Error(codes.Unavailable, "无法连接榜单数据源，请稍后重试")
	}
	defer func() {
		_ = resp.Body.Close()
	}()
	if resp.StatusCode != http.StatusOK {
		return nil, status.Errorf(codes.Unavailable, "榜单数据源暂不可用（HTTP %d）", resp.StatusCode)
	}

	html, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, status.Error(codes.Unavailable, "无法读取榜单数据")
	}

	skills := parseLeaderboard(html)
	if len(skills) == 0 {
		return nil, status.Error(codes.Unavailable, "无法解析榜单数据，请稍后重试")
	}

	leaderboardCache.Lock()
	if requestID > leaderboardCache.entry.requestID {
		leaderboardCache.entry = leaderboardEntry{
			skills:    skills,
			expires:   time.Now().Add(time.Hour),
			requestID: requestID,
		}
	}
	leaderboardCache.Unlock()
	return &pb.ListDiscoveryResponse{Skills: skills}, nil
}

func parseLeaderboard(html []byte) []*pb.DiscoverySkill {
	var skills []*pb.DiscoverySkill
	seen := make(map[string]bool)
	for _, match := range leaderboardItem.FindAllSubmatch(html, -1) {
		source, skillID := string(match[1]), string(match[2])
		id := source + "/" + skillID
		if seen[id] {
			continue
		}

		count, err := strconv.ParseInt(string(match[4]), 10, 64)
		if err != nil {
			continue
		}

		seen[id] = true
		skills = append(skills, &pb.DiscoverySkill{
			Id:       id,
			Source:   source,
			Name:     string(match[3]),
			Installs: count,
		})
	}
	return skills
}
