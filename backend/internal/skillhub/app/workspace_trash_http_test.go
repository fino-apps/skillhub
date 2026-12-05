package app

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/gorilla/mux"
	"github.com/stretchr/testify/require"
)

type trashHTTPStore struct{ repo.Library }

func (trashHTTPStore) WorkspaceLink(_ context.Context, directory string) (repo.WorkspaceLink, error) {
	return repo.WorkspaceLink{
		ID:        "test-link",
		Directory: directory,
		SkillID:   "test-skill",
	}, nil
}
func (trashHTTPStore) DeleteWorkspaceLink(context.Context, string) error {
	return nil
}
func (trashHTTPStore) PutWorkspaceLink(context.Context, repo.WorkspaceLink) error {
	return errors.New("link write failed")
}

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
	require.Contains(t, response.Body.String(), `"state":"ready"`)
}

func TestRestoreWorkspaceTrashHTTPPartialSuccess(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "test-skill")
	require.NoError(t, os.Mkdir(dir, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: test-skill\ndescription: test\n---\n"), 0600))
	library := service.NewLibrary(service.LibraryDeps{
		Store:       trashHTTPStore{},
		SnapshotDir: t.TempDir(),
	})
	_, digest, err := service.Archive(dir)
	require.NoError(t, err)
	_, err = library.ManageWorkspaceSkill(context.Background(), "delete", root, "", "", "", "", "test-skill", digest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	body, err := json.Marshal(map[string]string{
		"action":    "restore",
		"directory": root,
		"path":      items[0].Path,
	})
	require.NoError(t, err)
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{ManageWorkspaceSkillEndpoint: endpoint.MakeManageWorkspaceSkillEndpoint(NewService(ServiceDeps{Library: library}))}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/workspaces/skill:manage", strings.NewReader(string(body))))
	require.Equal(t, http.StatusOK, response.Code)
	require.Contains(t, response.Body.String(), `"warning"`)
	require.Contains(t, response.Body.String(), "文件已恢复")
	require.DirExists(t, dir)
}

func TestPurgeWorkspaceTrashHTTPPermissionFailure(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "test-skill")
	locked := filepath.Join(dir, "locked")
	require.NoError(t, os.MkdirAll(locked, 0700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: test-skill\ndescription: test\n---\n"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(locked, "file"), []byte("test"), 0600))
	library := service.NewLibrary(service.LibraryDeps{
		Store:       trashHTTPStore{},
		SnapshotDir: t.TempDir(),
	})
	_, digest, err := service.Archive(dir)
	require.NoError(t, err)
	recovered, err := library.ManageWorkspaceSkill(context.Background(), "delete", root, "", "", "", "", "test-skill", digest)
	require.NoError(t, err)
	items, err := library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	locked = filepath.Join(recovered, "locked")
	require.NoError(t, os.Chmod(locked, 0500))
	t.Cleanup(func() {
		_ = os.Chmod(locked, 0700)
	})
	body, err := json.Marshal(map[string]string{
		"action":    "purge",
		"directory": root,
		"path":      items[0].Path,
	})
	require.NoError(t, err)
	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{ManageWorkspaceSkillEndpoint: endpoint.MakeManageWorkspaceSkillEndpoint(NewService(ServiceDeps{Library: library}))}, nhttp.NewConfig())
	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/skillhub/v1/workspaces/skill:manage", strings.NewReader(string(body))))
	require.Contains(t, response.Body.String(), "清理未完成")
	require.Contains(t, response.Body.String(), "访问权限")
	require.NotContains(t, response.Body.String(), locked)
	items, err = library.ListWorkspaceTrash(root)
	require.NoError(t, err)
	require.Len(t, items, 1)
	require.Equal(t, "purging", items[0].State)
	require.FileExists(t, items[0].SnapshotPath)
	require.NoError(t, os.Chmod(locked, 0700))
	_, err = library.ManageWorkspaceSkill(context.Background(), "purge", root, "", "", "", "", items[0].Path, "")
	require.NoError(t, err)
}
