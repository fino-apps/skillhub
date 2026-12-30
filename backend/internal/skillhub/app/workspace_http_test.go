package app

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/gorilla/mux"
	"github.com/stretchr/testify/require"
)

func TestScanProjectHTTPNestedSkillCollection(t *testing.T) {
	root := t.TempDir()
	skill := filepath.Join(root, "generator", "templates", "skills", ".optional", "example")
	require.NoError(t, os.MkdirAll(skill, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(skill, "SKILL.md"), []byte("---\nname: example\n---\n"), 0600))

	server := NewService(ServiceDeps{})
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{
		ScanProjectEndpoint: endpoint.MakeScanProjectEndpoint(server),
	}, nhttp.NewConfig())
	body, err := json.Marshal(map[string]string{"projectPath": root})
	require.NoError(t, err)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, localHTTPRequest(http.MethodPost, "/skillhub/v1/projects:scan", strings.NewReader(string(body))))

	require.Equal(t, http.StatusOK, response.Code)
	require.Contains(t, response.Body.String(), `"path":"generator/templates/skills/.optional/example"`)
}

func TestScanProjectHTTPResolvesAliases(t *testing.T) {
	root := t.TempDir()
	link := filepath.Join(root, "alias")
	require.NoError(t, os.Symlink(root, link))

	body, err := json.Marshal(map[string]any{
		"projectPath": root,
		"resolveDirectories": []string{
			filepath.Join(root, "skills"),
			filepath.Join(link, "skills"),
		},
	})
	require.NoError(t, err)
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{
		ScanProjectEndpoint: endpoint.MakeScanProjectEndpoint(NewService(ServiceDeps{})),
	}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, localHTTPRequest(http.MethodPost, "/skillhub/v1/projects:scan", strings.NewReader(string(body))))

	require.Equal(t, http.StatusOK, response.Code)
	var result struct {
		ResolvedDirectories []string `json:"resolvedDirectories"`
	}
	require.NoError(t, json.Unmarshal(response.Body.Bytes(), &result))
	require.Len(t, result.ResolvedDirectories, 2)
	require.Equal(t, result.ResolvedDirectories[0], result.ResolvedDirectories[1])
}
