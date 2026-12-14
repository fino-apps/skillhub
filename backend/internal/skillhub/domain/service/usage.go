package service

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

const (
	defaultUsageLookback    = 30
	usageDedupeWindowSecond = 300
	sharedUserSkillsRelDir  = ".agents/skills"
)

type usageLineParser func(line, sessionID, activeProject string) ([]rawUsageHit, string, string)

type usagePlatformSpec struct {
	ID            string
	Label         string
	UserRelDir    string
	ProjectSubdir string
	LogRootRel    string
	Parser        usageLineParser
}

// usagePlatforms 统一维护默认平台清单、技能目录规则及日志解析能力。
var usagePlatforms = []usagePlatformSpec{
	{
		ID:            "claude",
		Label:         "Claude Code",
		UserRelDir:    ".claude/skills",
		ProjectSubdir: ".claude/skills",
		LogRootRel:    ".claude/projects",
		Parser:        parseClaudeUsageLine,
	},
	{
		ID:            "codex",
		Label:         "Codex",
		UserRelDir:    ".codex/skills",
		ProjectSubdir: ".codex/skills",
		LogRootRel:    ".codex/sessions",
		Parser:        parseCodexUsageLine,
	},
	{
		ID:            "gemini",
		Label:         "Gemini CLI",
		UserRelDir:    ".gemini/skills",
		ProjectSubdir: ".gemini/skills",
	},
	{
		ID:            "antigravity",
		Label:         "Antigravity",
		UserRelDir:    ".gemini/antigravity/skills",
		ProjectSubdir: ".gemini/antigravity/skills",
	},
	{
		ID:            "cursor",
		Label:         "Cursor",
		UserRelDir:    ".cursor/skills",
		ProjectSubdir: ".cursor/skills",
	},
	{
		ID:            "copilot",
		Label:         "GitHub Copilot",
		UserRelDir:    ".copilot/skills",
		ProjectSubdir: ".github/skills",
	},
	{
		ID:            "opencode",
		Label:         "OpenCode",
		UserRelDir:    ".config/opencode/skills",
		ProjectSubdir: ".opencode/skills",
	},
	{
		ID:            "codebuddy",
		Label:         "CodeBuddy",
		UserRelDir:    ".codebuddy/skills",
		ProjectSubdir: ".codebuddy/skills",
	},
	{
		ID:            "junie",
		Label:         "Junie",
		UserRelDir:    ".junie/skills",
		ProjectSubdir: ".junie/skills",
	},
	{
		ID:            "pi",
		Label:         "Pi",
		UserRelDir:    ".pi/agent/skills",
		ProjectSubdir: ".pi/agent/skills",
	},
}

var (
	skillPathRegexp     = regexp.MustCompile(`([^\s"'` + "`" + `()<>]+?[/\\]SKILL\.md)\b`)
	platformByID        = buildPlatformMap()
	userSkillRelDirs    = buildUserSkillRelDirs()
	projectSkillMarkers = buildProjectSkillMarkers()
)

func buildPlatformMap() map[string]usagePlatformSpec {
	out := make(map[string]usagePlatformSpec, len(usagePlatforms))
	for _, p := range usagePlatforms {
		out[p.ID] = p
	}
	return out
}

func buildUserSkillRelDirs() []string {
	dirs := []string{sharedUserSkillsRelDir}
	for _, p := range usagePlatforms {
		if p.UserRelDir != "" && !slices.Contains(dirs, p.UserRelDir) {
			dirs = append(dirs, p.UserRelDir)
		}
	}
	return dirs
}

func buildProjectSkillMarkers() []string {
	markers := []string{"/" + sharedUserSkillsRelDir + "/"}
	for _, p := range usagePlatforms {
		if p.ProjectSubdir != "" {
			marker := "/" + p.ProjectSubdir + "/"
			if !slices.Contains(markers, marker) {
				markers = append(markers, marker)
			}
		}
	}
	return markers
}

func defaultEnabledUsageClients() []string {
	var out []string
	for _, p := range usagePlatforms {
		if p.Parser != nil {
			out = append(out, p.ID)
		}
	}
	return out
}

type UsageClientOption struct {
	ID        string
	Label     string
	Supported bool
}

type UsageSettingsView struct {
	Enabled          bool
	Clients          []string
	LookbackDays     int32
	LastScannedAt    int64
	LastScanError    string
	TotalEvents      int64
	TrackedFiles     int64
	AvailableClients []UsageClientOption
}

type UsageScanResult struct {
	Settings     UsageSettingsView
	NewEvents    int
	ScannedFiles int
}

type UsageBreakdown struct {
	Key        string
	Label      string
	Calls      int64
	Percentage float64
}

type UsageDaySegment struct {
	Key   string
	Label string
	Calls int64
}

type UsageDailyBucket struct {
	DayKey     string
	Label      string
	TotalCalls int64
	Segments   []UsageDaySegment
}

