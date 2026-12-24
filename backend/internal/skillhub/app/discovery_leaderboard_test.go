package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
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
		leaderboardCache.entry = leaderboardEntry{}
		leaderboardCache.Unlock()
	})
	leaderboardCache.Lock()
	leaderboardCache.entry = leaderboardEntry{}
	leaderboardCache.Unlock()
	calls := 0
	discoveryClient = &http.Client{
		Timeout: time.Second,
		Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
			calls++
			if r.URL.String() != "https://skills.sh/" {
				t.Fatalf("unexpected URL: %s", r.URL)
			}
			return &http.Response{
				StatusCode: 200,
				Request:    r,
				Body:       io.NopCloser(strings.NewReader(`{"source":"owner/repo","skillId":"skill","name":"Skill","installs":4}`)),
				Header:     make(http.Header),
			}, nil
		}),
	}
	for i := 0; i < 2; i++ {
		result, err := listDiscovery(context.Background(), "all-time", false)
		if err != nil || len(result.GetSkills()) != 1 {
			t.Fatalf("unexpected result %v: %v", result, err)
		}
	}
	if calls != 1 {
		t.Fatalf("expected cached result, got %d calls", calls)
	}
	if _, err := listDiscovery(context.Background(), "all-time", true); err != nil || calls != 2 {
		t.Fatalf("expected refresh to fetch upstream, got %d calls: %v", calls, err)
	}
	if _, err := listDiscovery(context.Background(), "unknown", false); err == nil {
		t.Fatal("expected invalid board error")
	}
}

func TestListDiscoveryKeepsNewestRefresh(t *testing.T) {
	previous := discoveryClient
	t.Cleanup(func() {
		discoveryClient = previous
		leaderboardCache.Lock()
		leaderboardCache.entry = leaderboardEntry{}
		leaderboardCache.Unlock()
	})
	leaderboardCache.Lock()
	leaderboardCache.entry = leaderboardEntry{}
	leaderboardCache.Unlock()

	started := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32
	discoveryClient = &http.Client{
		Timeout: 2 * time.Second,
		Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
			name := "new"
			if calls.Add(1) == 1 {
				close(started)
				<-release
				name = "old"
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       io.NopCloser(strings.NewReader(`{"source":"owner/repo","skillId":"` + name + `","name":"Skill","installs":4}`)),
			}, nil
		}),
	}

	firstDone := make(chan error, 1)
	go func() {
		_, err := listDiscovery(context.Background(), "all-time", false)
		firstDone <- err
	}()
	<-started
	newest, err := listDiscovery(context.Background(), "all-time", true)
	close(release)
	if err != nil || len(newest.GetSkills()) != 1 || newest.GetSkills()[0].GetId() != "owner/repo/new" {
		t.Fatalf("unexpected refreshed result %v: %v", newest, err)
	}
	if err := <-firstDone; err != nil {
		t.Fatal(err)
	}
	got, err := listDiscovery(context.Background(), "all-time", false)
	if err != nil || len(got.GetSkills()) != 1 || got.GetSkills()[0].GetId() != "owner/repo/new" || calls.Load() != 2 {
		t.Fatalf("expected latest result in cache, got %v after %d calls: %v", got, calls.Load(), err)
	}
}
