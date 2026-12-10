package mcpserver

import (
	"context"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/require"
)

type bearerTransport struct {
	token     string
	connected chan struct{}
}

func TestRuntimeDefaultAndSavedDisabled(t *testing.T) {
	path := filepath.Join(t.TempDir(), "mcp.json")
	runtime, err := NewRuntime(path, New(&fakeLibrary{}, nil, nil))
	require.NoError(t, err)
	require.True(t, runtime.Status().Enabled)
	runtime.Close()

	require.NoError(t, os.WriteFile(path, []byte(`{"enabled":false,"port":31201,"token":"test"}`), 0600))
	reopened, err := NewRuntime(path, New(&fakeLibrary{}, nil, nil))
	require.NoError(t, err)
	defer reopened.Close()
	require.False(t, reopened.Status().Enabled)
	require.False(t, reopened.Status().Running)
}

func (t bearerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	req.Header.Set("Authorization", "Bearer "+t.token)
	resp, err := http.DefaultTransport.RoundTrip(req)
	if err == nil && req.Method == http.MethodGet && t.connected != nil {
		select {
		case t.connected <- struct{}{}:
		default:
		}
	}
	return resp, err
}

func TestRuntimeLifecycle(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	port := listener.Addr().(*net.TCPAddr).Port
	require.NoError(t, listener.Close())
	path := filepath.Join(t.TempDir(), "mcp.json")
	runtime, err := NewRuntime(path, New(&fakeLibrary{}, nil, nil))
	require.NoError(t, err)
	t.Cleanup(runtime.Close)
	status, err := runtime.Update(true, port)
	require.NoError(t, err)
	require.True(t, status.Running)
	url := "http://127.0.0.1:" + strconv.Itoa(port) + "/mcp"
	response, err := http.Get(url)
	require.NoError(t, err)
	_ = response.Body.Close()
	require.Equal(t, http.StatusUnauthorized, response.StatusCode)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer "+status.Token)
	req.Header.Set("Origin", "https://example.com")
	response, err = http.DefaultClient.Do(req)
	require.NoError(t, err)
	_ = response.Body.Close()
	require.Equal(t, http.StatusForbidden, response.StatusCode)
	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(context.Background(), &mcp.StreamableClientTransport{Endpoint: url, HTTPClient: &http.Client{Transport: bearerTransport{token: status.Token}}}, nil)
	require.NoError(t, err)
	tools, err := client.ListTools(context.Background(), nil)
	require.NoError(t, err)
	require.Len(t, tools.Tools, 6)
	result, err := client.CallTool(context.Background(), &mcp.CallToolParams{Name: "search_skills", Arguments: map[string]any{"keywords": []string{"example"}}})
	require.NoError(t, err)
	require.False(t, result.IsError)
	file, err := client.CallTool(context.Background(), &mcp.CallToolParams{Name: "read_skill_file", Arguments: map[string]any{"skillId": skillID, "versionId": versionID, "path": "SKILL.md"}})
	require.NoError(t, err)
	require.False(t, file.IsError)
	require.Contains(t, file.Content[0].(*mcp.TextContent).Text, "skill content")
	require.NoError(t, client.Close())
	status, err = runtime.Update(false, port)
	require.NoError(t, err)
	require.False(t, status.Running)
	reopened, err := NewRuntime(path, mcp.NewServer(&mcp.Implementation{Name: "test", Version: "1"}, nil))
	require.NoError(t, err)
	defer reopened.Close()
	require.Equal(t, status.Token, reopened.Status().Token)
	require.Equal(t, port, reopened.Status().Port)
	_, err = reopened.Update(true, port)
	require.NoError(t, err)
	reopened.Close()
	restarted, err := NewRuntime(path, New(&fakeLibrary{}, nil, nil))
	require.NoError(t, err)
	defer restarted.Close()
	require.True(t, restarted.Status().Running)
	blockedPath := filepath.Join(t.TempDir(), "settings.json")
	require.NoError(t, os.WriteFile(blockedPath, []byte(`{"enabled":false,"port":31201,"token":"test"}`), 0600))
	blocked, err := NewRuntime(blockedPath, New(&fakeLibrary{}, nil, nil))
	require.NoError(t, err)
	defer blocked.Close()
	_, err = blocked.Update(true, port)
	require.Error(t, err)
	require.False(t, blocked.Status().Enabled)
}

func TestInvalidSettingsDoNotStopRuntime(t *testing.T) {
	for _, contents := range []string{"{", `{"enabled":true,"port":99999,"token":"secret"}`} {
		t.Run(contents, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "mcp.json")
			require.NoError(t, os.WriteFile(path, []byte(contents), 0600))
			runtime, err := NewRuntime(path, New(&fakeLibrary{}, nil, nil))
			require.NoError(t, err)
			require.False(t, runtime.Status().Running)
			require.Contains(t, runtime.Status().Error, path)
			_, err = runtime.Update(true, 31201)
			require.Error(t, err)
			data, err := os.ReadFile(path)
			require.NoError(t, err)
			require.Equal(t, contents, string(data))
		})
	}
}

func TestCloseWithActiveStream(t *testing.T) {
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	port := listener.Addr().(*net.TCPAddr).Port
	require.NoError(t, listener.Close())
	runtime, err := NewRuntime(filepath.Join(t.TempDir(), "mcp.json"), New(&fakeLibrary{}, nil, nil))
	require.NoError(t, err)
	status, err := runtime.Update(true, port)
	require.NoError(t, err)
	connected := make(chan struct{}, 1)
	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(context.Background(), &mcp.StreamableClientTransport{Endpoint: "http://127.0.0.1:" + strconv.Itoa(port) + "/mcp", HTTPClient: &http.Client{Transport: bearerTransport{token: status.Token, connected: connected}}}, nil)
	require.NoError(t, err)
	defer func() { _ = client.Close() }()
	select {
	case <-connected:
	case <-time.After(2 * time.Second):
		t.Fatal("MCP SSE stream was not established")
	}
	done := make(chan struct{})
	go func() { runtime.Close(); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("MCP shutdown waited for the active stream")
	}
}
