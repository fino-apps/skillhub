package app

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/mcpconfig"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/pagination"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/google/uuid"
	"github.com/gorilla/mux"
	"github.com/stretchr/testify/require"
)

type testMcpTester struct{}

func (testMcpTester) Test(_ context.Context, config service.McpConnection) ([]service.McpTool, error) {
	if config.Env["TOKEN"] != "private-value" {
		return nil, service.ErrInvalid
	}
	return []service.McpTool{{Name: "example"}}, nil
}

func TestMcpHTTPKeepConflictPreservesFile(t *testing.T) {
	ctx := context.Background()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	require.NoError(t, err)
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "test.db")})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })
	require.NoError(t, dao.AutoMigrateMcpSyncTarget(provider))
	require.NoError(t, dao.AutoMigrateMcpSyncOperation(provider))
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	manager := service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), nil, nil)
	path := filepath.Join(dir, "config.json")
	contents := []byte(`{"mcpServers":{"example":{"command":"manual"}}}`)
	require.NoError(t, os.WriteFile(path, contents, 0600))
	journal := infrarepo.NewMcpSyncJournal(provider)
	manager.SetSynchronizer(&mcpconfig.Planner{Writer: &mcpconfig.Writer{Journal: journal, BackupDir: filepath.Join(dir, "backups")}, Sources: []mcpconfig.Source{{Client: "cursor", Path: path}}})
	saved, err := manager.Save(ctx, "", service.McpInput{Name: "example", Transport: "stdio", Command: "run"})
	require.NoError(t, err)
	sum := sha256.Sum256([]byte(path))
	id := uuid.NewString()
	op := model.McpSyncOperationSnapshot{ID: model.McpSyncOperationID(id), ServerId: saved.ID, PathKey: hex.EncodeToString(sum[:]), TargetPath: path, EntryName: "example", BeforeDigest: "before", AfterDigest: "after"}
	require.NoError(t, journal.Prepare(ctx, op, nil))
	require.NoError(t, journal.Finish(ctx, id, "conflict"))
	server := NewService(ServiceDeps{Mcp: manager})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{KeepMcpSyncConflictEndpoint: endpoint.MakeKeepMcpSyncConflictEndpoint(server)}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.ID+":keep-sync-conflict", strings.NewReader(`{"client":"cursor","operationId":"`+id+`"}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	actual, err := os.ReadFile(path)
	require.NoError(t, err)
	require.Equal(t, contents, actual)
	result, err := journal.Operation(ctx, id)
	require.NoError(t, err)
	require.Equal(t, "aborted", result.Status)
}

func TestMcpHTTPSync(t *testing.T) {
	ctx := context.Background()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	require.NoError(t, err)
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(dir, "test.db")})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })
	require.NoError(t, dao.AutoMigrateMcpSyncTarget(provider))
	require.NoError(t, dao.AutoMigrateMcpSyncOperation(provider))
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	manager := service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), nil, nil)
	path := filepath.Join(dir, "mcp.json")
	manager.SetSynchronizer(&mcpconfig.Planner{Writer: &mcpconfig.Writer{Journal: infrarepo.NewMcpSyncJournal(provider), BackupDir: filepath.Join(dir, "backups")}, Sources: []mcpconfig.Source{{Client: "cursor", Path: path}}})
	secret := "private-value"
	saved, err := manager.Save(ctx, "", service.McpInput{Name: "example", Transport: "stdio", Command: "run", Env: []service.McpVariable{{Name: "TOKEN", Value: &secret}}})
	require.NoError(t, err)
	server := NewService(ServiceDeps{Mcp: manager})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{PreviewMcpSyncEndpoint: endpoint.MakePreviewMcpSyncEndpoint(server), ApplyMcpSyncEndpoint: endpoint.MakeApplyMcpSyncEndpoint(server), RestoreMcpSyncEndpoint: endpoint.MakeRestoreMcpSyncEndpoint(server), ListMcpSyncHistoryEndpoint: endpoint.MakeListMcpSyncHistoryEndpoint(server), DeleteMcpSyncBackupEndpoint: endpoint.MakeDeleteMcpSyncBackupEndpoint(server)}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.ID+":preview-sync", strings.NewReader(`{"clients":["cursor"]}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.NotContains(t, response.Body.String(), secret)
	require.Contains(t, response.Body.String(), `"changedFields":["command","env"]`)
	require.Contains(t, response.Body.String(), `"backupDirectory"`)
	var preview struct {
		Token   string `json:"token"`
		Targets []struct {
			Status string `json:"status"`
		} `json:"targets"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &preview))
	require.Len(t, preview.Targets, 1)
	require.Equal(t, "add", preview.Targets[0].Status)
	_, err = os.Stat(path)
	require.ErrorIs(t, err, os.ErrNotExist)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.ID+":apply-sync", strings.NewReader(`{"token":"`+preview.Token+`"}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), "complete")
	require.NotContains(t, response.Body.String(), secret)
	var applied struct {
		Results []struct {
			OperationID string `json:"operationId"`
		} `json:"results"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &applied))
	require.Len(t, applied.Results, 1)
	require.NotEmpty(t, applied.Results[0].OperationID)
	contents, err := os.ReadFile(path)
	require.NoError(t, err)
	require.Contains(t, string(contents), secret)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.ID+":preview-sync", strings.NewReader(`{"clients":["cursor"],"remove":true}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), `"status":"remove"`)
	require.NotContains(t, response.Body.String(), secret)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/skillhub/v1/mcp-servers/"+saved.ID+"/sync-history", nil))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), applied.Results[0].OperationID)
	require.NotContains(t, response.Body.String(), secret)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.ID+":restore-sync", strings.NewReader(`{"client":"cursor","operationId":"`+applied.Results[0].OperationID+`"}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	var restored struct {
		OperationID string `json:"operationId"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &restored))
	require.NotEmpty(t, restored.OperationID)
	_, err = os.Stat(path)
	require.ErrorIs(t, err, os.ErrNotExist)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.ID+":delete-sync-backup", strings.NewReader(`{"client":"cursor","operationId":"`+restored.OperationID+`"}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	_, err = os.Stat(filepath.Join(dir, "backups", restored.OperationID+".bak"))
	require.ErrorIs(t, err, os.ErrNotExist)
}

func TestMcpHTTPCreateAndList(t *testing.T) {
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	server := NewService(ServiceDeps{Mcp: service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), testMcpTester{}, nil)})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{SaveMcpServerEndpoint: endpoint.MakeSaveMcpServerEndpoint(server), ListMcpServersEndpoint: endpoint.MakeListMcpServersEndpoint(server), TestMcpServerEndpoint: endpoint.MakeTestMcpServerEndpoint(server)}, nhttp.NewConfig())
	body := `{"server":{"name":"test","transport":"stdio","command":"npx","args":["example"],"env":[{"name":"TOKEN","value":"private-value"}]}}`
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers:save", strings.NewReader(body)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.NotContains(t, response.Body.String(), "private-value")
	var saved struct {
		Server struct {
			ID string `json:"id"`
		} `json:"server"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &saved))
	require.NotEmpty(t, saved.Server.ID)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers/"+saved.Server.ID+":test", strings.NewReader("{}")))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), "example")
	require.NotContains(t, response.Body.String(), "private-value")
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/skillhub/v1/mcp-servers", nil))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), "TOKEN")
	require.NotContains(t, response.Body.String(), "private-value")
}

