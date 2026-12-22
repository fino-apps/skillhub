package app

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/api/endpoint"
	apihttp "github.com/fino-apps/skillhub/backend/internal/skillhub/api/http"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	infrarepo "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	"github.com/fino-io/finokit/db"
	nhttp "github.com/fino-io/gokit/transport/http"
	"github.com/gorilla/mux"
)

func TestSkillUsageHTTPFlow(t *testing.T) {
	home := t.TempDir()
	projectDir := filepath.Join(home, "code", "demo")
	if err := os.MkdirAll(filepath.Join(projectDir, ".agents", "skills", "fino"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projectDir, ".agents", "skills", "fino", "SKILL.md"), []byte("# fino"), 0o644); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	windowStart := now.UTC().Truncate(5 * time.Minute).Add(-15 * time.Minute)
	ts := windowStart.Format(time.RFC3339)
	claudeDir := filepath.Join(home, ".claude", "projects", "demo")
	if err := os.MkdirAll(claudeDir, 0o755); err != nil {
		t.Fatal(err)
	}
	logLine := `{"type":"assistant","sessionId":"http-sess-1","cwd":"` + projectDir + `","timestamp":"` + ts + `","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"` + filepath.Join(projectDir, ".agents", "skills", "fino", "SKILL.md") + `"}}]}}` + "\n"
	if err := os.WriteFile(filepath.Join(claudeDir, "http-sess-1.jsonl"), []byte(logLine), 0o644); err != nil {
		t.Fatal(err)
	}

	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "usage-test.db"),
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = provider.Close() })
	if err := dao.AutoMigrateSkillUsageSettings(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateSkillUsageCursor(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateSkillUsageEvent(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateSkill(provider); err != nil {
		t.Fatal(err)
	}
	if err := dao.AutoMigrateWorkspaceLink(provider); err != nil {
		t.Fatal(err)
	}

	libraryRepo := infrarepo.NewLibrary(infrarepo.LibraryDeps{DB: provider})
	usageService := service.NewUsageService(service.UsageServiceDeps{
		Store:   infrarepo.NewSkillUsageStore(provider),
		Library: libraryRepo,
		HomeDir: home,
		Now:     func() time.Time { return now },
	})
	server := NewService(ServiceDeps{Usage: usageService})

	router := mux.NewRouter()
	apihttp.RegisterHttpHandler(router, endpoint.Endpoints{
		GetSkillUsageSettingsEndpoint:     endpoint.MakeGetSkillUsageSettingsEndpoint(server),
		SetSkillUsageSettingsEndpoint:     endpoint.MakeSetSkillUsageSettingsEndpoint(server),
		ScanSkillUsageEndpoint:            endpoint.MakeScanSkillUsageEndpoint(server),
		ClearSkillUsageEndpoint:           endpoint.MakeClearSkillUsageEndpoint(server),
		DeleteSkillUsageWorkspaceEndpoint: endpoint.MakeDeleteSkillUsageWorkspaceEndpoint(server),
		SetSkillUsageExclusionEndpoint:    endpoint.MakeSetSkillUsageExclusionEndpoint(server),
		GetSkillUsageStatsEndpoint:        endpoint.MakeGetSkillUsageStatsEndpoint(server),
	}, nhttp.NewConfig())

	// 1. 开启统计
	putBody := bytes.NewBufferString(`{"enabled":true,"clients":["claude","codex"],"lookbackDays":30}`)
	putReq := httptest.NewRequest(http.MethodPut, "http://127.0.0.1/skillhub/v1/usage/settings", putBody)
	putReq.Header.Set("Content-Type", "application/json")
	putResp := httptest.NewRecorder()
	router.ServeHTTP(putResp, putReq)
	if putResp.Code != http.StatusOK {
		t.Fatalf("PUT settings status=%d body=%s", putResp.Code, putResp.Body.String())
	}

	// 2. 执行扫描
	scanReq := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/skillhub/v1/usage/scan", bytes.NewBufferString(`{"force":false}`))
	scanReq.Header.Set("Content-Type", "application/json")
	scanResp := httptest.NewRecorder()
	router.ServeHTTP(scanResp, scanReq)
	if scanResp.Code != http.StatusOK {
		t.Fatalf("POST scan status=%d body=%s", scanResp.Code, scanResp.Body.String())
	}
	var scanPayload struct {
		NewEvents int `json:"newEvents"`
	}
	if err := json.Unmarshal(scanResp.Body.Bytes(), &scanPayload); err != nil {
		t.Fatal(err)
	}
	if scanPayload.NewEvents != 1 {
		t.Fatalf("expected 1 new event, got %d", scanPayload.NewEvents)
	}

	// 3. 查询统计结果
	statsReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/skillhub/v1/usage/stats?days=7&groupBy=client", nil)
	statsResp := httptest.NewRecorder()
	router.ServeHTTP(statsResp, statsReq)
	if statsResp.Code != http.StatusOK {
		t.Fatalf("GET stats status=%d body=%s", statsResp.Code, statsResp.Body.String())
	}
	var statsPayload struct {
		TotalCalls int64 `json:"totalCalls"`
		Ranking    []struct {
			SkillName string `json:"skillName"`
			Calls     int64  `json:"calls"`
		} `json:"ranking"`
	}
	if err := json.Unmarshal(statsResp.Body.Bytes(), &statsPayload); err != nil {
		t.Fatal(err)
	}
	if statsPayload.TotalCalls != 1 || len(statsPayload.Ranking) != 1 || statsPayload.Ranking[0].SkillName != "fino" {
		t.Fatalf("unexpected stats payload: %s", statsResp.Body.String())
	}

	// 3.1 追加一次独立的用户级读取，重建后应保留两次调用。
	userSkillDir := filepath.Join(home, ".agents", "skills", "fino")
	if err := os.MkdirAll(userSkillDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userSkillDir, "SKILL.md"), []byte("# user fino"), 0o644); err != nil {
		t.Fatal(err)
	}
	tsLater := windowStart.Add(time.Minute).Format(time.RFC3339)
	extraLine := `{"type":"assistant","sessionId":"http-sess-1","cwd":"` + projectDir + `","timestamp":"` + tsLater + `","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"` + filepath.Join(userSkillDir, "SKILL.md") + `"}}]}}` + "\n"
	logFile := filepath.Join(claudeDir, "http-sess-1.jsonl")
	f, err := os.OpenFile(logFile, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(extraLine); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	forceScanReq := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/skillhub/v1/usage/scan", bytes.NewBufferString(`{"force":true}`))
	forceScanReq.Header.Set("Content-Type", "application/json")
	forceScanResp := httptest.NewRecorder()
	router.ServeHTTP(forceScanResp, forceScanReq)
	if forceScanResp.Code != http.StatusOK {
		t.Fatalf("POST force scan status=%d body=%s", forceScanResp.Code, forceScanResp.Body.String())
	}
	var forcePayload struct {
		NewEvents int `json:"newEvents"`
	}
	if err := json.Unmarshal(forceScanResp.Body.Bytes(), &forcePayload); err != nil {
		t.Fatal(err)
	}
	if forcePayload.NewEvents != 2 {
		t.Fatalf("expected 2 rebuilt events, got %d", forcePayload.NewEvents)
	}

	projectStatsReq := httptest.NewRequest(http.MethodGet, "http://127.0.0.1/skillhub/v1/usage/stats?days=7&groupBy=client&workspaceScope=project", nil)
	projectStatsResp := httptest.NewRecorder()
	router.ServeHTTP(projectStatsResp, projectStatsReq)
	if projectStatsResp.Code != http.StatusOK {
		t.Fatalf("GET project stats status=%d body=%s", projectStatsResp.Code, projectStatsResp.Body.String())
	}
	var projectStats struct {
		TotalCalls int64 `json:"totalCalls"`
	}
	if err := json.Unmarshal(projectStatsResp.Body.Bytes(), &projectStats); err != nil {
		t.Fatal(err)
	}
	if projectStats.TotalCalls != 1 {
		t.Fatalf("expected project scope preserved with 1 call, got %d", projectStats.TotalCalls)
	}

	// 删除指定工作区时保留其他作用域的记录和扫描游标。
	store := infrarepo.NewSkillUsageStore(provider)
	_, err = store.UpsertEvents(context.Background(), []domainrepo.UsageEventRecord{{
		ID:             domainrepo.UsageEventIDPrefix + "other-scope",
		SkillName:      "other",
		Client:         "claude",
		SessionID:      "other",
		WorkspacePath:  projectDir,
		WorkspaceScope: "user",
		OccurredAt:     now.Unix(),
		DayKey:         now.Format("2006-01-02"),
	}})
	if err != nil {
		t.Fatal(err)
	}
	body, err := json.Marshal(map[string]string{
		"workspacePath":  projectDir,
		"workspaceScope": "project",
	})
	if err != nil {
		t.Fatal(err)
	}
	deleteReq := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/skillhub/v1/usage/workspace:delete", bytes.NewReader(body))
	deleteReq.Header.Set("Content-Type", "application/json")
	deleteResp := httptest.NewRecorder()
	router.ServeHTTP(deleteResp, deleteReq)
	if deleteResp.Code != http.StatusOK {
		t.Fatalf("delete status=%d body=%s", deleteResp.Code, deleteResp.Body.String())
	}
	var deleted struct {
		DeletedCount int64 `json:"deletedCount"`
	}
	if err := json.Unmarshal(deleteResp.Body.Bytes(), &deleted); err != nil || deleted.DeletedCount != 2 {
		t.Fatalf("delete response=%s err=%v", deleteResp.Body.String(), err)
	}
	remaining, err := store.ListEvents(context.Background(), domainrepo.UsageEventQuery{})
	if err != nil || len(remaining) != 1 || remaining[0].WorkspaceScope != "user" {
		t.Fatalf("remaining=%+v err=%v", remaining, err)
	}
	scanResult, err := usageService.Scan(context.Background(), false)
	if err != nil || scanResult.NewEvents != 0 {
		t.Fatalf("incremental scan=%+v err=%v", scanResult, err)
	}

	// 用户级技能在项目中调用时，可通过会话工作目录查询。
	_, err = store.UpsertEvents(context.Background(), []domainrepo.UsageEventRecord{{
		ID:             domainrepo.UsageEventIDPrefix + "global-in-project",
		SkillName:      "global",
		Client:         "claude",
		SessionID:      "global-session",
		WorkspacePath:  userSkillDir,
		WorkspaceScope: "user",
		ProjectPath:    projectDir,
		OccurredAt:     now.Unix(),
		DayKey:         now.Format("2006-01-02"),
	}})
	if err != nil {
		t.Fatal(err)
	}
	projectEvents, err := store.ListEvents(context.Background(), domainrepo.UsageEventQuery{
		WorkspacePath:  projectDir,
		WorkspaceScope: "project",
	})
	if err != nil || len(projectEvents) != 1 || projectEvents[0].ID != domainrepo.UsageEventIDPrefix+"global-in-project" {
		t.Fatalf("project events=%+v err=%v", projectEvents, err)
	}

	// 排除后全量重扫不应恢复记录，恢复后可重新扫描。
	exclusionBody, err := json.Marshal(map[string]interface{}{
		"workspacePath":  projectDir,
		"workspaceScope": "project",
		"excluded":       true,
	})
	if err != nil {
		t.Fatal(err)
	}
	exclusionReq := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/skillhub/v1/usage/exclusion", bytes.NewReader(exclusionBody))
	exclusionReq.Header.Set("Content-Type", "application/json")
	exclusionResp := httptest.NewRecorder()
	router.ServeHTTP(exclusionResp, exclusionReq)
	if exclusionResp.Code != http.StatusOK {
		t.Fatalf("exclusion status=%d body=%s", exclusionResp.Code, exclusionResp.Body.String())
	}
	var exclusionSettings struct {
		Exclusions []struct {
			WorkspacePath string `json:"workspacePath"`
		} `json:"exclusions"`
	}
	if err := json.Unmarshal(exclusionResp.Body.Bytes(), &exclusionSettings); err != nil || len(exclusionSettings.Exclusions) != 1 || exclusionSettings.Exclusions[0].WorkspacePath != projectDir {
		t.Fatalf("exclusion response=%s err=%v", exclusionResp.Body.String(), err)
	}
	scanResult, err = usageService.Scan(context.Background(), true)
	if err != nil || scanResult.NewEvents != 0 {
		t.Fatalf("excluded force scan=%+v err=%v", scanResult, err)
	}
	if _, err := usageService.SetExclusion(context.Background(), projectDir, "project", false); err != nil {
		t.Fatal(err)
	}
	scanResult, err = usageService.Scan(context.Background(), true)
	if err != nil || scanResult.NewEvents != 2 {
		t.Fatalf("restored force scan=%+v err=%v", scanResult, err)
	}

	// 让重建在清除旧行之后写入失败，确认事务回滚保留旧事件与游标。
	ctx := context.Background()
	before, err := usageService.Settings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	session := provider.NewSession(ctx)
	if err := session.Exec(`CREATE TRIGGER fail_usage_insert BEFORE INSERT ON skill_usage_event BEGIN SELECT RAISE(ABORT, 'test rebuild rollback'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := usageService.Scan(ctx, true); err == nil {
		t.Fatal("expected rebuild failure")
	}
	after, err := usageService.Settings(ctx)
	if err != nil || after.TotalEvents != before.TotalEvents || after.TrackedFiles != before.TrackedFiles || after.LastScannedAt != before.LastScannedAt {
		t.Fatalf("rebuild changed persisted state: before=%+v after=%+v err=%v", before, after, err)
	}
	if err := session.Exec("DROP TRIGGER fail_usage_insert").Error; err != nil {
		t.Fatal(err)
	}

	// 4. 清空统计
	clearReq := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/skillhub/v1/usage/clear", bytes.NewBufferString(`{}`))
	clearReq.Header.Set("Content-Type", "application/json")
	clearResp := httptest.NewRecorder()
	router.ServeHTTP(clearResp, clearReq)
	if clearResp.Code != http.StatusOK {
		t.Fatalf("POST clear status=%d body=%s", clearResp.Code, clearResp.Body.String())
	}
	view, err := usageService.Settings(context.Background())
	if err != nil || view.TotalEvents != 0 {
		t.Fatalf("expected 0 events after clear, got %+v err=%v", view, err)
	}

	emptyReq := httptest.NewRequest(http.MethodPut, "http://127.0.0.1/skillhub/v1/usage/settings", bytes.NewBufferString(`{"enabled":true,"clients":[],"lookbackDays":30}`))
	emptyReq.Header.Set("Content-Type", "application/json")
	emptyResp := httptest.NewRecorder()
	router.ServeHTTP(emptyResp, emptyReq)
	if emptyResp.Code != http.StatusOK {
		t.Fatalf("PUT empty clients status=%d body=%s", emptyResp.Code, emptyResp.Body.String())
	}
	view, err = usageService.Settings(context.Background())
	if err != nil || !view.Enabled || len(view.Clients) != 0 {
		t.Fatalf("empty clients not preserved: %+v err=%v", view, err)
	}
	result, err := usageService.Scan(context.Background(), true)
	if err != nil || result.NewEvents != 0 || result.ScannedFiles != 0 {
		t.Fatalf("empty clients should not scan: %+v err=%v", result, err)
	}
}
