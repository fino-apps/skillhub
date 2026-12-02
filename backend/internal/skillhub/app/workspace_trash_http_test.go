package app

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/gorilla/mux"
	"github.com/stretchr/testify/require"
)

func TestListWorkspaceTrashHTTP(t *testing.T) {
	root := t.TempDir()
	recovered := filepath.Join(root, ".skillhub-trash", "123", "old-skill")
	require.NoError(t, os.MkdirAll(recovered, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(recovered, "SKILL.md"), []byte("---\nname: old-skill\ndescription: test\n---\n"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(filepath.Dir(recovered), "metadata.json"), []byte(`{"OriginalPath":"old-skill","DeletedAt":"2026-01-01T00:00:00Z"}`), 0600))
	library := service.NewLibrary(service.LibraryDeps{SnapshotDir: t.TempDir()})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{ListWorkspaceTrashEndpoint: endpoint.MakeListWorkspaceTrashEndpoint(NewService(ServiceDeps{Library: library}))}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/skillhub/v1/workspaces/trash?directory="+url.QueryEscape(root), nil))
	require.Equal(t, http.StatusOK, response.Code)
	require.Contains(t, response.Body.String(), `"originalPath":"old-skill"`)
	require.Contains(t, response.Body.String(), `"path":".skillhub-trash/123"`)
}
