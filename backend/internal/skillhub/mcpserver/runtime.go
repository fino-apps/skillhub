package mcpserver

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type Settings struct {
	Enabled bool   `json:"enabled"`
	Port    int    `json:"port"`
	Token   string `json:"token"`
}

type Status struct {
	Settings
	Running bool
	Error   string
}

type ConnectedClient struct {
	Name        string
	Version     string
	ActiveCount int
	LastSeenAt  time.Time
}

type Runtime struct {
	mu          sync.Mutex
	path        string
	settings    Settings
	server      *http.Server
	handler     http.Handler
	mcp         *mcp.Server
	failure     string
	configError string
	clientsMu   sync.Mutex
	clients     map[string]ConnectedClient
}

func NewRuntime(path string, server *mcp.Server) (*Runtime, error) {
	r := &Runtime{
		path: path,
		settings: Settings{
			Enabled: true,
			Port:    31201,
		},
		mcp: server,
		handler: mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server {
			return server
		}, nil),
		clients: make(map[string]ConnectedClient),
	}
	if server != nil {
		server.AddReceivingMiddleware(r.trackClientMiddleware)
	}

	invalid := func(err error) (*Runtime, error) {
		r.settings = Settings{Port: 31201}
		r.configError = fmt.Sprintf("MCP 配置不可用，请检查或备份后修复 %s，然后重启 skillhub：%v", path, err)
		r.failure = r.configError
		return r, nil
	}

	data, err := os.ReadFile(path) // #nosec G304 -- path is the application-configured MCP settings file.
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return invalid(err)
	}
	if err == nil {
		if err := json.Unmarshal(data, &r.settings); err != nil {
			return invalid(err)
		}
	}

	if r.settings.Port < 1 || r.settings.Port > 65535 {
		return invalid(errors.New("MCP 端口无效"))
	}
	if r.settings.Token == "" {
		r.settings.Token = rand.Text()
		if err := r.save(r.settings); err != nil {
			return invalid(err)
		}
	}

	if r.settings.Enabled {
		if err := r.start(r.settings); err != nil {
			r.failure = err.Error()
		}
	}
	return r, nil
}

func (r *Runtime) save(s Settings) error {
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(r.path), ".mcp-settings-*")
	if err != nil {
		return err
	}
	name := f.Name()
	defer func() {
		_ = os.Remove(name)
	}()

	if err := f.Chmod(0600); err != nil {
		_ = f.Close()
		return err
	}
	if _, err := f.Write(data); err != nil {
		_ = f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}

	return os.Rename(name, r.path)
}

func (r *Runtime) currentToken() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.settings.Token
}

func (r *Runtime) start(s Settings) error {
	host := net.JoinHostPort("127.0.0.1", strconv.Itoa(s.Port))
	listener, err := net.Listen("tcp4", host)
	if err != nil {
		return fmt.Errorf("MCP 端口无法监听: %w", err)
	}

	handler := http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if req.Host != host || (req.Header.Get("Origin") != "" && req.Header.Get("Origin") != "http://"+host) {
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}

		if subtle.ConstantTimeCompare([]byte(req.Header.Get("Authorization")), []byte("Bearer "+r.currentToken())) != 1 {
			http.Error(w, "Unauthorized", http.StatusUnauthorized)
			return
		}

		if req.URL.Path != "/mcp" {
			http.NotFound(w, req)
			return
		}
		r.handler.ServeHTTP(w, req)
	})
	srv := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
	}
	r.server = srv
	go func() {
		err := srv.Serve(listener)
		r.mu.Lock()
		defer r.mu.Unlock()
		if r.server == srv {
			r.server = nil
			if !errors.Is(err, http.ErrServerClosed) {
				r.failure = "MCP 服务已停止"
			}
		}
	}()
	return nil
}

func (r *Runtime) Status() Status {
	r.mu.Lock()
	defer r.mu.Unlock()
	return Status{
		Settings: r.settings,
		Running:  r.server != nil,
		Error:    r.failure,
	}
}