func TestMcpHTTPScanImport(t *testing.T) {
	home := t.TempDir()
	require.NoError(t, os.Mkdir(filepath.Join(home, ".cursor"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(home, ".cursor", "mcp.json"), []byte(`{"mcpServers":{"example":{"command":"npx","env":{"TOKEN":"private-value"}}}}`), 0600))
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	server := NewService(ServiceDeps{Mcp: service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), nil, mcpconfig.NewScanner(home, ""))})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{ScanMcpClientsEndpoint: endpoint.MakeScanMcpClientsEndpoint(server), ImportMcpCandidateEndpoint: endpoint.MakeImportMcpCandidateEndpoint(server)}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-clients:scan", strings.NewReader("{}")))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.NotContains(t, response.Body.String(), "private-value")
	var scan struct {
		Sources []struct {
			Client     string `json:"client"`
			Candidates []struct {
				Token string `json:"token"`
			} `json:"candidates"`
		} `json:"sources"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &scan))
	var token string
	for _, source := range scan.Sources {
		if source.Client == "cursor" {
			require.Len(t, source.Candidates, 1)
			token = source.Candidates[0].Token
		}
	}
	require.NotEmpty(t, token)
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers:import", strings.NewReader(`{"token":"`+token+`"}`)))
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	require.Contains(t, response.Body.String(), "example")
	require.NotContains(t, response.Body.String(), "private-value")
	response = httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/mcp-servers:import", strings.NewReader(`{"token":"`+token+`"}`)))
	require.NotEqual(t, http.StatusOK, response.Code)
}

func TestSkillhubMcpConnection(t *testing.T) {
	server := NewService(ServiceDeps{McpCommand: "/Applications/Skill Hub.app/Contents/Resources/skillhub-mcp"})
	response, err := server.GetSkillhubMcp(context.Background(), &pb.GetSkillhubMcpRequest{})
	require.NoError(t, err)
	require.True(t, response.Available)
	require.Equal(t, "/Applications/Skill Hub.app/Contents/Resources/skillhub-mcp", response.Command)
	without, err := NewService(ServiceDeps{}).GetSkillhubMcp(context.Background(), &pb.GetSkillhubMcpRequest{})
	require.NoError(t, err)
	require.False(t, without.Available)
}

func TestMcpAccessHTTP(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{Driver: db.SqliteDriver, DSN: filepath.Join(t.TempDir(), "access.db")})
	require.NoError(t, err)
	t.Cleanup(func() { _ = provider.Close() })
	require.NoError(t, dao.AutoMigrateMcpAccessSettings(provider))
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	manager := service.NewMcpManager(infrarepo.NewMemoryMcpServerRepo(codec), nil, nil)
	library := service.NewLibrary(service.LibraryDeps{Store: infrarepo.NewLibrary(infrarepo.LibraryDeps{DB: provider, PageTokenCodec: codec})})
	defer library.Close()
	server := NewService(ServiceDeps{Mcp: manager, Library: library})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{GetMcpAccessEndpoint: endpoint.MakeGetMcpAccessEndpoint(server), SetMcpAccessEndpoint: endpoint.MakeSetMcpAccessEndpoint(server)}, nhttp.NewConfig())
	call := func(method, body string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(method, "/skillhub/v1/mcp-access", strings.NewReader(body)))
		return response
	}
	response := call(http.MethodGet, "")
	require.Equal(t, http.StatusOK, response.Code)
	require.NotContains(t, response.Body.String(), "true")
	response = call(http.MethodPut, `{}`)
	require.NotEqual(t, http.StatusOK, response.Code)
	response = call(http.MethodPut, `{"metadataWriteEnabled":true}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	enabled, err := library.McpMetadataWriteEnabled(ctx)
	require.NoError(t, err)
	require.True(t, enabled)
	response = call(http.MethodPut, `{"metadataWriteEnabled":false}`)
	require.Equal(t, http.StatusOK, response.Code, response.Body.String())
	enabled, err = library.McpMetadataWriteEnabled(ctx)
	require.NoError(t, err)
	require.False(t, enabled)
}