type UsageSkillRank struct {
	SkillID    string
	SkillName  string
	Calls      int64
	Percentage float64
	LastUsedAt int64
	ByClient   []UsageBreakdown
	ByProject  []UsageBreakdown
}

type UsageWorkspaceOption struct {
	WorkspacePath  string
	WorkspaceScope string
	Label          string
	Calls          int64
}

type UsageStatsQuery struct {
	Days           int
	Offset         int
	GroupBy        string
	WorkspacePath  string
	WorkspaceScope string
}

type UsageStatsView struct {
	Enabled       bool
	LastScannedAt int64
	LastScanError string
	RangeStart    string
	RangeEnd      string
	TotalCalls    int64
	GroupBy       string
	SeriesLegend  []UsageBreakdown
	Daily         []UsageDailyBucket
	Ranking       []UsageSkillRank
	Workspaces    []UsageWorkspaceOption
}

type UsageServiceDeps struct {
	Store   repo.UsageStore
	Library repo.Library
	HomeDir string
	Now     func() time.Time
}

type UsageService struct {
	store   repo.UsageStore
	library repo.Library
	homeDir string
	now     func() time.Time
	scanMu  sync.Mutex
}

// NewUsageService 创建基于本地会话日志的 Skill 调用统计服务。
func NewUsageService(deps UsageServiceDeps) *UsageService {
	home := strings.TrimSpace(deps.HomeDir)
	if home == "" {
		if detected, err := os.UserHomeDir(); err == nil {
			home = detected
		}
	}

	nowFn := deps.Now
	if nowFn == nil {
		nowFn = time.Now
	}

	return &UsageService{
		store:   deps.Store,
		library: deps.Library,
		homeDir: filepath.Clean(home),
		now:     nowFn,
	}
}

// Settings 返回当前调用统计配置、可用平台与运行状态。
func (s *UsageService) Settings(ctx context.Context) (UsageSettingsView, error) {
	cfg, err := s.loadSettings(ctx)
	if err != nil {
		return UsageSettingsView{}, err
	}

	totalEvents, trackedFiles, err := s.store.StatsMeta(ctx)
	if err != nil {
		return UsageSettingsView{}, err
	}

	available := make([]UsageClientOption, 0, len(usagePlatforms))
	for _, p := range usagePlatforms {
		available = append(available, UsageClientOption{
			ID:        p.ID,
			Label:     p.Label,
			Supported: p.Parser != nil,
		})
	}

	return UsageSettingsView{
		Enabled:          cfg.Enabled,
		Clients:          cfg.Clients,
		LookbackDays:     cfg.LookbackDays,
		LastScannedAt:    cfg.LastScannedAt,
		LastScanError:    cfg.LastScanError,
		TotalEvents:      totalEvents,
		TrackedFiles:     trackedFiles,
		AvailableClients: available,
	}, nil
}

// UpdateSettings 更新统计开关、启用平台与回溯天数。
func (s *UsageService) UpdateSettings(ctx context.Context, enabled bool, clients []string, lookbackDays int32) (UsageSettingsView, error) {
	normalizedClients, err := normalizeUsageClients(clients)
	if err != nil {
		return UsageSettingsView{}, err
	}

	if lookbackDays <= 0 {
		lookbackDays = defaultUsageLookback
	}
	if lookbackDays > 365 {
		return UsageSettingsView{}, fmt.Errorf("%w: 回溯天数不能超过 365 天", ErrInvalid)
	}

	current, err := s.loadSettings(ctx)
	if err != nil {
		return UsageSettingsView{}, err
	}

	current.Enabled = enabled
	current.Clients = normalizedClients
	current.LookbackDays = lookbackDays
	if err := s.store.SaveSettings(ctx, current); err != nil {
		return UsageSettingsView{}, err
	}

	return s.Settings(ctx)
}

// Clear 清空所有历史调用事件与增量游标。
func (s *UsageService) Clear(ctx context.Context) (UsageSettingsView, error) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()

	if err := s.store.ClearAll(ctx); err != nil {
		return UsageSettingsView{}, err
	}

	cfg, err := s.loadSettings(ctx)
	if err != nil {
		return UsageSettingsView{}, err
	}

	cfg.LastScannedAt = 0
	cfg.LastScanError = ""
	if err := s.store.SaveSettings(ctx, cfg); err != nil {
		return UsageSettingsView{}, err
	}

	return s.Settings(ctx)
}

