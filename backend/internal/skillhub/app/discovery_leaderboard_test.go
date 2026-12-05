package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestParseLeaderboard(t *testing.T) {
	page := []byte(`<script>self.__next_f.push([1,"{\"initialSkills\":[{\"source\":\"owner/repo\",\"skillId\":\"first\",\"name\":\"First\",\"installs\":42},{\"source\":\"example.com\",\"skillId\":\"second\",\"name\":\"Second\",\"installs\":9},{\"source\":\"owner/repo\",\"skillId\":\"first\",\"name\":\"First\",\"installs\":42}]}"])</script>`)
	got := parseLeaderboard(page)
	if len(got) != 2 || got[0].GetId() != "owner/repo/first" || got[0].GetInstalls() != 42 || got[1].GetId() != "example.com/second" {
		t.Fatalf("unexpected skills: %v", got)
	}
	if len(parseLeaderboard([]byte("changed page"))) != 0 {
		t.Fatal("unexpected result from unrecognized page")
	}
}

func TestListDiscovery(t *testing.T) {
	previous := discoveryClient
	t.Cleanup(func() {
		discoveryClient = previous
		leaderboardCache.Lock()
		clear(leaderboardCache.entries)
		leaderboardCache.Unlock()
	})
	leaderboardCache.Lock()
	clear(leaderboardCache.entries)
	leaderboardCache.Unlock()
	calls := 0
	discoveryClient = &http.Client{
		Timeout: time.Second,
		Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.URL.String() != "https://skills.sh/trending" {
				t.Fatalf("unexpected URL: %s", r.URL)
			}
			return &http.Response{
				StatusCode: 200,
				Body:       io.NopCloser(strings.NewReader(`{"source":"owner/repo","skillId":"skill","name":"Skill","installs":4}`)),
				Header:     make(http.Header),
			}, nil
		}),
	}
	for i := 0; i < 2; i++ {
		result, err := listDiscovery(context.Background(), "trending")
		if err != nil || len(result.GetSkills()) != 1 {
			t.Fatalf("unexpected result %v: %v", result, err)
		}
	}
	if calls != 1 {
		t.Fatalf("expected cached result, got %d calls", calls)
	}
	if _, err := listDiscovery(context.Background(), "unknown"); err == nil {
		t.Fatal("expected invalid board error")
	}
}
