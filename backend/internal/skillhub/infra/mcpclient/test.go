// Package mcpclient tests explicitly selected MCP server configurations.
package mcpclient

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"sort"
	"sync/atomic"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const responseLimit = 8 << 20

type Tester struct {
	HTTPTransport http.RoundTripper
	EnvProvider   func([]string) []string
}

type limitedReadCloser struct {
	io.Reader
	io.Closer
}

type headerTransport struct {
	base       http.RoundTripper
	headers    map[string]string
	authFailed *atomic.Bool
}

func (t headerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.Header = req.Header.Clone()
	for key, value := range t.headers {
		clone.Header.Set(key, value)
	}

	response, err := t.base.RoundTrip(clone)
	if err != nil {
		return nil, err
	}

	if response.StatusCode == http.StatusUnauthorized || response.StatusCode == http.StatusForbidden {
		_ = response.Body.Close()
		t.authFailed.Store(true)
		return nil, service.ErrMcpAuthentication
	}

	response.Body = limitedReadCloser{
		Reader: io.LimitReader(response.Body, responseLimit),
		Closer: response.Body,
	}
	return response, nil
}

func (tester Tester) Test(ctx context.Context, config service.McpConnection) ([]service.McpTool, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	var transport mcp.Transport
	var command *exec.Cmd
	var authFailed atomic.Bool

	switch config.Transport {
	case "stdio":
		command = exec.CommandContext(ctx, config.Command, config.Args...) // #nosec G204 -- user-configured MCP stdio command executed directly without a shell.
		configureProcess(command)
		command.Stderr = io.Discard
		env := os.Environ()
		if tester.EnvProvider != nil {
			env = tester.EnvProvider(env)
		}
		for key, value := range config.Env {
			env = append(env, key+"="+value)
		}
		command.Env = env

		stdin, err := command.StdinPipe()
		if err != nil {
			return nil, err
		}

		stdout, err := command.StdoutPipe()
		if err != nil {
			return nil, err
		}

		if err := command.Start(); err != nil {
			return nil, err
		}
		defer func() {
			cancel()
			stopProcess(command)
			_ = command.Wait()
		}()

		transport = &mcp.IOTransport{
			Reader: limitedReadCloser{
				Reader: io.LimitReader(stdout, responseLimit),
				Closer: stdout,
			},
			Writer: stdin,
		}
	case "http":
		base := tester.HTTPTransport
		if base == nil {
			base = http.DefaultTransport
		}

		client := &http.Client{
			Timeout: 15 * time.Second,
			Transport: headerTransport{
				base:       base,
				headers:    config.Headers,
				authFailed: &authFailed,
			},
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
		transport = &mcp.StreamableClientTransport{
			Endpoint:             config.URL,
			HTTPClient:           client,
			MaxRetries:           -1,
			DisableStandaloneSSE: true,
		}
	default:
		return nil, errors.New("unsupported transport")
	}

	client := mcp.NewClient(&mcp.Implementation{
		Name:    "skillhub",
		Version: "1.0.0",
	}, nil)
	session, err := client.Connect(ctx, transport, nil)
	if err != nil {
		if authFailed.Load() {
			return nil, service.ErrMcpAuthentication
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, err
	}
	defer func() {
		_ = session.Close()
	}()

	var tools []service.McpTool
	for tool, err := range session.Tools(ctx, nil) {
		if err != nil {
			if authFailed.Load() {
				return nil, service.ErrMcpAuthentication
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
			return nil, err
		}

		if len(tools) == 500 {
			return nil, errors.New("too many tools")
		}

		if len(tool.Name) > 256 || len(tool.Description) > 4096 {
			return nil, errors.New("invalid tool metadata")
		}

		tools = append(tools, service.McpTool{
			Name:        tool.Name,
			Description: tool.Description,
		})
	}

	sort.Slice(tools, func(i, j int) bool {
		return tools[i].Name < tools[j].Name
	})
	return tools, nil
}