// Scan 增量扫描本地会话日志并提取 Skill 调用事件。
func (s *UsageService) Scan(ctx context.Context, force bool) (UsageScanResult, error) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()

	cfg, err := s.loadSettings(ctx)
	if err != nil {
		return UsageScanResult{}, err
	}

	if !cfg.Enabled && !force {
		view, err := s.Settings(ctx)
		if err != nil {
			return UsageScanResult{}, err
		}

		return UsageScanResult{Settings: view}, nil
	}

	cursors, err := s.store.ListCursors(ctx)
	if err != nil {
		return UsageScanResult{}, err
	}
	cursorByPath := make(map[string]repo.UsageCursorRecord, len(cursors))
	for _, cursor := range cursors {
		cursorByPath[cursor.FilePath] = cursor
	}

	resolver, err := s.newSkillResolver(ctx)
	if err != nil {
		return UsageScanResult{}, err
	}

	now := s.now()
	cutoff := now.AddDate(0, 0, -int(cfg.LookbackDays))
	mergedEvents := make(map[string]repo.UsageEventRecord)
	scannedFiles := 0

	for _, clientID := range cfg.Clients {
		spec, ok := platformByID[clientID]
		if !ok || spec.Parser == nil {
			continue
		}

		count, err := s.scanPlatformLogs(ctx, spec, cutoff, force, cursorByPath, resolver, mergedEvents)
		if err != nil {
			return UsageScanResult{}, err
		}
		scannedFiles += count
	}

	eventsToSave := make([]repo.UsageEventRecord, 0, len(mergedEvents))
	for _, ev := range mergedEvents {
		eventsToSave = append(eventsToSave, ev)
	}

	inserted, err := s.store.UpsertEvents(ctx, eventsToSave)
	if err != nil {
		cfg.LastScanError = err.Error()
		_ = s.store.SaveSettings(ctx, cfg)
		return UsageScanResult{}, err
	}

	cfg.LastScannedAt = now.Unix()
	cfg.LastScanError = ""
	if err := s.store.SaveSettings(ctx, cfg); err != nil {
		return UsageScanResult{}, err
	}

	view, err := s.Settings(ctx)
	if err != nil {
		return UsageScanResult{}, err
	}

	return UsageScanResult{
		Settings:     view,
		NewEvents:    inserted,
		ScannedFiles: scannedFiles,
	}, nil
}

func (s *UsageService) scanPlatformLogs(
	ctx context.Context,
	spec usagePlatformSpec,
	cutoff time.Time,
	force bool,
	cursorByPath map[string]repo.UsageCursorRecord,
	resolver *skillResolver,
	mergedEvents map[string]repo.UsageEventRecord,
) (int, error) {
	if s.homeDir == "" || spec.LogRootRel == "" {
		return 0, nil
	}

	root := filepath.Join(s.homeDir, filepath.FromSlash(spec.LogRootRel))
	scanned := 0

	var files []string
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err == nil && d != nil && !d.IsDir() && strings.HasSuffix(d.Name(), ".jsonl") {
			files = append(files, path)
		}
		return nil
	})

	for _, path := range files {
		if err := ctx.Err(); err != nil {
			return scanned, err
		}

		info, statErr := os.Stat(path)
		if statErr != nil || info.IsDir() || info.ModTime().Before(cutoff) {
			continue
		}

		cursor, exists := cursorByPath[path]
		mtimeNano := info.ModTime().UnixNano()
		size := info.Size()
		if !force && exists && cursor.FileMtime == mtimeNano && cursor.FileSize == size {
			continue
		}

		offset := cursor.ByteOffset
		if force || !exists || size < offset {
			offset = 0
		}

		parsed, nextOffset, nextSession, nextProject, parseErr := scanLogFile(spec, path, offset, cursor.SessionID, cursor.ActiveProjectPath, resolver)
		if parseErr != nil {
			continue
		}

		scanned++
		for _, ev := range parsed {
			mergeUsageEvent(mergedEvents, ev)
		}

		if err := s.store.UpsertCursor(ctx, repo.UsageCursorRecord{
			ID:                digestUsageKey(path),
			Client:            spec.ID,
			FilePath:          path,
			FileMtime:         mtimeNano,
			FileSize:          size,
			ByteOffset:        nextOffset,
			SessionID:         nextSession,
			ActiveProjectPath: nextProject,
		}); err != nil {
			return scanned, err
		}
	}

	return scanned, nil
}

