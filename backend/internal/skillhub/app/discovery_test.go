package app

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type discoveryTransport func(*http.Request) (*http.Response, error)

func (f discoveryTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func resetSearchCache() {
	searchCache.Lock()
	clear(searchCache.entries)
	searchCache.Unlock()
}

func TestSearchDiscovery(t *testing.T) {
	previous := discoveryClient
	t.Cleanup(func() {
		discoveryClient = previous
		resetSearchCache()
	})
	resetSearchCache()

	calls := 0
	discoveryClient = &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Host != "skills.sh" || r.URL.Path != "/api/search" || r.URL.Query().Get("q") != "react hooks" {
			t.Fatalf("unexpected request: %s", r.URL)
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(`{"skills":[{"id":"owner/repo/skill","name":"skill","source":"owner/repo","installs":42}]}`)),
			Header:     make(http.Header),
		}, nil
	})}

	result, err := searchDiscovery(context.Background(), " react hooks ", false)
	if err != nil || len(result.GetSkills()) != 1 || result.GetSkills()[0].GetInstalls() != 42 || result.GetSkills()[0].GetId() != "owner/repo/skill" {
		t.Fatalf("unexpected result: %v, %v", result, err)
	}

	cachedResult, err := searchDiscovery(context.Background(), "React Hooks", false)
	if err != nil || len(cachedResult.GetSkills()) != 1 || calls != 1 {
		t.Fatalf("expected cached result with 1 upstream call, got %d calls, err=%v", calls, err)
	}

	if _, err := searchDiscovery(context.Background(), "react hooks", true); err != nil || calls != 2 {
		t.Fatalf("expected refresh to fetch upstream, got %d calls: %v", calls, err)
	}

	if _, err := searchDiscovery(context.Background(), "x", false); err == nil {
		t.Fatal("expected short query to fail")
	}

	discoveryClient = &http.Client{Transport: discoveryTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: 429,
			Body:       io.NopCloser(strings.NewReader("")),
			Header:     make(http.Header),
		}, nil
	})}

	if _, err := searchDiscovery(context.Background(), "react", false); err == nil {
		t.Fatal("expected upstream failure")
	}
	if _, ok, _ := prepareSearchRequest("react", time.Now(), false); ok {
		t.Fatal("did not expect failed search to be cached")
	}
}

func TestSearchCacheExpiryAndEviction(t *testing.T) {
	t.Cleanup(resetSearchCache)
	resetSearchCache()

	base := time.Now()
	for i := 0; i < searchCacheMaxEntries; i++ {
		putCachedSearch(fmt.Sprintf("query-%02d", i), nil, base.Add(time.Duration(i)*time.Second), 0)
	}
	putCachedSearch("query-overflow", nil, base.Add(time.Minute), 0)

	if _, ok, _ := prepareSearchRequest("query-00", base.Add(time.Minute), false); ok {
		t.Fatal("expected oldest entry to be evicted")
	}
	if _, ok, _ := prepareSearchRequest("query-overflow", base.Add(time.Minute), false); !ok {
		t.Fatal("expected newest entry to remain cached")
	}
	if _, ok, _ := prepareSearchRequest("query-overflow", base.Add(time.Minute+searchCacheTTL), false); ok {
		t.Fatal("expected expired entry to miss cache")
	}
}

func TestSearchDiscoveryKeepsNewestRefresh(t *testing.T) {
	previous := discoveryClient
	t.Cleanup(func() {
		discoveryClient = previous
		resetSearchCache()
	})
	resetSearchCache()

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
				Body:       io.NopCloser(strings.NewReader(`{"skills":[{"id":"owner/repo/` + name + `","name":"Skill","source":"owner/repo","installs":4}]}`)),
			}, nil
		}),
	}

	firstDone := make(chan error, 1)
	go func() {
		_, err := searchDiscovery(context.Background(), "skill", false)
		firstDone <- err
	}()
	<-started
	newest, err := searchDiscovery(context.Background(), "skill", true)
	close(release)
	if err != nil || len(newest.GetSkills()) != 1 || newest.GetSkills()[0].GetId() != "owner/repo/new" {
		t.Fatalf("unexpected refreshed result %v: %v", newest, err)
	}
	if err := <-firstDone; err != nil {
		t.Fatal(err)
	}
	got, err := searchDiscovery(context.Background(), "skill", false)
	if err != nil || len(got.GetSkills()) != 1 || got.GetSkills()[0].GetId() != "owner/repo/new" || calls.Load() != 2 {
		t.Fatalf("expected latest result in cache, got %v after %d calls: %v", got, calls.Load(), err)
	}
}
