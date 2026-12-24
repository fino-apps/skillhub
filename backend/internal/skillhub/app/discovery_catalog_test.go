package app

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func TestParseDiscoveryCatalog(t *testing.T) {
	tests := []struct {
		kind string
		slug string
		page string
		id   string
	}{
		{"topics", "", `<main><a href="/topic/react"><h2>React</h2><p>UI skills</p><p>6 skills</p></a><a href="/topic/react">React</a></main>`, "react"},
		{"official", "", `<main><a href="/anthropics"><div><span>anthropics</span><span>skills</span></div><div>18</div><div>605</div></a></main>`, "anthropics"},
		{"topic", "react", `<main><a href="/owner/repo/skill"><h3>skill</h3><p>owner/repo</p><p>Useful skill</p></a></main>`, "owner/repo/skill"},
		{"creator", "owner", `<main><a href="/owner/repo"><h3>repo</h3><p>3 skills</p><span>10K</span></a></main>`, "owner/repo"},
	}
	for _, tc := range tests {
		t.Run(tc.kind, func(t *testing.T) {
			doc, err := html.Parse(strings.NewReader(tc.page))
			if err != nil {
				t.Fatal(err)
			}
			result := parseDiscoveryCatalog(doc, tc.kind, tc.slug)
			if len(result.Items) != 1 || result.Items[0].Id != tc.id {
				t.Fatalf("unexpected result: %v", result.Items)
			}
			item := result.Items[0]
			if tc.kind == "official" && (item.Title != "anthropics" || item.Description != "skills" || item.Detail != "18" || item.Count != "605") {
				t.Fatalf("unexpected creator fields: %v", item)
			}
			if tc.kind == "topic" && item.Description != "Useful skill" {
				t.Fatalf("unexpected skill description: %v", item)
			}
		})
	}
}

func TestGetDiscoveryCatalog(t *testing.T) {
	previous := discoveryClient
	t.Cleanup(func() {
		discoveryClient = previous
	})
	discoveryClient = &http.Client{
		Transport: discoveryTransport(func(r *http.Request) (*http.Response, error) {
			if r.URL.String() != "https://www.skills.sh/topic/react" {
				t.Fatalf("unexpected URL: %s", r.URL)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Request:    r,
				Header:     make(http.Header),
				Body:       io.NopCloser(strings.NewReader(`<main><a href="/owner/repo/skill"><h3>skill</h3></a></main>`)),
			}, nil
		}),
	}
	result, err := getDiscoveryCatalog(context.Background(), "topic", "react")
	if err != nil || len(result.GetItems()) != 1 {
		t.Fatalf("unexpected result %v: %v", result, err)
	}
	if _, err := getDiscoveryCatalog(context.Background(), "topic", "../official"); err == nil {
		t.Fatal("expected invalid slug to be rejected")
	}
}