// Stats 按时间范围、工作区和分组维度聚合调用统计数据。
func (s *UsageService) Stats(ctx context.Context, query UsageStatsQuery) (UsageStatsView, error) {
	cfg, err := s.loadSettings(ctx)
	if err != nil {
		return UsageStatsView{}, err
	}

	days := query.Days
	if days != 7 && days != 30 {
		days = 7
	}
	offset := max(0, query.Offset)

	groupBy := strings.TrimSpace(query.GroupBy)
	switch groupBy {
	case "", "client":
		groupBy = "client"
	case "project", "skill":
	default:
		return UsageStatsView{}, fmt.Errorf("%w: 不支持的分组维度 %s", ErrInvalid, groupBy)
	}

	now := s.now()
	endDay := startOfLocalDay(now).AddDate(0, 0, -offset*days)
	startDay := endDay.AddDate(0, 0, -(days - 1))

	events, err := s.store.ListEvents(ctx, repo.UsageEventQuery{
		StartUnix:      startDay.Unix(),
		EndUnix:        endDay.AddDate(0, 0, 1).Unix(),
		WorkspacePath:  normalizeWorkspaceFilterPath(query.WorkspacePath),
		WorkspaceScope: strings.TrimSpace(query.WorkspaceScope),
	})
	if err != nil {
		return UsageStatsView{}, err
	}

	workspaceSummaries, err := s.store.ListWorkspaceSummary(ctx)
	if err != nil {
		return UsageStatsView{}, err
	}

	workspaces := make([]UsageWorkspaceOption, 0, len(workspaceSummaries))
	for _, ws := range workspaceSummaries {
		workspaces = append(workspaces, UsageWorkspaceOption{
			WorkspacePath:  ws.WorkspacePath,
			WorkspaceScope: ws.WorkspaceScope,
			Label:          ws.WorkspaceLabel,
			Calls:          ws.Calls,
		})
	}

	totalCalls := int64(len(events))
	legend, daily := buildUsageSeries(startDay, days, groupBy, events)
	ranking := buildUsageRanking(events, totalCalls)

	return UsageStatsView{
		Enabled:       cfg.Enabled,
		LastScannedAt: cfg.LastScannedAt,
		LastScanError: cfg.LastScanError,
		RangeStart:    startDay.Format("2006/1/2"),
		RangeEnd:      endDay.Format("2006/1/2"),
		TotalCalls:    totalCalls,
		GroupBy:       groupBy,
		SeriesLegend:  legend,
		Daily:         daily,
		Ranking:       ranking,
		Workspaces:    workspaces,
	}, nil
}

func (s *UsageService) loadSettings(ctx context.Context) (repo.UsageSettingsRecord, error) {
	record, err := s.store.GetSettings(ctx)
	if errors.Is(err, repo.ErrNotFound) {
		return repo.UsageSettingsRecord{
			Enabled:      false,
			Clients:      defaultEnabledUsageClients(),
			LookbackDays: defaultUsageLookback,
		}, nil
	}
	if err != nil {
		return repo.UsageSettingsRecord{}, err
	}

	if len(record.Clients) == 0 {
		record.Clients = defaultEnabledUsageClients()
	}
	if record.LookbackDays <= 0 {
		record.LookbackDays = defaultUsageLookback
	}
	return record, nil
}

func normalizeUsageClients(clients []string) ([]string, error) {
	if len(clients) == 0 {
		return defaultEnabledUsageClients(), nil
	}

	seen := make(map[string]struct{}, len(clients))
	out := make([]string, 0, len(clients))
	for _, raw := range clients {
		c := strings.ToLower(strings.TrimSpace(raw))
		if c == "" {
			continue
		}
		if _, ok := platformByID[c]; !ok {
			return nil, fmt.Errorf("%w: 不支持的客户端 %s", ErrInvalid, raw)
		}
		if _, ok := seen[c]; ok {
			continue
		}
		seen[c] = struct{}{}
		out = append(out, c)
	}

	if len(out) == 0 {
		return nil, fmt.Errorf("%w: 至少需要选择一个客户端", ErrInvalid)
	}
	return out, nil
}

type skillResolver struct {
	byLinkDir    map[string]skillMeta
	byLocalPath  map[string]skillMeta
	byLowerName  map[string]skillMeta
	userBaseDirs []string
}

type skillMeta struct {
	ID   string
	Name string
}

func (s *UsageService) newSkillResolver(ctx context.Context) (*skillResolver, error) {
	r := &skillResolver{
		byLinkDir:   make(map[string]skillMeta),
		byLocalPath: make(map[string]skillMeta),
		byLowerName: make(map[string]skillMeta),
	}

	for _, rel := range userSkillRelDirs {
		if s.homeDir != "" {
			r.userBaseDirs = append(r.userBaseDirs, filepath.Clean(filepath.Join(s.homeDir, filepath.FromSlash(rel))))
		}
	}

	if s.library == nil {
		return r, nil
	}

	skills, _, err := s.library.Skills(ctx, repo.SkillFilter{}, 1000, "")
	if err != nil {
		return nil, err
	}

	byID := make(map[string]skillMeta, len(skills))
	for _, sk := range skills {
		meta := skillMeta{
			ID:   string(sk.ID),
			Name: sk.Name,
		}
		byID[meta.ID] = meta
		if lp := strings.TrimSpace(sk.LocalPath); lp != "" {
			r.byLocalPath[filepath.Clean(lp)] = meta
		}
		if name := strings.ToLower(strings.TrimSpace(sk.Name)); name != "" {
			r.byLowerName[name] = meta
		}
	}

	links, err := s.store.ListWorkspaceLinks(ctx)
	if err == nil {
		for _, link := range links {
			if meta, ok := byID[link.SkillID]; ok {
				r.byLinkDir[filepath.Clean(link.Directory)] = meta
			}
		}
	}

	return r, nil
}

