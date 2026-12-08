//go:build !darwin || !skillhub_desktop

package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestLocalWebHandler(t *testing.T) {
	handler := localWebHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	for _, test := range []struct {
		host, origin string
		status       int
	}{
		{"127.0.0.1:5173", "http://127.0.0.1:5173", http.StatusNoContent},
		{"127.0.0.1:5173", "http://127.0.0.1:9999", http.StatusForbidden},
		{"127.0.0.1:5173", "https://127.0.0.1:5173", http.StatusForbidden},
		{"localhost:5173", "http://127.0.0.1:5173", http.StatusForbidden},
		{"localhost:5173", "", http.StatusNoContent},
		{"evil.example:5173", "", http.StatusForbidden},
		{"127.0.0.1:5173", "https://evil.example", http.StatusForbidden},
	} {
		req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/", nil)
		req.Host = test.host
		req.Header.Set("Origin", test.origin)
		resp := httptest.NewRecorder()
		handler.ServeHTTP(resp, req)
		require.Equal(t, test.status, resp.Code)
	}
}

func TestLocalWebRejectsCrossOriginMutation(t *testing.T) {
	called := false
	handler := localWebHandler(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { called = true }))
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:31101/skillhub/v1/mcp-servers:save", nil)
	req.Header.Set("Origin", "http://127.0.0.1:9999")
	req.Header.Set("Content-Type", "text/plain")
	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, req)
	require.Equal(t, http.StatusForbidden, resp.Code)
	require.False(t, called)
}
