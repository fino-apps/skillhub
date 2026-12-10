package app

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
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

	result, err := searchDiscovery(context.Background(), " react hooks ")
	if err != nil || len(result.GetSkills()) != 1 || result.GetSkills()[0].GetInstalls() != 42 || result.GetSkills()[0].GetId() != "owner/repo/skill" {
		t.Fatalf("unexpected result: %v, %v", result, err)
	}

	cachedResult, err := searchDiscovery(context.Background(), "React Hooks")
	if err != nil || len(cachedResult.GetSkills()) != 1 || calls != 1 {
		t.Fatalf("expected cached result with 1 upstream call, got %d calls, err=%v", calls, err)
	}

	if _, err := searchDiscovery(context.Background(), "x"); err == nil {
		t.Fatal("expected short query to fail")
	}

	discoveryClient = &http.Client{Transport: discoveryTransport(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: 429,
			Body:       io.NopCloser(strings.NewReader("")),
			Header:     make(http.Header),
		}, nil
	})}

	if _, err := searchDiscovery(context.Background(), "react"); err == nil {
		t.Fatal("expected upstream failure")
	}
	if _, ok := getCachedSearch("react", time.Now()); ok {
		t.Fatal("did not expect failed search to be cached")
	}
}

func TestSearchCacheExpiryAndEviction(t *testing.T) {
	t.Cleanup(resetSearchCache)
	resetSearchCache()

	base := time.Now()
	for i := 0; i < searchCacheMaxEntries; i++ {
		putCachedSearch(fmt.Sprintf("query-%02d", i), nil, base.Add(time.Duration(i)*time.Second))
	}
	putCachedSearch("query-overflow", nil, base.Add(time.Minute))

	if _, ok := getCachedSearch("query-00", base.Add(time.Minute)); ok {
		t.Fatal("expected oldest entry to be evicted")
	}
	if _, ok := getCachedSearch("query-overflow", base.Add(time.Minute)); !ok {
		t.Fatal("expected newest entry to remain cached")
	}
	if _, ok := getCachedSearch("query-overflow", base.Add(time.Minute+searchCacheTTL)); ok {
		t.Fatal("expected expired entry to miss cache")
	}
}