func (r *skillResolver) resolve(skillName, skillDir string) (string, string) {
	if skillDir != "" {
		cleanDir := filepath.Clean(skillDir)
		if meta, ok := r.byLinkDir[cleanDir]; ok {
			return meta.ID, meta.Name
		}
		if meta, ok := r.byLocalPath[cleanDir]; ok {
			return meta.ID, meta.Name
		}
		if resolved, err := filepath.EvalSymlinks(cleanDir); err == nil {
			cleanResolved := filepath.Clean(resolved)
			if meta, ok := r.byLinkDir[cleanResolved]; ok {
				return meta.ID, meta.Name
			}
			if meta, ok := r.byLocalPath[cleanResolved]; ok {
				return meta.ID, meta.Name
			}
		}
	}

	if meta, ok := r.byLowerName[strings.ToLower(strings.TrimSpace(skillName))]; ok {
		return meta.ID, meta.Name
	}
	return "", skillName
}

type rawUsageHit struct {
	SkillName     string
	SkillFilePath string
	OccurredAt    int64
	SessionID     string
	ProjectPath   string
}

func scanLogFile(
	spec usagePlatformSpec,
	path string,
	offset int64,
	sessionID string,
	activeProject string,
	resolver *skillResolver,
) ([]repo.UsageEventRecord, int64, string, string, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, offset, sessionID, activeProject, err
	}
	defer file.Close()

	if offset > 0 {
		if _, err := file.Seek(offset, io.SeekStart); err != nil {
			return nil, offset, sessionID, activeProject, err
		}
	}

	if sessionID == "" {
		sessionID = strings.TrimSuffix(filepath.Base(path), ".jsonl")
	}

	reader := bufio.NewReaderSize(file, 64*1024)
	currentOffset := offset
	var events []repo.UsageEventRecord

	for {
		line, readErr := reader.ReadString('\n')
		if len(line) > 0 {
			if strings.HasSuffix(line, "\n") {
				currentOffset += int64(len(line))
			} else if errors.Is(readErr, io.EOF) {
				// 忽略未写完的最后半行，等待下次追加完成后再读取。
				break
			}

			trimmed := strings.TrimSpace(line)
			if trimmed != "" && shouldInspectUsageLine(trimmed) {
				var hits []rawUsageHit
				hits, sessionID, activeProject = spec.Parser(trimmed, sessionID, activeProject)
				for _, hit := range hits {
					if ev, ok := buildUsageEvent(spec.ID, hit, resolver); ok {
						events = append(events, ev)
					}
				}
			}
		}

		if readErr != nil {
			if errors.Is(readErr, io.EOF) {
				break
			}
			return events, currentOffset, sessionID, activeProject, readErr
		}
	}

	return events, currentOffset, sessionID, activeProject, nil
}

func shouldInspectUsageLine(line string) bool {
	return strings.Contains(line, "SKILL.md") ||
		strings.Contains(line, `"Skill"`) ||
		strings.Contains(line, `"session_meta"`) ||
		strings.Contains(line, `"turn_context"`) ||
		strings.Contains(line, `"cwd"`)
}

type claudeLogEntry struct {
	SessionID string `json:"sessionId"`
	Cwd       string `json:"cwd"`
	Timestamp string `json:"timestamp"`
	Message   struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type claudeContentBlock struct {
	Type  string                 `json:"type"`
	Name  string                 `json:"name"`
	Input map[string]interface{} `json:"input"`
}

func parseClaudeUsageLine(line, sessionID, activeProject string) ([]rawUsageHit, string, string) {
	var entry claudeLogEntry
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		return nil, sessionID, activeProject
	}

	if sid := strings.TrimSpace(entry.SessionID); sid != "" {
		sessionID = sid
	}
	if cwd := strings.TrimSpace(entry.Cwd); cwd != "" {
		activeProject = filepath.Clean(cwd)
	}

	if !strings.Contains(line, "SKILL.md") && !strings.Contains(line, `"Skill"`) {
		return nil, sessionID, activeProject
	}

	var blocks []claudeContentBlock
	if len(entry.Message.Content) == 0 || json.Unmarshal(entry.Message.Content, &blocks) != nil {
		return nil, sessionID, activeProject
	}

	occurredAt := parseLogTimestamp(entry.Timestamp)
	var hits []rawUsageHit
	for _, block := range blocks {
		if block.Type != "tool_use" {
			continue
		}

		switch block.Name {
		case "Skill":
			if name := stringFromMap(block.Input, "skill", "name"); name != "" {
				hits = append(hits, rawUsageHit{
					SkillName:   name,
					OccurredAt:  occurredAt,
					SessionID:   sessionID,
					ProjectPath: activeProject,
				})
			}
		case "Read", "read_file":
			if fp := stringFromMap(block.Input, "file_path", "path"); isSkillMarkdownPath(fp) {
				hits = append(hits, rawUsageHit{
					SkillName:     skillNameFromPath(fp),
					SkillFilePath: fp,
					OccurredAt:    occurredAt,
					SessionID:     sessionID,
					ProjectPath:   activeProject,
				})
			}
		case "Bash":
			for _, p := range extractSkillPaths(stringFromMap(block.Input, "command")) {
				hits = append(hits, rawUsageHit{
					SkillName:     skillNameFromPath(p),
					SkillFilePath: p,
					OccurredAt:    occurredAt,
					SessionID:     sessionID,
					ProjectPath:   activeProject,
				})
			}
		}
	}

	return hits, sessionID, activeProject
}

