package app

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpconfig"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/mcpserver"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/gorilla/mux"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
)

func TestSkillhubMcpConnectionHTTP(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	port := listener.Addr().(*net.TCPAddr).Port
	require.NoError(t, listener.Close())
	path := filepath.Join(t.TempDir(), "settings.json")
	require.NoError(t, os.WriteFile(path, []byte(`{"enabled":false,"port":31201,"token":"test-token"}`), 0600))
	runtime, err := mcpserver.NewRuntime(path, mcp.NewServer(&mcp.Implementation{Name: "test", Version: "1"}, nil))
	require.NoError(t, err)
	t.Cleanup(runtime.Close)
	server := NewService(ServiceDeps{McpRuntime: runtime})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{TestSkillhubMcpEndpoint: endpoint.MakeTestSkillhubMcpEndpoint(server)}, nhttp.NewConfig())
	check := func() string {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, localHTTPRequest(http.MethodPost, "/skillhub/v1/mcp-connection:test", strings.NewReader(`{}`)))
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		require.NotContains(t, response.Body.String(), "test-token")
		return response.Body.String()
	}
	require.Contains(t, check(), `"status":"stopped"`)
	_, err = runtime.Update(true, port)
	require.NoError(t, err)
	require.Contains(t, check(), `"status":"ok"`)
	_, err = runtime.Update(false, port)
	require.NoError(t, err)
	require.Contains(t, check(), `"status":"stopped"`)
	_, err = server.TestSkillhubMcp(context.Background(), nil)
	require.Error(t, err)
}

func TestCodexConfigStatusHTTP(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	require.NoError(t, os.WriteFile(path, []byte(`{"enabled":false,"port":31201,"token":"test-token"}`), 0600))
	runtime, err := mcpserver.NewRuntime(path, mcp.NewServer(&mcp.Implementation{Name: "test", Version: "1"}, nil))
	require.NoError(t, err)
	t.Cleanup(runtime.Close)
	require.NoError(t, os.Mkdir(filepath.Join(dir, ".codex"), 0700))
	scanner := mcpconfig.NewScanner(dir)
	server := NewService(ServiceDeps{McpRuntime: runtime, CodexConfig: scanner})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{GetSkillhubMcpEndpoint: endpoint.MakeGetSkillhubMcpEndpoint(server)}, nhttp.NewConfig())
	check := func(directory, want string) {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, localHTTPRequest(http.MethodGet, "/skillhub/v1/mcp-connection?codexDirectory="+url.QueryEscape(directory), nil))
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		require.Contains(t, response.Body.String(), `"codexConfigStatus":"`+want+`"`)
	}
	check("", "missing")
	config := `[mcp_servers.skillhub]
url = "http://127.0.0.1:31201/mcp"
http_headers = { Authorization = "Bearer test-token" }
`
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".codex", "config.toml"), []byte(config), 0600))
	check("", "match")
	custom := t.TempDir()
	check(custom, "missing")
	require.NoError(t, os.WriteFile(filepath.Join(custom, "config.toml"), []byte(config), 0600))
	check(custom, "match")
	check("relative", "unavailable")
}
