package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/klauspost/compress/zstd"
)

func TestJunieUsageSnapshot(t *testing.T) {
	home := t.TempDir()
	t.Setenv("JUNIE_HOME", filepath.Join(home, ".junie"))
	project := filepath.Join(home, "project")
	dir := filepath.Join(home, ".junie", "sessions", "session")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	skillPath := filepath.Join(project, ".agents", "skills", "example", "SKILL.md")
	line := func(state string, stamp int64) string {
		return fmt.Sprintf("{\"kind\":\"SessionA2uxEvent\",\"timestampMs\":%d,\"event\":{\"state\":%q,\"agentEvent\":{\"kind\":\"ViewFilesBlockUpdatedEvent\",\"stepId\":\"step-1\",\"files\":[{\"relativePath\":%q}]}}}\n", stamp, state, skillPath)
	}
	lines := line("RUNNING", now.Add(-time.Hour).UnixMilli()) + line("COMPLETED", now.Add(-30*time.Minute).UnixMilli()) + line("COMPLETED", now.UnixMilli())
	if err := os.WriteFile(filepath.Join(dir, "events.jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"junie"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err := svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 1 {
		t.Fatalf("first scan: result=%+v err=%v", result, err)
	}
	for _, event := range store.events {
		if event.Client != "junie" || event.SkillName != "example" || event.WorkspacePath != project || event.OccurredAt != now.Add(-30*time.Minute).Unix() {
			t.Fatalf("unexpected event: %+v", event)
		}
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 0 {
		t.Fatalf("repeat scan: result=%+v err=%v", result, err)
	}
}

func TestCursorUsageSnapshot(t *testing.T) {
	home := t.TempDir()
	project := filepath.Join(home, "project")
	dir := filepath.Join(home, ".cursor", "projects", "project", "agent-transcripts", "session")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	stamp := now.Format("Monday, Jan 2, 2006, 3:04 PM")
	path := filepath.Join(project, ".cursor", "skills", "example", "SKILL.md")
	lines := fmt.Sprintf("{\"role\":\"user\",\"message\":{\"content\":[{\"type\":\"text\",\"text\":\"<timestamp>%s (UTC+0)</timestamp>\"}]}}\n", stamp) +
		fmt.Sprintf("{\"role\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"Read\",\"input\":{\"path\":%q}}]}}\n", path) +
		`{"role":"user","message":{"content":[{"type":"text","text":"no timestamp"}]}}` + "\n" +
		fmt.Sprintf("{\"role\":\"assistant\",\"message\":{\"content\":[{\"type\":\"tool_use\",\"name\":\"Read\",\"input\":{\"path\":%q}}]}}\n", filepath.Join(project, ".cursor", "skills", "ignored", "SKILL.md"))
	if err := os.WriteFile(filepath.Join(dir, "session.jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"cursor"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err := svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 1 {
		t.Fatalf("first scan: result=%+v err=%v", result, err)
	}
	for _, event := range store.events {
		if event.Client != "cursor" || event.SkillName != "example" || event.WorkspacePath != project {
			t.Fatalf("unexpected event: %+v", event)
		}
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 0 {
		t.Fatalf("repeat scan: result=%+v err=%v", result, err)
	}
}

type testOpenCodeReader struct {
	messages []OpenCodeMessage
	parts    []OpenCodePart
}

func (r testOpenCodeReader) ReadOpenCode(_ context.Context, _ string, _ int64) ([]OpenCodeMessage, []OpenCodePart, bool, error) {
	if len(r.messages) == 0 && len(r.parts) == 0 {
		return nil, nil, false, nil
	}

	return r.messages, r.parts, true, nil
}

func TestUsageSnapshots(t *testing.T) {
	home := t.TempDir()
	t.Setenv("XDG_DATA_HOME", filepath.Join(home, "data"))
	now := time.Now().UTC()
	project := filepath.Join(home, "project")
	chatDir := filepath.Join(home, ".gemini", "tmp", "project", "chats")
	if err := os.MkdirAll(chatDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(filepath.Dir(chatDir), ".project_root"), []byte(project), 0o644); err != nil {
		t.Fatal(err)
	}
	stamp := now.Format(time.RFC3339)
	chat := `{"sessionId":"gemini-session","messages":[{"type":"gemini","timestamp":"` + stamp + `","toolCalls":[{"name":"activate_skill","status":"success","args":{"name":"gemini-skill"}},{"name":"activate_skill","status":"error","args":{"name":"failed"}}]}]}`
	if err := os.WriteFile(filepath.Join(chatDir, "session-test.json"), []byte(chat), 0o644); err != nil {
		t.Fatal(err)
	}
	jsonl := `{"sessionId":"gemini-jsonl","projectHash":"project"}` + "\n" +
		`{"id":"message-1","type":"gemini","timestamp":"` + stamp + `","toolCalls":[{"name":"activate_skill","status":"success","args":{"name":"jsonl-skill"}}]}` + "\n"
	if err := os.WriteFile(filepath.Join(chatDir, "session-test.jsonl"), []byte(jsonl), 0o644); err != nil {
		t.Fatal(err)
	}
	agyDir := filepath.Join(home, ".gemini", "antigravity", "brain", "agy-session", ".system_generated", "logs")
	if err := os.MkdirAll(agyDir, 0o755); err != nil {
		t.Fatal(err)
	}
	agy := `{"created_at":"` + stamp + `","tool_calls":[{"name":"view_file","args":{"AbsolutePath":"` + filepath.Join(project, ".agents", "skills", "agy-skill", "SKILL.md") + `"}},{"name":"read_file","args":{"Path":"` + filepath.Join(project, ".agents", "skills", "agy-other", "SKILL.md") + `"}}]}` + "\n" +
		`{"created_at":"` + stamp + `","content":".agents/skills/noise/SKILL.md"}` + "\n"
	if err := os.WriteFile(filepath.Join(agyDir, "transcript_full.jsonl"), []byte(agy), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agyDir, "transcript.jsonl"), []byte(agy), 0o644); err != nil {
		t.Fatal(err)
	}
	inline := `{"content":[{"type":"tool","name":"skill","state":{"status":"completed","input":{"name":"inline-skill"}}}]}`
	openCodeReader := testOpenCodeReader{
		messages: []OpenCodeMessage{
			{
				SessionID:  "opencode-session",
				Project:    project,
				Kind:       "assistant",
				Data:       inline,
				Created:    now.UnixMilli(),
				Occurrence: 1,
			},
			{
				SessionID:  "opencode-session",
				Project:    project,
				Kind:       "skill",
				Data:       `{"name":"direct-skill"}`,
				Created:    now.UnixMilli(),
				Occurrence: 1,
			},
		},
		parts: []OpenCodePart{
			{
				SessionID:  "opencode-session",
				Project:    project,
				Data:       `{"name":"skill","state":{"status":"completed","input":{"name":"opencode-skill"}}}`,
				Created:    now.UnixMilli(),
				Occurrence: 1,
			},
			{
				SessionID:  "opencode-session",
				Project:    project,
				Data:       `{"name":"skill","state":{"status":"completed","input":{"name":"opencode-skill"}}}`,
				Created:    now.UnixMilli(),
				Occurrence: 2,
			},
			{
				SessionID:  "opencode-session",
				Project:    project,
				Data:       `{"name":"skill","state":{"status":"error","input":{"name":"opencode-skill"}}}`,
				Created:    now.UnixMilli(),
				Occurrence: 1,
			},
		},
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: openCodeReader,
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"gemini", "antigravity", "opencode"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err := svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 8 {
		t.Fatalf("first scan: result=%+v err=%v", result, err)
	}
	for _, event := range store.events {
		if event.Client == "opencode" && (event.WorkspacePath != project || (event.SkillName != "opencode-skill" && event.SkillName != "inline-skill" && event.SkillName != "direct-skill")) {
			t.Fatalf("unexpected OpenCode event: %+v", event)
		}
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 0 {
		t.Fatalf("repeat scan: result=%+v err=%v", result, err)
	}
}

type memoryUsageStore struct {
	settings repo.UsageSettingsRecord
	hasSet   bool
	cursors  map[string]repo.UsageCursorRecord
	events   map[string]repo.UsageEventRecord
}

type blockingUsageStore struct {
	*memoryUsageStore
	started chan struct{}
	release chan struct{}
}

func (s *blockingUsageStore) ListCursors(ctx context.Context) ([]repo.UsageCursorRecord, error) {
	close(s.started)
	<-s.release
	return s.memoryUsageStore.ListCursors(ctx)
}

type failingUsageStore struct {
	*memoryUsageStore
}

type failingUsageEventsStore struct {
	*memoryUsageStore
}

func (s *failingUsageEventsStore) SaveScan(context.Context, repo.UsageSettingsRecord, []repo.UsageEventRecord, []repo.UsageCursorRecord, bool) (int, error) {
	return 0, errors.New("保存调用记录失败")
}

func (s *failingUsageStore) ListCursors(context.Context) ([]repo.UsageCursorRecord, error) {
	return nil, errors.New("读取扫描游标失败")
}

func TestUsageScanPreservesConcurrentSettingsUpdate(t *testing.T) {
	store := &blockingUsageStore{
		memoryUsageStore: newMemoryUsageStore(),
		started:          make(chan struct{}),
		release:          make(chan struct{}),
	}
	svc := NewUsageService(UsageServiceDeps{
		Store:   store,
		HomeDir: t.TempDir(),
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"claude"}, 30); err != nil {
		t.Fatal(err)
	}
	scanDone := make(chan error, 1)
	go func() {
		_, err := svc.Scan(ctx, false)
		scanDone <- err
	}()
	<-store.started
	updateStarted := make(chan struct{})
	updateDone := make(chan error, 1)
	go func() {
		close(updateStarted)
		_, err := svc.UpdateSettings(ctx, false, []string{"codex"}, 7)
		updateDone <- err
	}()
	<-updateStarted
	select {
	case err := <-updateDone:
		t.Fatalf("settings update completed during scan: %v", err)
	case <-time.After(30 * time.Millisecond):
	}
	close(store.release)
	if err := <-scanDone; err != nil {
		t.Fatal(err)
	}
	if err := <-updateDone; err != nil {
		t.Fatal(err)
	}
	settings, err := svc.Settings(ctx)
	if err != nil || settings.Enabled || settings.LookbackDays != 7 || len(settings.Clients) != 1 || settings.Clients[0] != "codex" {
		t.Fatalf("settings update lost: %+v, err=%v", settings, err)
	}
}

func TestUsageSettingsIgnoresLegacyUnknownClientOnLoad(t *testing.T) {
	store := newMemoryUsageStore()
	ctx := context.Background()
	if err := store.SaveSettings(ctx, repo.UsageSettingsRecord{
		Enabled:      true,
		Clients:      []string{"claude", "codebuddy", "codex"},
		LookbackDays: 30,
	}); err != nil {
		t.Fatal(err)
	}

	svc := NewUsageService(UsageServiceDeps{
		Store:   store,
		HomeDir: t.TempDir(),
	})

	settings, err := svc.Settings(ctx)
	if err != nil {
		t.Fatalf("Settings failed: %v", err)
	}
	if !slices.Equal(settings.Clients, []string{"claude", "codex"}) {
		t.Fatalf("expected legacy client to be filtered, got %v", settings.Clients)
	}

	updated, err := svc.UpdateSettings(ctx, false, settings.Clients, settings.LookbackDays)
	if err != nil {
		t.Fatalf("UpdateSettings failed after disabling stats: %v", err)
	}
	if updated.Enabled {
		t.Fatalf("expected stats to be disabled")
	}

	if _, err := svc.UpdateSettings(ctx, false, []string{"unknown"}, 30); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for explicit unknown client, got %v", err)
	}
}

func TestUsageScanRecordsFailure(t *testing.T) {
	store := &failingUsageStore{memoryUsageStore: newMemoryUsageStore()}
	svc := NewUsageService(UsageServiceDeps{
		Store:   store,
		HomeDir: t.TempDir(),
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"claude"}, 30); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Scan(ctx, false); err == nil {
		t.Fatal("expected scan failure")
	}
	settings, err := svc.Settings(ctx)
	if err != nil || settings.LastScanError != "读取扫描游标失败" {
		t.Fatalf("scan error not saved: %+v, err=%v", settings, err)
	}
}

func TestUsageScanKeepsCursorWhenSavingEventsFails(t *testing.T) {
	home := t.TempDir()
	logDir := filepath.Join(home, ".pi", "agent", "sessions", "project")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	line := `{"type":"message","timestamp":"` + time.Now().UTC().Format(time.RFC3339) + `","message":{"role":"assistant","content":[{"type":"toolCall","name":"read","arguments":{"path":"/tmp/example/SKILL.md"}}]}}` + "\n"
	if err := os.WriteFile(filepath.Join(logDir, "session.jsonl"), []byte(line), 0o644); err != nil {
		t.Fatal(err)
	}

	store := &failingUsageEventsStore{memoryUsageStore: newMemoryUsageStore()}
	svc := NewUsageService(UsageServiceDeps{
		Store:   store,
		HomeDir: home,
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"pi"}, 30); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Scan(ctx, false); err == nil {
		t.Fatal("expected event persistence failure")
	}
	if len(store.cursors) != 0 {
		t.Fatal("cursor advanced despite event persistence failure")
	}
}

func TestUsageScanRequiresEnabledAndSelectedClients(t *testing.T) {
	home := t.TempDir()
	logDir := filepath.Join(home, ".claude", "projects", "project")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	line := `{"sessionId":"session","timestamp":"` + now.Format(time.RFC3339) + `","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"example"}}]}}` + "\n"
	if err := os.WriteFile(filepath.Join(logDir, "session.jsonl"), []byte(line), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	settings, err := svc.Settings(ctx)
	if err != nil || settings.Enabled {
		t.Fatalf("initial settings: %+v, err=%v", settings, err)
	}
	result, err := svc.Scan(ctx, true)
	if err != nil || result.NewEvents != 0 || result.ScannedFiles != 0 {
		t.Fatalf("disabled force scan: %+v, err=%v", result, err)
	}

	if _, err := svc.UpdateSettings(ctx, true, nil, 30); err != nil {
		t.Fatal(err)
	}
	settings, err = svc.Settings(ctx)
	if err != nil || !settings.Enabled || len(settings.Clients) != 0 {
		t.Fatalf("empty selection: %+v, err=%v", settings, err)
	}
	result, err = svc.Scan(ctx, true)
	if err != nil || result.NewEvents != 0 || result.ScannedFiles != 0 {
		t.Fatalf("empty selection scan: %+v, err=%v", result, err)
	}

	if _, err := svc.UpdateSettings(ctx, true, []string{"claude"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 1 {
		t.Fatalf("enabled scan: %+v, err=%v", result, err)
	}
}

func newMemoryUsageStore() *memoryUsageStore {
	return &memoryUsageStore{
		cursors: make(map[string]repo.UsageCursorRecord),
		events:  make(map[string]repo.UsageEventRecord),
	}
}

func (m *memoryUsageStore) GetSettings(context.Context) (repo.UsageSettingsRecord, error) {
	if !m.hasSet {
		return repo.UsageSettingsRecord{}, repo.ErrNotFound
	}
	return m.settings, nil
}

func (m *memoryUsageStore) SaveSettings(_ context.Context, record repo.UsageSettingsRecord) error {
	m.hasSet = true
	m.settings = record
	return nil
}

func (m *memoryUsageStore) ListCursors(context.Context) ([]repo.UsageCursorRecord, error) {
	out := make([]repo.UsageCursorRecord, 0, len(m.cursors))
	for _, c := range m.cursors {
		out = append(out, c)
	}
	return out, nil
}

func (m *memoryUsageStore) UpsertCursor(_ context.Context, record repo.UsageCursorRecord) error {
	m.cursors[record.FilePath] = record
	return nil
}

func (m *memoryUsageStore) UpsertEvents(_ context.Context, events []repo.UsageEventRecord) (int, error) {
	inserted := 0
	for _, ev := range events {
		prev, ok := m.events[ev.ID]
		if !ok {
			inserted++
			m.events[ev.ID] = ev
			continue
		}
		if repo.UsageScopePriority(ev.WorkspaceScope) > repo.UsageScopePriority(prev.WorkspaceScope) {
			m.events[ev.ID] = ev
		}
	}
	return inserted, nil
}

func (m *memoryUsageStore) HasLegacyEvents(_ context.Context, clients []string) (bool, error) {
	for _, event := range m.events {
		if slices.Contains(clients, event.Client) && !strings.HasPrefix(event.ID, repo.UsageEventIDPrefix) {
			return true, nil
		}
	}
	return false, nil
}

func (m *memoryUsageStore) SaveScan(ctx context.Context, settings repo.UsageSettingsRecord, events []repo.UsageEventRecord, cursors []repo.UsageCursorRecord, rebuild bool) (int, error) {
	if rebuild {
		for id, event := range m.events {
			if slices.Contains(settings.Clients, event.Client) {
				delete(m.events, id)
			}
		}
		for id, cursor := range m.cursors {
			if slices.Contains(settings.Clients, cursor.Client) {
				delete(m.cursors, id)
			}
		}
	}
	inserted, err := m.UpsertEvents(ctx, events)
	if err != nil {
		return 0, err
	}
	for _, cursor := range cursors {
		_ = m.UpsertCursor(ctx, cursor)
	}
	return inserted, m.SaveSettings(ctx, settings)
}

func (m *memoryUsageStore) ListEvents(_ context.Context, query repo.UsageEventQuery) ([]repo.UsageEventRecord, error) {
	var out []repo.UsageEventRecord
	for _, ev := range m.events {
		if query.StartUnix > 0 && ev.OccurredAt < query.StartUnix {
			continue
		}
		if query.EndUnix > 0 && ev.OccurredAt >= query.EndUnix {
			continue
		}
		if query.WorkspacePath != "" && ev.WorkspacePath != query.WorkspacePath {
			continue
		}
		if query.WorkspaceScope != "" && ev.WorkspaceScope != query.WorkspaceScope {
			continue
		}
		out = append(out, ev)
	}
	return out, nil
}

func (m *memoryUsageStore) DeleteWorkspaceEvents(_ context.Context, path, scope string) (int64, error) {
	var deleted int64
	for id, event := range m.events {
		if event.WorkspacePath == path && event.WorkspaceScope == scope {
			delete(m.events, id)
			deleted++
		}
	}
	return deleted, nil
}

func (m *memoryUsageStore) ListWorkspaceSummary(context.Context) ([]repo.UsageWorkspaceSummary, error) {
	type key struct {
		path  string
		scope string
	}
	counts := make(map[key]repo.UsageWorkspaceSummary)
	for _, ev := range m.events {
		if ev.WorkspacePath == "" {
			continue
		}
		k := key{path: ev.WorkspacePath, scope: ev.WorkspaceScope}
		item := counts[k]
		item.WorkspacePath = ev.WorkspacePath
		item.WorkspaceScope = ev.WorkspaceScope
		item.WorkspaceLabel = ev.WorkspaceLabel
		item.Calls++
		counts[k] = item
	}

	out := make([]repo.UsageWorkspaceSummary, 0, len(counts))
	for _, item := range counts {
		out = append(out, item)
	}
	return out, nil
}

func (m *memoryUsageStore) StatsMeta(context.Context) (int64, int64, error) {
	return int64(len(m.events)), int64(len(m.cursors)), nil
}

func (m *memoryUsageStore) ListWorkspaceLinks(context.Context) ([]repo.WorkspaceLink, error) {
	return nil, nil
}

func (m *memoryUsageStore) ClearAll(context.Context) error {
	m.cursors = make(map[string]repo.UsageCursorRecord)
	m.events = make(map[string]repo.UsageEventRecord)
	return nil
}

func TestPiUsageIncrementalScan(t *testing.T) {
	home := t.TempDir()
	project := filepath.Join(home, "project")
	logDir := filepath.Join(home, ".pi", "agent", "sessions", "project")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(logDir, "session.jsonl")
	now := time.Now().UTC()
	timestamp := now.Format(time.RFC3339)
	lines := `{"type":"session","id":"pi-session","cwd":"` + project + `"}` + "\n" +
		`{"type":"message","timestamp":"` + timestamp + `","message":{"role":"user","content":"Read .pi/agent/skills/noise/SKILL.md"}}` + "\n" +
		`{"type":"message","timestamp":"` + timestamp + `","message":{"role":"assistant","content":[{"type":"toolCall","name":"read","arguments":{"path":".pi/agent/skills/example/SKILL.md"}}]}}` + "\n"
	if err := os.WriteFile(path, []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"pi"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err := svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 1 {
		t.Fatalf("first scan: result=%+v err=%v", result, err)
	}
	for _, event := range store.events {
		if event.Client != "pi" || event.SessionID != "pi-session" || event.SkillName != "example" || event.WorkspacePath != project {
			t.Fatalf("unexpected event: %+v", event)
		}
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 0 || result.ScannedFiles != 0 {
		t.Fatalf("incremental scan: result=%+v err=%v", result, err)
	}
}

func TestCopilotUsageIncrementalScan(t *testing.T) {
	home := t.TempDir()
	project := filepath.Join(home, "project")
	dir := filepath.Join(home, ".copilot", "session-state", "session-1")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "events.jsonl")
	now := time.Now().UTC()
	timestamp := now.Format(time.RFC3339)
	lines := `{"type":"session.start","data":{"sessionId":"session-1","context":{"cwd":"` + project + `"}}}` + "\n" +
		`{"type":"user.message","timestamp":"` + timestamp + `","data":{"content":"SKILL.md"}}` + "\n" +
		`{"type":"skill.invoked","timestamp":"` + timestamp + `","data":{"name":"example","path":".github/skills/example/SKILL.md"}}` + "\n"
	if err := os.WriteFile(path, []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"copilot"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err := svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 1 {
		t.Fatalf("first scan: result=%+v err=%v", result, err)
	}
	for _, event := range store.events {
		if event.Client != "copilot" || event.SessionID != "session-1" || event.SkillName != "example" || event.WorkspacePath != project {
			t.Fatalf("unexpected event: %+v", event)
		}
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 0 || result.ScannedFiles != 0 {
		t.Fatalf("incremental scan: result=%+v err=%v", result, err)
	}
}

func TestWorkBuddyUsageIncrementalScan(t *testing.T) {
	home := t.TempDir()
	project := filepath.Join(home, "project")
	dir := filepath.Join(home, ".workbuddy", "projects", "project")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	stamp := now.UnixMilli()
	lines := fmt.Sprintf("{\"type\":\"message\",\"cwd\":%q,\"timestamp\":%d}\n", project, stamp) +
		fmt.Sprintf("{\"type\":\"function_call\",\"name\":\"Read\",\"timestamp\":%d,\"arguments\":{\"file_path\":\".agents/skills/example/SKILL.md\"}}\n", stamp) +
		fmt.Sprintf("{\"type\":\"function_call\",\"name\":\"Skill\",\"timestamp\":%d,\"arguments\":\"{\\\"skill\\\":\\\"other\\\"}\"}\n", stamp) +
		fmt.Sprintf("{\"type\":\"message\",\"timestamp\":%d,\"content\":\".agents/skills/noise/SKILL.md\"}\n", stamp)
	if err := os.WriteFile(filepath.Join(dir, "session.jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"workbuddy"}, 30); err != nil {
		t.Fatal(err)
	}
	result, err := svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 2 {
		t.Fatalf("first scan: result=%+v err=%v", result, err)
	}
	for _, event := range store.events {
		if event.Client != "workbuddy" || event.SessionID != "session" || event.WorkspacePath != project {
			t.Fatalf("unexpected event: %+v", event)
		}
	}
	result, err = svc.Scan(ctx, false)
	if err != nil || result.NewEvents != 0 || result.ScannedFiles != 0 {
		t.Fatalf("incremental scan: result=%+v err=%v", result, err)
	}
}

func TestUsageServiceIncrementalScanAndStats(t *testing.T) {
	home := t.TempDir()
	projectA := filepath.Join(home, "work", "alpha")
	userSkills := filepath.Join(home, ".agents", "skills")

	if err := os.MkdirAll(filepath.Join(projectA, ".claude", "skills", "fino"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(projectA, ".claude", "skills", "fino", "SKILL.md"), []byte("# fino"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(userSkills, "fino"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userSkills, "fino", "SKILL.md"), []byte("# user fino"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(userSkills, "playwright"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(userSkills, "playwright", "SKILL.md"), []byte("# playwright"), 0o644); err != nil {
		t.Fatal(err)
	}

	now := time.Date(2026, 12, 14, 11, 30, 0, 0, time.Local)
	ts1 := now.Add(-2 * time.Hour).UTC().Format(time.RFC3339)
	ts2 := now.Add(-2*time.Hour + 30*time.Second).UTC().Format(time.RFC3339)
	ts3 := now.Add(-1 * time.Hour).UTC().Format(time.RFC3339)

	claudeLogDir := filepath.Join(home, ".claude", "projects", "alpha")
	if err := os.MkdirAll(claudeLogDir, 0o755); err != nil {
		t.Fatal(err)
	}
	claudeLogPath := filepath.Join(claudeLogDir, "sess-1.jsonl")
	claudeLines := "" +
		`{"type":"assistant","sessionId":"sess-1","cwd":"` + projectA + `","timestamp":"` + ts1 + `","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"fino"}}]}}` + "\n" +
		`{"type":"assistant","sessionId":"sess-1","cwd":"` + projectA + `","timestamp":"` + ts2 + `","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"` + filepath.Join(userSkills, "fino", "SKILL.md") + `"}}]}}` + "\n"
	if err := os.WriteFile(claudeLogPath, []byte(claudeLines), 0o644); err != nil {
		t.Fatal(err)
	}

	codexLogDir := filepath.Join(home, ".codex", "sessions", "2026", "12", "14")
	if err := os.MkdirAll(codexLogDir, 0o755); err != nil {
		t.Fatal(err)
	}
	codexLogPath := filepath.Join(codexLogDir, "rollout-1.jsonl")
	codexLines := "" +
		`{"type":"session_meta","timestamp":"` + ts3 + `","payload":{"id":"codex-1","cwd":"` + projectA + `"}}` + "\n" +
		`{"type":"response_item","timestamp":"` + ts3 + `","payload":{"type":"function_call","name":"exec_command","call_id":"read-playwright","arguments":"{\"cmd\":\"cat ` + filepath.Join(userSkills, "playwright", "SKILL.md") + `\"}"}}` + "\n" +
		`{"type":"response_item","timestamp":"` + ts3 + `","payload":{"type":"function_call_output","call_id":"read-playwright","output":"Process exited with code 0"}}` + "\n"
	if err := os.WriteFile(codexLogPath, []byte(codexLines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})

	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"claude", "codex"}, 30); err != nil {
		t.Fatalf("UpdateSettings failed: %v", err)
	}

	res, err := svc.Scan(ctx, false)
	if err != nil {
		t.Fatalf("Scan failed: %v", err)
	}
	if res.NewEvents != 3 {
		t.Fatalf("expected three distinct events, got %d", res.NewEvents)
	}

	// 两个独立工具调用即使时间接近也应保留。
	statsProject, err := svc.Stats(ctx, UsageStatsQuery{
		Days:           7,
		GroupBy:        "client",
		WorkspacePath:  projectA,
		WorkspaceScope: "project",
	})
	if err != nil {
		t.Fatalf("Stats project failed: %v", err)
	}
	if statsProject.TotalCalls != 1 || len(statsProject.Ranking) != 1 || statsProject.Ranking[0].SkillName != "fino" {
		t.Fatalf("unexpected project stats: %+v", statsProject)
	}

	// 用户级工作区包含两个工具读取。
	statsUser, err := svc.Stats(ctx, UsageStatsQuery{
		Days:           7,
		GroupBy:        "skill",
		WorkspacePath:  userSkills,
		WorkspaceScope: "user",
	})
	if err != nil {
		t.Fatalf("Stats user failed: %v", err)
	}
	if statsUser.TotalCalls != 2 || len(statsUser.Ranking) != 2 {
		t.Fatalf("unexpected user stats: %+v", statsUser)
	}

	// 追加新行后再次增量扫描，只新增新事件且不重复扫描旧行。
	ts4 := now.Add(-10 * time.Minute).UTC().Format(time.RFC3339)
	extra := `{"type":"assistant","sessionId":"sess-1","cwd":"` + projectA + `","timestamp":"` + ts4 + `","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"fino"}}]}}` + "\n"
	f, err := os.OpenFile(claudeLogPath, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.WriteString(extra); err != nil {
		t.Fatal(err)
	}
	_ = f.Close()

	res2, err := svc.Scan(ctx, false)
	if err != nil {
		t.Fatalf("incremental Scan failed: %v", err)
	}
	if res2.NewEvents != 1 || res2.ScannedFiles != 1 {
		t.Fatalf("expected 1 new event and 1 scanned file, got new=%d files=%d", res2.NewEvents, res2.ScannedFiles)
	}

	// 日志文件被截断重写（size < offset）时应从头重读并恢复游标。
	ts5 := now.Add(-5 * time.Minute).UTC().Format(time.RFC3339)
	truncated := `{"type":"assistant","sessionId":"sess-2","cwd":"` + projectA + `","timestamp":"` + ts5 + `","message":{"content":[{"type":"tool_use","name":"Skill","input":{"skill":"fino"}}]}}` + "\n"
	if err := os.WriteFile(claudeLogPath, []byte(truncated), 0o644); err != nil {
		t.Fatal(err)
	}
	res3, err := svc.Scan(ctx, false)
	if err != nil {
		t.Fatalf("truncated Scan failed: %v", err)
	}
	if res3.NewEvents != 1 || res3.ScannedFiles != 1 {
		t.Fatalf("expected 1 new event after log truncation, got new=%d files=%d", res3.NewEvents, res3.ScannedFiles)
	}
}

func TestUsageStatsHourly(t *testing.T) {
	day := time.Date(2026, 12, 22, 0, 0, 0, 0, time.Local)
	dayKey := day.Format("2006-01-02")
	store := newMemoryUsageStore()
	ctx := context.Background()

	events := []repo.UsageEventRecord{
		{
			ID:             "ev-1",
			SkillName:      "fino",
			Client:         "claude",
			SessionID:      "s1",
			WorkspaceScope: "project",
			WorkspacePath:  "/tmp/proj",
			WorkspaceLabel: "proj",
			OccurredAt:     day.Add(9*time.Hour + 15*time.Minute).Unix(),
			DayKey:         dayKey,
		},
		{
			ID:             "ev-2",
			SkillName:      "playwright",
			Client:         "codex",
			SessionID:      "s2",
			WorkspaceScope: "project",
			WorkspacePath:  "/tmp/proj",
			WorkspaceLabel: "proj",
			OccurredAt:     day.Add(9*time.Hour + 40*time.Minute).Unix(),
			DayKey:         dayKey,
		},
		{
			ID:             "ev-3",
			SkillName:      "fino",
			Client:         "claude",
			SessionID:      "s3",
			WorkspaceScope: "project",
			WorkspacePath:  "/tmp/proj",
			WorkspaceLabel: "proj",
			OccurredAt:     day.Add(14*time.Hour + 5*time.Minute).Unix(),
			DayKey:         dayKey,
		},
		{
			ID:             "ev-prev-day",
			SkillName:      "fino",
			Client:         "claude",
			SessionID:      "s0",
			WorkspaceScope: "project",
			WorkspacePath:  "/tmp/proj",
			WorkspaceLabel: "proj",
			OccurredAt:     day.Add(-1 * time.Hour).Unix(),
			DayKey:         day.AddDate(0, 0, -1).Format("2006-01-02"),
		},
	}
	if _, err := store.UpsertEvents(ctx, events); err != nil {
		t.Fatal(err)
	}

	svc := NewUsageService(UsageServiceDeps{
		Store:   store,
		HomeDir: t.TempDir(),
		Now:     func() time.Time { return day.Add(18 * time.Hour) },
	})

	stats, err := svc.Stats(ctx, UsageStatsQuery{
		DayKey:  dayKey,
		GroupBy: "client",
	})
	if err != nil {
		t.Fatalf("hourly Stats failed: %v", err)
	}
	if stats.RangeStart != "2026/12/22" || stats.RangeEnd != "2026/12/22" {
		t.Fatalf("unexpected range: %s - %s", stats.RangeStart, stats.RangeEnd)
	}
	if stats.TotalCalls != 3 || len(stats.Daily) != 0 || len(stats.Hourly) != 24 {
		t.Fatalf("unexpected hourly summary: total=%d daily=%d hourly=%d", stats.TotalCalls, len(stats.Daily), len(stats.Hourly))
	}
	if stats.Hourly[0].Label != "00" || stats.Hourly[0].TotalCalls != 0 {
		t.Fatalf("expected empty 00 bucket, got %+v", stats.Hourly[0])
	}
	if stats.Hourly[9].TotalCalls != 2 || len(stats.Hourly[9].Segments) != 2 {
		t.Fatalf("expected 2 calls and 2 segments at 09, got %+v", stats.Hourly[9])
	}
	if stats.Hourly[14].TotalCalls != 1 || stats.Hourly[14].Segments[0].Key != "claude" {
		t.Fatalf("expected 1 claude call at 14, got %+v", stats.Hourly[14])
	}

	if _, err := svc.Stats(ctx, UsageStatsQuery{DayKey: "2026-99-99"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for bad dayKey, got %v", err)
	}
}

func TestCodexUsageIgnoresMessagesAndToolOutput(t *testing.T) {
	state := usageParseState{SessionID: "session"}
	lines := []string{
		`{"type":"response_item","timestamp":"2026-12-22T01:00:00Z","payload":{"type":"message","role":"user","content":[{"text":"/tmp/example/SKILL.md"}]}}`,
		`{"type":"response_item","timestamp":"2026-12-22T01:00:00Z","payload":{"type":"function_call_output","output":"/tmp/example/SKILL.md"}}`,
		`{"type":"event_msg","timestamp":"2026-12-22T01:00:00Z","payload":{"type":"item_completed","text":"/tmp/example/SKILL.md"}}`,
	}
	for _, line := range lines {
		if hits := parseCodexUsageLine(line, &state); len(hits) != 0 {
			t.Fatalf("non-tool record produced usage hits: %+v", hits)
		}
	}
}

func TestCodexUsageRebuildSeparatesCallsAndDeduplicatesReplay(t *testing.T) {
	home := t.TempDir()
	logDir := filepath.Join(home, ".codex", "sessions")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	call := func(id, command string) string {
		args, err := json.Marshal(map[string]string{"cmd": command})
		if err != nil {
			t.Fatal(err)
		}
		return fmt.Sprintf(`{"type":"response_item","timestamp":%q,"payload":{"type":"function_call","name":"exec_command","call_id":%q,"arguments":%q}}`+"\n",
			now.UTC().Format(time.RFC3339Nano), id, string(args))
	}
	output := func(id, text string) string {
		return fmt.Sprintf(`{"type":"response_item","timestamp":%q,"payload":{"type":"function_call_output","call_id":%q,"output":%q}}`+"\n",
			now.UTC().Format(time.RFC3339Nano), id, text)
	}
	first := call("first", "cat '/tmp/with spaces/example/SKILL.md'") + output("first", "Process exited with code 0")
	lines := first + first + call("second", "sed -n '1,10p' '/tmp/with spaces/example/SKILL.md'") +
		output("second", "---\nname: example\ndescription: Example.\n---\n") +
		call("mention", "echo '/tmp/noise/SKILL.md'") + output("mention", "Process exited with code 0")
	if err := os.WriteFile(filepath.Join(logDir, "session.jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	if _, err := svc.UpdateSettings(ctx, true, []string{"codex"}, 30); err != nil {
		t.Fatal(err)
	}
	store.events["legacy"] = repo.UsageEventRecord{
		ID:         "legacy",
		Client:     "codex",
		OccurredAt: now.AddDate(0, 0, -60).Unix(),
	}

	if _, err := svc.Scan(ctx, false); !errors.Is(err, ErrUsageRebuildRequired) {
		t.Fatalf("incremental scan should require an explicit rebuild: %v", err)
	}
	if len(store.events) != 1 || store.events["legacy"].ID != "legacy" || len(store.cursors) != 0 {
		t.Fatal("incremental scan changed legacy data")
	}

	for _, force := range []bool{true, false} {
		result, err := svc.Scan(ctx, force)
		if err != nil || result.Settings.TotalEvents != 2 {
			t.Fatalf("scan force=%t: %+v, %v", force, result, err)
		}
	}
	stats, err := svc.Stats(ctx, UsageStatsQuery{})
	if err != nil || stats.TotalCalls != 2 || len(stats.Ranking) != 1 || stats.Ranking[0].SkillName != "example" {
		t.Fatalf("unexpected stats: %+v, %v", stats, err)
	}
}

func TestCodexUsageModelEffortSource(t *testing.T) {
	home := t.TempDir()
	now := time.Now().Truncate(time.Second)
	project := filepath.Join(home, "project")
	logDir := filepath.Join(home, ".codex", "sessions", "2026", "12", "22")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}

	ts := now.UTC().Format(time.RFC3339)
	skillFile := filepath.Join(project, ".codex", "skills", "fino", "SKILL.md")
	lines := `{"type":"session_meta","timestamp":"` + ts + `","payload":{"id":"sess-codex-1","cwd":"` + project + `","originator":"Codex Desktop","source":"vscode"}}` + "\n" +
		`{"type":"turn_context","timestamp":"` + ts + `","payload":{"cwd":"` + project + `","model":"gpt-6.3-astra","effort":"medium"}}` + "\n" +
		`{"type":"response_item","timestamp":"` + ts + `","payload":{"type":"function_call","name":"exec_command","call_id":"read-fino","arguments":"{\"cmd\":\"cat ` + skillFile + `\"}"}}` + "\n" +
		`{"type":"response_item","timestamp":"` + ts + `","payload":{"type":"function_call_output","call_id":"read-fino","output":"Process exited with code 0"}}` + "\n"
	if err := os.WriteFile(filepath.Join(logDir, "rollout.jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatal(err)
	}

	store := newMemoryUsageStore()
	svc := NewUsageService(UsageServiceDeps{
		Store:          store,
		OpenCodeReader: testOpenCodeReader{},
		HomeDir:        home,
		Now:            func() time.Time { return now },
	})
	ctx := context.Background()
	if _, err := svc.UpdateSettings(ctx, true, []string{"codex"}, 30); err != nil {
		t.Fatal(err)
	}
	res, err := svc.Scan(ctx, false)
	if err != nil {
		t.Fatalf("Scan failed: %v", err)
	}
	if res.NewEvents != 1 {
		t.Fatalf("expected 1 event, got %d", res.NewEvents)
	}

	events, err := store.ListEvents(ctx, repo.UsageEventQuery{})
	if err != nil {
		t.Fatal(err)
	}
	ev := events[0]
	if ev.Model != "gpt-6.3-astra" || ev.Effort != "medium" || ev.Source != "Codex Desktop" {
		t.Fatalf("unexpected metadata: model=%q effort=%q source=%q", ev.Model, ev.Effort, ev.Source)
	}

	stats, err := svc.Stats(ctx, UsageStatsQuery{
		Days:    7,
		GroupBy: "model",
	})
	if err != nil {
		t.Fatalf("Stats by model failed: %v", err)
	}
	if len(stats.SeriesLegend) != 1 || stats.SeriesLegend[0].Key != "gpt-6.3-astra-medium" {
		t.Fatalf("unexpected model legend: %+v", stats.SeriesLegend)
	}
	if len(stats.Ranking) != 1 || len(stats.Ranking[0].ByModel) != 1 || stats.Ranking[0].ByModel[0].Key != "gpt-6.3-astra-medium" {
		t.Fatalf("unexpected ranking by model: %+v", stats.Ranking)
	}
}

func TestFormatModelLabel(t *testing.T) {
	cases := []struct {
		model  string
		effort string
		want   string
	}{
		{
			model:  "gpt-6.3-astra",
			effort: "medium",
			want:   "gpt-6.3-astra-medium",
		},
		{
			model:  "gpt-6.3-astra",
			effort: "",
			want:   "gpt-6.3-astra",
		},
		{
			model:  "gemini-helium-medium",
			effort: "medium",
			want:   "gemini-helium-medium",
		},
		{
			model:  " ",
			effort: "high",
			want:   "",
		},
	}
	for _, tc := range cases {
		if got := formatModelLabel(tc.model, tc.effort); got != tc.want {
			t.Fatalf("formatModelLabel(%q, %q) = %q, want %q", tc.model, tc.effort, got, tc.want)
		}
	}
}

func TestUsageEventRelativePathAndPlaceholderFilter(t *testing.T) {
	now := time.Now().Unix()
	resolver := &skillResolver{
		byLinkDir:   make(map[string]skillMeta),
		byLocalPath: make(map[string]skillMeta),
		byLowerName: make(map[string]skillMeta),
	}

	for _, bad := range []string{"", ".", "..", "${name}", "${slug}", "{fino,fino-frontend}", "foo*"} {
		if _, ok := buildUsageEvent("codex", rawUsageHit{
			SkillName:  bad,
			OccurredAt: now,
			SessionID:  "s1",
		}, resolver); ok {
			t.Fatalf("expected placeholder skill name %q to be filtered out", bad)
		}
	}

	project := "/tmp/my-project"
	ev, ok := buildUsageEvent("codex", rawUsageHit{
		SkillName:     "cloud-desktop",
		SkillFilePath: "r3/cloud-desktop/SKILL.md",
		OccurredAt:    now,
		SessionID:     "s1",
		ProjectPath:   project,
	}, resolver)
	if !ok {
		t.Fatal("expected valid relative-path skill event to succeed")
	}
	want := filepath.Join(project, "r3", "cloud-desktop", "SKILL.md")
	if ev.SkillFilePath != want {
		t.Fatalf("expected resolved path %q, got %q", want, ev.SkillFilePath)
	}
}

func TestCodexZstdUsageLogMatchesPlainJSONL(t *testing.T) {
	home := t.TempDir()
	sessionDir := filepath.Join(home, ".codex", "sessions", "2026", "11", "24")
	if err := os.MkdirAll(sessionDir, 0o755); err != nil {
		t.Fatal(err)
	}

	now := time.Now().UTC().Truncate(time.Second)
	skillPath := filepath.Join(home, "project", ".agents", "skills", "fino", "SKILL.md")
	content := strings.Join([]string{
		fmt.Sprintf(`{"timestamp":%q,"type":"session_meta","payload":{"id":"sess-zstd","cwd":%q}}`, now.Format(time.RFC3339), filepath.Join(home, "project")),
		fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"call-1","arguments":%q}}`, now.Format(time.RFC3339), `{"cmd":"cat `+skillPath+`"}`),
		fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"function_call_output","call_id":"call-1","output":"Process exited with code 0"}}`, now.Format(time.RFC3339)),
	}, "\n") + "\n"

	plainPath := filepath.Join(sessionDir, "rollout-sample.jsonl")
	if err := os.WriteFile(plainPath, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}

	enc, err := zstd.NewWriter(nil)
	if err != nil {
		t.Fatal(err)
	}
	compressed := enc.EncodeAll([]byte(content), nil)
	_ = enc.Close()

	zstPath := plainPath + ".zst"
	if err := os.WriteFile(zstPath, compressed, 0o600); err != nil {
		t.Fatal(err)
	}

	spec := platformByID["codex"]
	if !matchesUsageLogFile(filepath.Base(zstPath), spec) {
		t.Fatalf("expected %s to match codex log spec", zstPath)
	}
	if matchesUsageLogFile("events.jsonl.zst", platformByID["copilot"]) {
		t.Fatal("copilot spec should continue matching only events.jsonl")
	}

	resolver := &skillResolver{}
	plainEvents, _, _, err := scanLogFile(spec, plainPath, 0, usageParseState{HomeDir: home}, resolver)
	if err != nil {
		t.Fatalf("scan plain jsonl: %v", err)
	}
	zstEvents, _, _, err := scanLogFile(spec, zstPath, 0, usageParseState{HomeDir: home}, resolver)
	if err != nil {
		t.Fatalf("scan zstd jsonl: %v", err)
	}
	if len(plainEvents) == 0 || len(zstEvents) != len(plainEvents) {
		t.Fatalf("expected %d events, got %d", len(plainEvents), len(zstEvents))
	}
	if zstEvents[0].ID != plainEvents[0].ID || zstEvents[0].SessionID != plainEvents[0].SessionID {
		t.Fatalf("expected matching event id/session, got (%s, %s) vs (%s, %s)", zstEvents[0].ID, zstEvents[0].SessionID, plainEvents[0].ID, plainEvents[0].SessionID)
	}

	// Verify suffix stripping directly when session_meta is absent.
	noMeta := strings.Join([]string{
		fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"call-1","arguments":%q}}`, now.Format(time.RFC3339), `{"cmd":"cat `+skillPath+`"}`),
		fmt.Sprintf(`{"timestamp":%q,"type":"response_item","payload":{"type":"function_call_output","call_id":"call-1","output":"Process exited with code 0"}}`, now.Format(time.RFC3339)),
	}, "\n") + "\n"
	noMetaZstPath := filepath.Join(sessionDir, "rollout-nometa.jsonl.zst")
	enc, err = zstd.NewWriter(nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(noMetaZstPath, enc.EncodeAll([]byte(noMeta), nil), 0o600); err != nil {
		_ = enc.Close()
		t.Fatal(err)
	}
	_ = enc.Close()

	noMetaEvents, _, _, err := scanLogFile(spec, noMetaZstPath, 0, usageParseState{HomeDir: home}, resolver)
	if err != nil {
		t.Fatalf("scan zstd jsonl without session_meta: %v", err)
	}
	if len(noMetaEvents) != 1 || noMetaEvents[0].SessionID != "rollout-nometa" {
		t.Fatalf("expected session id rollout-nometa, got %+v", noMetaEvents)
	}
}

func TestResolveUsageEventsByDir(t *testing.T) {
	linkedDir := filepath.Join(t.TempDir(), "linked-skill")
	localDir := filepath.Join(t.TempDir(), "local-skill")
	unlinkedDir := filepath.Join(t.TempDir(), "other-skill")

	resolver := &skillResolver{
		byLinkDir: map[string]skillMeta{
			filepath.Clean(linkedDir): {
				ID:   "skill-linked",
				Name: "Linked Skill",
			},
		},
		byLocalPath: map[string]skillMeta{
			filepath.Clean(localDir): {
				ID:   "skill-local",
				Name: "Local Skill",
			},
		},
		byLowerName: map[string]skillMeta{
			"same-name": {
				ID:   "skill-by-name",
				Name: "Same Name",
			},
		},
	}

	events := []repo.UsageEventRecord{
		{
			ID:            "ev-linked",
			SkillName:     "linked-skill",
			SkillFilePath: filepath.Join(linkedDir, "SKILL.md"),
		},
		{
			ID:            "ev-local",
			SkillName:     "local-skill",
			SkillFilePath: filepath.Join(localDir, "SKILL.md"),
		},
		{
			ID:            "ev-unlinked-same-name",
			SkillName:     "same-name",
			SkillFilePath: filepath.Join(unlinkedDir, "SKILL.md"),
		},
	}

	resolveUsageEventsByDir(events, resolver)

	if events[0].SkillID != "skill-linked" || events[0].SkillName != "Linked Skill" {
		t.Fatalf("expected linked event resolved by dir, got (%q, %q)", events[0].SkillID, events[0].SkillName)
	}
	if events[1].SkillID != "skill-local" || events[1].SkillName != "Local Skill" {
		t.Fatalf("expected local event resolved by dir, got (%q, %q)", events[1].SkillID, events[1].SkillName)
	}
	if events[2].SkillID != "" || events[2].SkillName != "same-name" {
		t.Fatalf("expected unlinked same-name event to remain unresolved, got (%q, %q)", events[2].SkillID, events[2].SkillName)
	}

	ranking := buildUsageRanking(events, int64(len(events)))
	if len(ranking) != 3 {
		t.Fatalf("expected 3 ranking rows, got %d", len(ranking))
	}
	for _, row := range ranking {
		if row.SkillName == "same-name" && row.SkillID != "" {
			t.Fatalf("expected same-name row to stay untracked, got SkillID=%q", row.SkillID)
		}
	}
}