type codexLogEntry struct {
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

type codexPayload struct {
	ID        string `json:"id"`
	Cwd       string `json:"cwd"`
	Arguments string `json:"arguments"`
	Input     string `json:"input"`
}

func parseCodexUsageLine(line, sessionID, activeProject string) ([]rawUsageHit, string, string) {
	var entry codexLogEntry
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		return nil, sessionID, activeProject
	}

	var payload codexPayload
	if len(entry.Payload) > 0 {
		_ = json.Unmarshal(entry.Payload, &payload)
	}

	if entry.Type == "session_meta" {
		if sid := strings.TrimSpace(payload.ID); sid != "" {
			sessionID = sid
		}
		if cwd := strings.TrimSpace(payload.Cwd); cwd != "" {
			activeProject = filepath.Clean(cwd)
		}
		return nil, sessionID, activeProject
	}

	if cwd := strings.TrimSpace(payload.Cwd); cwd != "" {
		activeProject = filepath.Clean(cwd)
	}

	if !strings.Contains(line, "SKILL.md") {
		return nil, sessionID, activeProject
	}

	var candidatePaths []string
	if payload.Arguments != "" {
		var argMap map[string]interface{}
		if json.Unmarshal([]byte(payload.Arguments), &argMap) == nil {
			if fp := stringFromMap(argMap, "file_path", "path", "target_file"); isSkillMarkdownPath(fp) {
				candidatePaths = append(candidatePaths, fp)
			}
			if cmd := stringFromMap(argMap, "cmd", "command"); cmd != "" {
				candidatePaths = append(candidatePaths, extractSkillPaths(cmd)...)
			}
		} else {
			candidatePaths = append(candidatePaths, extractSkillPaths(payload.Arguments)...)
		}
	}
	if payload.Input != "" {
		candidatePaths = append(candidatePaths, extractSkillPaths(payload.Input)...)
	}
	if len(candidatePaths) == 0 {
		candidatePaths = extractSkillPaths(line)
	}

	occurredAt := parseLogTimestamp(entry.Timestamp)
	seen := make(map[string]struct{}, len(candidatePaths))
	var hits []rawUsageHit
	for _, p := range candidatePaths {
		clean := filepath.Clean(p)
		if _, ok := seen[clean]; ok {
			continue
		}
		seen[clean] = struct{}{}
		hits = append(hits, rawUsageHit{
			SkillName:     skillNameFromPath(clean),
			SkillFilePath: clean,
			OccurredAt:    occurredAt,
			SessionID:     sessionID,
			ProjectPath:   activeProject,
		})
	}

	return hits, sessionID, activeProject
}

func buildUsageEvent(client string, hit rawUsageHit, resolver *skillResolver) (repo.UsageEventRecord, bool) {
	if hit.OccurredAt <= 0 || strings.TrimSpace(hit.SkillName) == "" {
		return repo.UsageEventRecord{}, false
	}

	scope, wsPath, skillDir := classifyUsageWorkspace(hit, resolver)
	skillID, resolvedName := resolver.resolve(hit.SkillName, skillDir)
	if resolvedName == "" {
		resolvedName = hit.SkillName
	}

	skillKey := skillID
	if skillKey == "" {
		skillKey = strings.ToLower(strings.TrimSpace(resolvedName))
	}

	windowBucket := hit.OccurredAt / usageDedupeWindowSecond
	eventID := digestUsageKey(fmt.Sprintf("%s|%s|%s|%d", client, hit.SessionID, skillKey, windowBucket))
	dayKey := time.Unix(hit.OccurredAt, 0).In(time.Local).Format("2006-01-02")

	return repo.UsageEventRecord{
		ID:             eventID,
		SkillID:        skillID,
		SkillName:      resolvedName,
		Client:         client,
		SessionID:      hit.SessionID,
		WorkspaceScope: scope,
		WorkspacePath:  wsPath,
		WorkspaceLabel: formatWorkspaceLabel(scope, wsPath),
		SkillFilePath:  hit.SkillFilePath,
		OccurredAt:     hit.OccurredAt,
		DayKey:         dayKey,
	}, true
}

