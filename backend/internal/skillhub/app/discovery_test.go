package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type discoveryTransport func(*http.Request) (*http.Response, error)

func (f discoveryTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func TestSearchDiscovery(t *testing.T) {
	previous := discoveryClient
	t.Cleanup(func() {
		discoveryClient = previous
	})
	discoveryClient = &http.Client{Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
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
}
