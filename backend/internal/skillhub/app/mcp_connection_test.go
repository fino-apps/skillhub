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

func TestMcpConfigStatusHTTP(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "settings.json")
	require.NoError(t, os.WriteFile(path, []byte(`{"enabled":false,"port":31201,"token":"test-token"}`), 0600))

	runtime, err := mcpserver.NewRuntime(path, mcp.NewServer(&mcp.Implementation{Name: "test", Version: "1"}, nil))
	require.NoError(t, err)
	t.Cleanup(runtime.Close)

	scanner := mcpconfig.NewScanner(dir)
	server := NewService(ServiceDeps{
		McpRuntime: runtime,
		McpConfig:  scanner,
	})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{GetSkillhubMcpEndpoint: endpoint.MakeGetSkillhubMcpEndpoint(server)}, nhttp.NewConfig())

	check := func(client, directory, want string) {
		params := url.Values{}
		if client != "" {
			params.Set("client", client)
		}
		if directory != "" {
			params.Set("configDirectory", directory)
		}
		query := "/skillhub/v1/mcp-connection"
		if encoded := params.Encode(); encoded != "" {
			query += "?" + encoded
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, localHTTPRequest(http.MethodGet, query, nil))
		require.Equal(t, http.StatusOK, response.Code, response.Body.String())
		require.Contains(t, response.Body.String(), `"configStatus":"`+want+`"`)
	}

	require.NoError(t, os.Mkdir(filepath.Join(dir, ".codex"), 0700))
	check("", "", "missing")
	codexConfig := `[mcp_servers.skillhub]
url = "http://127.0.0.1:31201/mcp"
http_headers = { Authorization = "Bearer test-token" }
`
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".codex", "config.toml"), []byte(codexConfig), 0600))
	check("", "", "match")

	custom := t.TempDir()
	check("codex", custom, "missing")
	require.NoError(t, os.WriteFile(filepath.Join(custom, "config.toml"), []byte(codexConfig), 0600))
	check("codex", custom, "match")
	check("codex", "relative", "unavailable")

	check("claude", "", "missing")
	claudeConfig := `{"mcpServers":{"skillhub":{"type":"http","url":"http://127.0.0.1:31201/mcp","headers":{"Authorization":"Bearer test-token"}}}}`
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".claude.json"), []byte(claudeConfig), 0600))
	check("claude", "", "match")

	check("gemini", "", "missing")
	require.NoError(t, os.MkdirAll(filepath.Join(dir, ".gemini", "antigravity"), 0700))
	geminiConfig := `{"mcpServers":{"skillhub":{"httpUrl":"http://127.0.0.1:31201/mcp","headers":{"Authorization":"Bearer test-token"}}}}`
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".gemini", "settings.json"), []byte(geminiConfig), 0600))
	check("gemini", "", "match")

	check("antigravity", "", "missing")
	agyConfig := `{"mcpServers":{"skillhub":{"serverUrl":"http://127.0.0.1:31201/mcp","headers":{"Authorization":"Bearer test-token"}}}}`
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".gemini", "antigravity", "mcp_config.json"), []byte(agyConfig), 0600))
	check("antigravity", "", "match")

	check("cursor", "", "missing")
	require.NoError(t, os.MkdirAll(filepath.Join(dir, ".cursor"), 0700))
	cursorConfig := `{"mcpServers":{"skillhub":{"url":"http://127.0.0.1:31201/mcp","headers":{"Authorization":"Bearer test-token"}}}}`
	require.NoError(t, os.WriteFile(filepath.Join(dir, ".cursor", "mcp.json"), []byte(cursorConfig), 0600))
	check("cursor", "", "match")
}