func classifyUsageWorkspace(hit rawUsageHit, resolver *skillResolver) (scope string, wsPath string, skillDir string) {
	rawPath := strings.TrimSpace(hit.SkillFilePath)
	if rawPath != "" {
		cleanFile := filepath.Clean(rawPath)
		skillDir = filepath.Dir(cleanFile)
		slashFile := filepath.ToSlash(cleanFile)

		for _, userBase := range resolver.userBaseDirs {
			if hasPathPrefix(cleanFile, userBase) {
				return "user", userBase, skillDir
			}
		}

		for _, marker := range projectSkillMarkers {
			if idx := strings.Index(slashFile, marker); idx > 0 {
				projectRoot := filepath.Clean(filepath.FromSlash(slashFile[:idx]))
				return "project", projectRoot, skillDir
			}
		}

		if hit.ProjectPath != "" {
			return "project", filepath.Clean(hit.ProjectPath), skillDir
		}
		return "unknown", "", skillDir
	}

	// 无文件路径时（如 Claude Skill 工具调用），按 Project > User 优先级判定。
	if hit.ProjectPath != "" {
		for _, rel := range userSkillRelDirs {
			candidateDir := filepath.Join(hit.ProjectPath, filepath.FromSlash(rel), hit.SkillName)
			if _, err := os.Stat(filepath.Join(candidateDir, "SKILL.md")); err == nil {
				return "project", filepath.Clean(hit.ProjectPath), candidateDir
			}
		}
	}

	for _, userBase := range resolver.userBaseDirs {
		candidateDir := filepath.Join(userBase, hit.SkillName)
		if _, err := os.Stat(filepath.Join(candidateDir, "SKILL.md")); err == nil {
			return "user", userBase, candidateDir
		}
	}

	if hit.ProjectPath != "" {
		return "project", filepath.Clean(hit.ProjectPath), ""
	}
	return "unknown", "", ""
}

func mergeUsageEvent(target map[string]repo.UsageEventRecord, ev repo.UsageEventRecord) {
	existing, ok := target[ev.ID]
	if !ok {
		target[ev.ID] = ev
		return
	}

	if scopePriority(ev.WorkspaceScope) > scopePriority(existing.WorkspaceScope) {
		target[ev.ID] = ev
	}
}

func scopePriority(scope string) int {
	switch scope {
	case "project":
		return 3
	case "user":
		return 2
	default:
		return 1
	}
}

func buildUsageSeries(startDay time.Time, days int, groupBy string, events []repo.UsageEventRecord) ([]UsageBreakdown, []UsageDailyBucket) {
	groupTotals := make(map[string]int64)
	groupLabels := make(map[string]string)
	dayGroupCounts := make(map[string]map[string]int64)

	for _, ev := range events {
		key, label := eventGroupKeyLabel(groupBy, ev)
		groupTotals[key]++
		groupLabels[key] = label

		if dayGroupCounts[ev.DayKey] == nil {
			dayGroupCounts[ev.DayKey] = make(map[string]int64)
		}
		dayGroupCounts[ev.DayKey][key]++
	}

	totalCalls := int64(len(events))
	legend := sortBreakdowns(groupTotals, groupLabels, totalCalls, 5)
	topKeys := make([]string, 0, len(legend))
	for _, item := range legend {
		if item.Key != "__other__" {
			topKeys = append(topKeys, item.Key)
		}
	}

	daily := make([]UsageDailyBucket, 0, days)
	for i := 0; i < days; i++ {
		day := startDay.AddDate(0, 0, i)
		dayKey := day.Format("2006-01-02")
		counts := dayGroupCounts[dayKey]

		var dayTotal int64
		var segments []UsageDaySegment
		var otherCalls int64

		for _, k := range topKeys {
			c := counts[k]
			dayTotal += c
			if c > 0 {
				segments = append(segments, UsageDaySegment{
					Key:   k,
					Label: groupLabels[k],
					Calls: c,
				})
			}
		}

		for k, c := range counts {
			if !slices.Contains(topKeys, k) {
				dayTotal += c
				otherCalls += c
			}
		}
		if otherCalls > 0 {
			segments = append(segments, UsageDaySegment{
				Key:   "__other__",
				Label: "其他",
				Calls: otherCalls,
			})
		}

		daily = append(daily, UsageDailyBucket{
			DayKey:     dayKey,
			Label:      fmt.Sprintf("%d月%d日", int(day.Month()), day.Day()),
			TotalCalls: dayTotal,
			Segments:   segments,
		})
	}

	return legend, daily
}