func (r *Runtime) Update(enabled bool, port int) (Status, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.configError != "" {
		return Status{}, errors.New(r.configError)
	}

	if port < 1 || port > 65535 {
		return Status{}, errors.New("端口必须在 1 到 65535 之间")
	}
	next := r.settings
	next.Enabled = enabled
	next.Port = port
	old := r.server

	if enabled && (old == nil || port != r.settings.Port) {
		if err := r.start(next); err != nil {
			return Status{}, err
		}
	}

	if err := r.save(next); err != nil {
		if r.server != old && r.server != nil {
			_ = r.server.Close()
			r.server = old
		}
		return Status{}, err
	}

	if old != nil && (!enabled || old != r.server) {
		_ = old.Close()
		if old == r.server {
			r.server = nil
		}
	}
	r.settings = next
	r.failure = ""

	return Status{
		Settings: next,
		Running:  r.server != nil,
	}, nil
}

// RotateToken generates and persists a new Bearer token without restarting the listener.
func (r *Runtime) RotateToken() (Status, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.configError != "" {
		return Status{}, errors.New(r.configError)
	}

	next := r.settings
	next.Token = rand.Text()
	if err := r.save(next); err != nil {
		return Status{}, err
	}
	r.settings = next
	r.failure = ""

	return Status{
		Settings: next,
		Running:  r.server != nil,
	}, nil
}

func (r *Runtime) Close() {
	r.mu.Lock()
	server := r.server
	r.server = nil
	r.mu.Unlock()

	if server == nil {
		return
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	done := make(chan error, 1)
	go func() {
		done <- server.Shutdown(ctx)
	}()
	go func() {
		for session := range r.mcp.Sessions() {
			_ = session.Close()
		}
	}()
	if err := <-done; err != nil {
		_ = server.Close()
	}
}

func (r *Runtime) trackClientMiddleware(next mcp.MethodHandler) mcp.MethodHandler {
	return func(ctx context.Context, method string, req mcp.Request) (mcp.Result, error) {
		result, err := next(ctx, method, req)
		if session, ok := req.GetSession().(*mcp.ServerSession); ok {
			if params := session.InitializeParams(); params != nil && params.ClientInfo != nil {
				r.recordClient(params.ClientInfo.Name, params.ClientInfo.Version)
			}
		}
		return result, err
	}
}

func (r *Runtime) recordClient(name, version string) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || strings.EqualFold(trimmed, "skillhub") {
		return
	}

	key := strings.ToLower(trimmed)

	r.clientsMu.Lock()
	defer r.clientsMu.Unlock()

	r.clients[key] = ConnectedClient{
		Name:       trimmed,
		Version:    strings.TrimSpace(version),
		LastSeenAt: time.Now().UTC(),
	}
}

func (r *Runtime) ConnectedClients() []ConnectedClient {
	r.clientsMu.Lock()
	byKey := make(map[string]ConnectedClient, len(r.clients))
	for key, client := range r.clients {
		byKey[key] = client
	}
	r.clientsMu.Unlock()

	if r.mcp != nil {
		for session := range r.mcp.Sessions() {
			params := session.InitializeParams()
			if params == nil || params.ClientInfo == nil {
				continue
			}
			trimmed := strings.TrimSpace(params.ClientInfo.Name)
			if trimmed == "" || strings.EqualFold(trimmed, "skillhub") {
				continue
			}

			key := strings.ToLower(trimmed)
			entry := byKey[key]
			entry.Name = trimmed
			if version := strings.TrimSpace(params.ClientInfo.Version); version != "" {
				entry.Version = version
			}
			entry.ActiveCount++
			if entry.LastSeenAt.IsZero() {
				entry.LastSeenAt = time.Now().UTC()
			}
			byKey[key] = entry
		}
	}

	result := make([]ConnectedClient, 0, len(byKey))
	for _, client := range byKey {
		result = append(result, client)
	}
	sort.Slice(result, func(i, j int) bool {
		if (result[i].ActiveCount > 0) != (result[j].ActiveCount > 0) {
			return result[i].ActiveCount > 0
		}
		if !result[i].LastSeenAt.Equal(result[j].LastSeenAt) {
			return result[i].LastSeenAt.After(result[j].LastSeenAt)
		}
		return result[i].Name < result[j].Name
	})
	return result
}
