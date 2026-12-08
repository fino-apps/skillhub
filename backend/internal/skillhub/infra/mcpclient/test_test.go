package mcpclient

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func TestHelperProcess(t *testing.T) {
	if os.Getenv("SKILLHUB_TEST_MCP") == "" {
		return
	}
	if os.Getenv("SKILLHUB_TEST_MCP") == "hang" {
		time.Sleep(time.Minute)
		os.Exit(1)
	}
	server := mcp.NewServer(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	name := os.Getenv("SKILLHUB_TEST_TOOL")
	mcp.AddTool(server, &mcp.Tool{Name: name, Description: "example tool"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, any, error) {
		return nil, nil, nil
	})
	if err := server.Run(context.Background(), &mcp.StdioTransport{}); err != nil {
		os.Exit(1)
	}
	os.Exit(0)
}

func TestStdioConnection(t *testing.T) {
	tools, err := (Tester{}).Test(context.Background(), service.McpConnection{
		Transport: "stdio",
		Command:   os.Args[0],
		Args:      []string{"-test.run=^TestHelperProcess$"},
		Env: map[string]string{
			"SKILLHUB_TEST_MCP":  "yes",
			"SKILLHUB_TEST_TOOL": "example",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(tools) != 1 || tools[0].Name != "example" || tools[0].Description != "example tool" {
		t.Fatalf("unexpected tools: %#v", tools)
	}
}

func TestStdioCancellation(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()

	_, err := (Tester{}).Test(ctx, service.McpConnection{
		Transport: "stdio",
		Command:   os.Args[0],
		Args:      []string{"-test.run=^TestHelperProcess$"},
		Env:       map[string]string{"SKILLHUB_TEST_MCP": "hang"},
	})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected deadline, got %v", err)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return fn(req)
}

func TestHTTPConnection(t *testing.T) {
	server := mcp.NewServer(&mcp.Implementation{Name: "test", Version: "1"}, nil)
	mcp.AddTool(server, &mcp.Tool{Name: "remote_tool"}, func(context.Context, *mcp.CallToolRequest, struct{}) (*mcp.CallToolResult, any, error) {
		return nil, nil, nil
	})
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{JSONResponse: true})
	transport := roundTripFunc(func(req *http.Request) (*http.Response, error) {
		if req.Header.Get("Authorization") != "Bearer example" {
			t.Error("missing configured header")
		}
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		return response.Result(), nil
	})
	tools, err := (Tester{HTTPTransport: transport}).Test(context.Background(), service.McpConnection{Transport: "http", URL: "https://example.test/mcp", Headers: map[string]string{"Authorization": "Bearer example"}})
	if err != nil || len(tools) != 1 || tools[0].Name != "remote_tool" {
		t.Fatalf("remote test: %#v %v", tools, err)
	}
}

func TestHTTPAuthenticationFailure(t *testing.T) {
	transport := roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusUnauthorized, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("private response"))}, nil
	})
	_, err := (Tester{HTTPTransport: transport}).Test(context.Background(), service.McpConnection{Transport: "http", URL: "https://example.test/mcp"})
	if !errors.Is(err, service.ErrMcpAuthentication) {
		t.Fatalf("expected authentication failure, got %v", err)
	}
}