func buildUsageRanking(events []repo.UsageEventRecord, totalCalls int64) []UsageSkillRank {
	type agg struct {
		skillID      string
		skillName    string
		calls        int64
		lastUsedAt   int64
		clientCounts map[string]int64
		clientLabels map[string]string
		projCounts   map[string]int64
		projLabels   map[string]string
	}

	bySkill := make(map[string]*agg)
	for _, ev := range events {
		key := ev.SkillID
		if key == "" {
			key = "name:" + strings.ToLower(ev.SkillName)
		}

		item, ok := bySkill[key]
		if !ok {
			item = &agg{
				skillID:      ev.SkillID,
				skillName:    ev.SkillName,
				clientCounts: make(map[string]int64),
				clientLabels: make(map[string]string),
				projCounts:   make(map[string]int64),
				projLabels:   make(map[string]string),
			}
			bySkill[key] = item
		}

		item.calls++
		if ev.OccurredAt > item.lastUsedAt {
			item.lastUsedAt = ev.OccurredAt
		}

		cKey, cLabel := eventGroupKeyLabel("client", ev)
		item.clientCounts[cKey]++
		item.clientLabels[cKey] = cLabel

		pKey, pLabel := eventGroupKeyLabel("project", ev)
		item.projCounts[pKey]++
		item.projLabels[pKey] = pLabel
	}

	ranking := make([]UsageSkillRank, 0, len(bySkill))
	for _, item := range bySkill {
		ranking = append(ranking, UsageSkillRank{
			SkillID:    item.skillID,
			SkillName:  item.skillName,
			Calls:      item.calls,
			Percentage: calcPercentage(item.calls, totalCalls),
			LastUsedAt: item.lastUsedAt,
			ByClient:   sortBreakdowns(item.clientCounts, item.clientLabels, item.calls, 0),
			ByProject:  sortBreakdowns(item.projCounts, item.projLabels, item.calls, 0),
		})
	}

	sort.Slice(ranking, func(i, j int) bool {
		if ranking[i].Calls != ranking[j].Calls {
			return ranking[i].Calls > ranking[j].Calls
		}
		if ranking[i].LastUsedAt != ranking[j].LastUsedAt {
			return ranking[i].LastUsedAt > ranking[j].LastUsedAt
		}
		return ranking[i].SkillName < ranking[j].SkillName
	})

	return ranking
}

func sortBreakdowns(counts map[string]int64, labels map[string]string, total int64, maxItems int) []UsageBreakdown {
	items := make([]UsageBreakdown, 0, len(counts))
	for k, c := range counts {
		items = append(items, UsageBreakdown{
			Key:        k,
			Label:      labels[k],
			Calls:      c,
			Percentage: calcPercentage(c, total),
		})
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].Calls != items[j].Calls {
			return items[i].Calls > items[j].Calls
		}
		return items[i].Label < items[j].Label
	})

	if maxItems > 0 && len(items) > maxItems {
		head := items[:maxItems]
		var otherCalls int64
		for _, tail := range items[maxItems:] {
			otherCalls += tail.Calls
		}
		head = append(head, UsageBreakdown{
			Key:        "__other__",
			Label:      "其他",
			Calls:      otherCalls,
			Percentage: calcPercentage(otherCalls, total),
		})
		return head
	}

	return items
}

func eventGroupKeyLabel(groupBy string, ev repo.UsageEventRecord) (string, string) {
	switch groupBy {
	case "project":
		if ev.WorkspacePath == "" {
			return "unknown", "未知工作区"
		}
		return ev.WorkspaceScope + ":" + ev.WorkspacePath, ev.WorkspaceLabel
	case "skill":
		if ev.SkillID != "" {
			return ev.SkillID, ev.SkillName
		}
		return "name:" + strings.ToLower(ev.SkillName), ev.SkillName
	default:
		if spec, ok := platformByID[ev.Client]; ok {
			return spec.ID, spec.Label
		}
		return ev.Client, ev.Client
	}
}

func formatWorkspaceLabel(scope, wsPath string) string {
	if wsPath == "" {
		return "未知工作区"
	}
	if scope == "user" {
		return "全局 · " + filepath.Base(filepath.Dir(wsPath)) + "/" + filepath.Base(wsPath)
	}
	return filepath.Base(wsPath)
}

func normalizeWorkspaceFilterPath(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	return filepath.Clean(trimmed)
}

func calcPercentage(part, total int64) float64 {
	if total <= 0 || part <= 0 {
		return 0
	}
	return float64(part) * 100.0 / float64(total)
}

func startOfLocalDay(t time.Time) time.Time {
	local := t.In(time.Local)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, time.Local)
}

func parseLogTimestamp(raw string) int64 {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0
	}
	if t, err := time.Parse(time.RFC3339Nano, trimmed); err == nil {
		return t.Unix()
	}
	if t, err := time.Parse(time.RFC3339, trimmed); err == nil {
		return t.Unix()
	}
	return 0
}

func stringFromMap(m map[string]interface{}, keys ...string) string {
	for _, k := range keys {
		if v, ok := m[k]; ok {
			if s, ok := v.(string); ok && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
	}
	return ""
}

func isSkillMarkdownPath(p string) bool {
	if strings.TrimSpace(p) == "" {
		return false
	}
	return filepath.Base(filepath.Clean(p)) == "SKILL.md"
}

func skillNameFromPath(p string) string {
	return filepath.Base(filepath.Dir(filepath.Clean(p)))
}

func extractSkillPaths(text string) []string {
	matches := skillPathRegexp.FindAllStringSubmatch(text, -1)
	if len(matches) == 0 {
		return nil
	}
	out := make([]string, 0, len(matches))
	for _, m := range matches {
		if len(m) > 1 {
			out = append(out, m[1])
		}
	}
	return out
}

func hasPathPrefix(path, prefix string) bool {
	rel, err := filepath.Rel(prefix, path)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func digestUsageKey(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])[:36]
}
