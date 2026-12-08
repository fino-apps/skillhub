package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/fino-io/finokit/config"
	"github.com/fino-io/finokit/config/source/memory"
	"github.com/stretchr/testify/require"
)

func TestRouteProtectionFollowsServiceAddress(t *testing.T) {
	for _, test := range []struct {
		address string
		status  int
	}{
		{"127.0.0.1:31101", http.StatusForbidden},
		{"0.0.0.0:31101", http.StatusNoContent},
	} {
		t.Run(test.address, func(t *testing.T) {
			settings := []byte(fmt.Sprintf(`{"skillhubServer":{"httpAddr":%q}}`, test.address))
			require.NoError(t, config.InitDefault(config.WithWatcherDisabled(), config.WithSource(memory.NewSource(memory.WithJSON(settings)))))
			handler := WrapRoute(Route{BindingName: "GetSkillhubMcp"}, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
			req := httptest.NewRequest(http.MethodGet, "http://127.0.0.1:31101/", nil)
			req.Header.Set("Origin", "http://127.0.0.1:9999")
			resp := httptest.NewRecorder()
			handler.ServeHTTP(resp, req)
			require.Equal(t, test.status, resp.Code)
		})
	}
}

func TestLocalWebHandler(t *testing.T) {
	handler := protectLocalHTTP(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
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
	handler := protectLocalHTTP(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { called = true }))
	req := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:31101/skillhub/v1/mcp-servers:save", nil)
	req.Header.Set("Origin", "http://127.0.0.1:9999")
	req.Header.Set("Content-Type", "text/plain")
	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, req)
	require.Equal(t, http.StatusForbidden, resp.Code)
	require.False(t, called)
}
