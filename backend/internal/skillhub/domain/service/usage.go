package service

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

var ErrUsageRebuildRequired = errors.New("所选助手有旧版统计，请在统计设置中手动重建历史统计")

const defaultUsageLookback = 30

type UsageClientOption struct {
	ID        string
	Label     string
	Supported bool
}

type UsageSettingsView struct {
	Exclusions       []repo.UsageExclusion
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
	SkillID       string
	SkillName     string
	SkillFilePath string
	Calls         int64
	Percentage    float64
	LastUsedAt    int64
	ByClient      []UsageBreakdown
	ByProject     []UsageBreakdown
	ByModel       []UsageBreakdown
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
	DayKey         string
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
	Hourly        []UsageDailyBucket
	Ranking       []UsageSkillRank
	Workspaces    []UsageWorkspaceOption
}

type OpenCodeMessage struct {
	SessionID  string
	Project    string
	Kind       string
	Data       string
	Created    int64
	Occurrence int64
}

type OpenCodePart struct {
	SessionID  string
	Project    string
	Data       string
	Created    int64
	Occurrence int64
}

type OpenCodeReader interface {
	ReadOpenCode(ctx context.Context, path string, sinceMillis int64) ([]OpenCodeMessage, []OpenCodePart, bool, error)
}

type UsageServiceDeps struct {
	Store          repo.UsageStore
	Library        repo.Library
	OpenCodeReader OpenCodeReader
	HomeDir        string
	Now            func() time.Time
}

type UsageService struct {
	store          repo.UsageStore
	library        repo.Library
	openCodeReader OpenCodeReader
	homeDir        string
	now            func() time.Time
	scanMu         sync.Mutex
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
		store:          deps.Store,
		library:        deps.Library,
		openCodeReader: deps.OpenCodeReader,
		homeDir:        filepath.Clean(home),
		now:            nowFn,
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
			Supported: p.Parser != nil || p.Snapshot,
		})
	}

	return UsageSettingsView{
		Enabled:          cfg.Enabled,
		Exclusions:       cfg.Exclusions,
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
	normalizedClients, err := normalizeUsageClients(clients, false)
	if err != nil {
		return UsageSettingsView{}, err
	}

	if lookbackDays <= 0 {
		lookbackDays = defaultUsageLookback
	}
	if lookbackDays > 365 {
		return UsageSettingsView{}, fmt.Errorf("%w: 回溯天数不能超过 365 天", ErrInvalid)
	}

	s.scanMu.Lock()
	defer s.scanMu.Unlock()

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

// SetExclusion controls whether a workspace is included in future scans.
func (s *UsageService) SetExclusion(ctx context.Context, path, scope string, excluded bool) (UsageSettingsView, error) {
	if strings.TrimSpace(path) == "" || !filepath.IsAbs(path) || (scope != "project" && scope != "user") {
		return UsageSettingsView{}, ErrInvalid
	}
	path = filepath.Clean(path)

	s.scanMu.Lock()
	defer s.scanMu.Unlock()

	cfg, err := s.loadSettings(ctx)
	if err != nil {
		return UsageSettingsView{}, err
	}
	cfg.Exclusions = slices.DeleteFunc(cfg.Exclusions, func(item repo.UsageExclusion) bool {
		return item.WorkspacePath == path && item.WorkspaceScope == scope
	})
	if excluded {
		cfg.Exclusions = append(cfg.Exclusions, repo.UsageExclusion{
			WorkspacePath:  path,
			WorkspaceScope: scope,
		})
	}

	if err := s.store.SaveSettings(ctx, cfg); err != nil {
		return UsageSettingsView{}, err
	}

	if excluded {
		if _, err := s.store.DeleteWorkspaceEvents(ctx, path, scope); err != nil {
			return UsageSettingsView{}, err
		}
	}
	return s.Settings(ctx)
}

func excludedUsageEvent(ev repo.UsageEventRecord, exclusions []repo.UsageExclusion) bool {
	for _, item := range exclusions {
		if item.WorkspaceScope == "project" && (ev.ProjectPath == item.WorkspacePath || (ev.ProjectPath == "" && ev.WorkspaceScope == "project" && ev.WorkspacePath == item.WorkspacePath)) {
			return true
		}
		if item.WorkspaceScope == "user" && ev.WorkspaceScope == "user" && ev.WorkspacePath == item.WorkspacePath {
			return true
		}
	}
	return false
}

// DeleteWorkspace removes the recorded events while keeping incremental scan cursors.
func (s *UsageService) DeleteWorkspace(ctx context.Context, path, scope string) (int64, error) {
	if strings.TrimSpace(path) == "" || (scope != "project" && scope != "user" && scope != "unknown") {
		return 0, ErrInvalid
	}

	s.scanMu.Lock()
	defer s.scanMu.Unlock()
	return s.store.DeleteWorkspaceEvents(ctx, path, scope)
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

// Scan 增量读取会话日志，或在完整读取成功后重建已选平台的统计。
func (s *UsageService) Scan(ctx context.Context, force bool) (_ UsageScanResult, scanErr error) {
	s.scanMu.Lock()
	defer s.scanMu.Unlock()

	cfg, err := s.loadSettings(ctx)
	if err != nil {
		return UsageScanResult{}, err
	}

	if !cfg.Enabled || len(cfg.Clients) == 0 {
		view, err := s.Settings(ctx)
		if err != nil {
			return UsageScanResult{}, err
		}

		return UsageScanResult{Settings: view}, nil
	}
	defer func() {
		if scanErr != nil && ctx.Err() == nil {
			cfg.LastScanError = scanErr.Error()
			_ = s.store.SaveSettings(ctx, cfg)
		}
	}()

	if !force {
		legacy, err := s.store.HasLegacyEvents(ctx, cfg.Clients)
		if err != nil {
			return UsageScanResult{}, err
		}
		if legacy {
			return UsageScanResult{}, ErrUsageRebuildRequired
		}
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
	var updatedCursors []repo.UsageCursorRecord
	scannedFiles := 0

	for _, clientID := range cfg.Clients {
		spec, ok := platformByID[clientID]
		if !ok || (spec.Parser == nil && !spec.Snapshot) {
			continue
		}

		var count int
		if spec.Snapshot {
			count, err = s.scanUsageSnapshot(ctx, spec.ID, cutoff, resolver, mergedEvents)
		} else {
			count, err = s.scanPlatformLogs(ctx, spec, cutoff, force, cursorByPath, resolver, mergedEvents, &updatedCursors)
		}
		if err != nil {
			return UsageScanResult{}, err
		}
		scannedFiles += count
	}

	eventsToSave := make([]repo.UsageEventRecord, 0, len(mergedEvents))
	for _, ev := range mergedEvents {
		if !excludedUsageEvent(ev, cfg.Exclusions) {
			eventsToSave = append(eventsToSave, ev)
		}
	}

	nextSettings := cfg
	nextSettings.LastScannedAt = now.Unix()
	nextSettings.LastScanError = ""
	inserted, err := s.store.SaveScan(ctx, nextSettings, eventsToSave, updatedCursors, force)
	if err != nil {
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
	updatedCursors *[]repo.UsageCursorRecord,
) (int, error) {
	if s.homeDir == "" || spec.LogRootRel == "" {
		return 0, nil
	}

	roots := usageLogRoots(s.homeDir, spec)
	if len(roots) == 0 {
		return 0, nil
	}

	scanned := 0
	var files []string
	for _, root := range roots {
		if err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if errors.Is(err, os.ErrNotExist) {
				return nil
			}
			if err != nil {
				return err
			}
			if !d.IsDir() && matchesUsageLogFile(d.Name(), spec) {
				files = append(files, path)
			}
			return nil
		}); err != nil {
			return 0, err
		}
	}

	for _, path := range files {
		if err := ctx.Err(); err != nil {
			return scanned, err
		}

		info, statErr := os.Stat(path)
		if errors.Is(statErr, os.ErrNotExist) {
			continue
		}
		if statErr != nil {
			return scanned, statErr
		}
		if info.IsDir() || info.ModTime().Before(cutoff) {
			continue
		}

		cursor, exists := cursorByPath[path]
		mtimeNano := info.ModTime().UnixNano()
		size := info.Size()
		if !force && exists && cursor.FileMtime == mtimeNano && cursor.FileSize == size {
			continue
		}

		offset := cursor.ByteOffset
		// Codex script reads are confirmed by a later tool result; zstd logs are always read from offset 0.
		reset := force || !exists || size < offset || spec.ID == "codex" || isZstdLogFile(path)
		if reset {
			offset = 0
		}

		state := usageParseState{
			SessionID: cursor.SessionID,
			Project:   cursor.ActiveProjectPath,
			Model:     cursor.ActiveModel,
			Effort:    cursor.ActiveEffort,
			Source:    cursor.ActiveSource,
		}
		if reset {
			state = usageParseState{}
		}

		state.HomeDir = s.homeDir
		parsed, nextOffset, nextState, parseErr := scanLogFile(spec, path, offset, state, resolver)
		if parseErr != nil {
			return scanned, parseErr
		}

		scanned++
		for _, ev := range parsed {
			if ev.OccurredAt >= cutoff.Unix() {
				mergeUsageEvent(mergedEvents, ev)
			}
		}

		*updatedCursors = append(*updatedCursors, repo.UsageCursorRecord{
			ID:                digestUsageKey(path),
			Client:            spec.ID,
			FilePath:          path,
			FileMtime:         mtimeNano,
			FileSize:          size,
			ByteOffset:        nextOffset,
			SessionID:         nextState.SessionID,
			ActiveProjectPath: nextState.Project,
			ActiveModel:       nextState.Model,
			ActiveEffort:      nextState.Effort,
			ActiveSource:      nextState.Source,
		})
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
	case "project", "skill", "model":
	default:
		return UsageStatsView{}, fmt.Errorf("%w: 不支持的分组维度 %s", ErrInvalid, groupBy)
	}

	now := s.now()
	dayKey := strings.TrimSpace(query.DayKey)
	var startDay time.Time
	var endDay time.Time
	if dayKey != "" {
		parsed, parseErr := time.ParseInLocation("2006-01-02", dayKey, time.Local)
		if parseErr != nil {
			return UsageStatsView{}, fmt.Errorf("%w: 日期格式应为 YYYY-MM-DD", ErrInvalid)
		}

		startDay = startOfLocalDay(parsed)
		endDay = startDay
		days = 1
	} else {
		endDay = startOfLocalDay(now).AddDate(0, 0, -offset*days)
		startDay = endDay.AddDate(0, 0, -(days - 1))
	}

	events, err := s.store.ListEvents(ctx, repo.UsageEventQuery{
		StartUnix:      startDay.Unix(),
		EndUnix:        endDay.AddDate(0, 0, 1).Unix(),
		WorkspacePath:  normalizeWorkspaceFilterPath(query.WorkspacePath),
		WorkspaceScope: strings.TrimSpace(query.WorkspaceScope),
	})
	if err != nil {
		return UsageStatsView{}, err
	}

	resolver, err := s.newSkillResolver(ctx)
	if err != nil {
		return UsageStatsView{}, err
	}
	resolveUsageEventsByDir(events, resolver)

	workspaceSummaries, err := s.store.ListWorkspaceSummary(ctx)
	if err != nil {
		return UsageStatsView{}, err
	}

	workspaces := make([]UsageWorkspaceOption, 0, len(workspaceSummaries))
	for _, ws := range workspaceSummaries {
		if ws.WorkspaceLabel == "" {
			ws.WorkspaceLabel = formatWorkspaceLabel(ws.WorkspaceScope, ws.WorkspacePath)
		}
		workspaces = append(workspaces, UsageWorkspaceOption{
			WorkspacePath:  ws.WorkspacePath,
			WorkspaceScope: ws.WorkspaceScope,
			Label:          ws.WorkspaceLabel,
			Calls:          ws.Calls,
		})
	}

	totalCalls := int64(len(events))
	var legend []UsageBreakdown
	var daily []UsageDailyBucket
	var hourly []UsageDailyBucket
	if dayKey != "" {
		legend, hourly = buildUsageHourlySeries(groupBy, events)
	} else {
		legend, daily = buildUsageSeries(startDay, days, groupBy, events)
	}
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
		Hourly:        hourly,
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

	if record.LookbackDays <= 0 {
		record.LookbackDays = defaultUsageLookback
	}
	record.Clients, _ = normalizeUsageClients(record.Clients, true)
	return record, nil
}

func normalizeUsageClients(clients []string, skipUnknown bool) ([]string, error) {
	seen := make(map[string]struct{}, len(clients))
	out := make([]string, 0, len(clients))
	for _, raw := range clients {
		c := strings.ToLower(strings.TrimSpace(raw))
		if c == "" {
			continue
		}
		if _, ok := platformByID[c]; !ok {
			if skipUnknown {
				continue
			}
			return nil, fmt.Errorf("%w: 不支持的客户端 %s", ErrInvalid, raw)
		}
		if _, ok := seen[c]; ok {
			continue
		}
		seen[c] = struct{}{}
		out = append(out, c)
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

	r.userBaseDirs = userSkillBaseDirs(s.homeDir)

	if s.library == nil {
		return r, nil
	}

	byID := make(map[string]skillMeta)
	pageToken := ""
	for {
		skills, nextToken, err := s.library.Skills(ctx, repo.SkillFilter{}, 500, pageToken)
		if err != nil {
			return nil, err
		}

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

		if nextToken == "" {
			break
		}
		pageToken = nextToken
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

func (r *skillResolver) resolveByDir(skillDir string) (skillMeta, bool) {
	if r == nil || skillDir == "" {
		return skillMeta{}, false
	}

	cleanDir := filepath.Clean(skillDir)
	if meta, ok := r.byLinkDir[cleanDir]; ok {
		return meta, true
	}
	if meta, ok := r.byLocalPath[cleanDir]; ok {
		return meta, true
	}

	if resolved, err := filepath.EvalSymlinks(cleanDir); err == nil {
		cleanResolved := filepath.Clean(resolved)
		if meta, ok := r.byLinkDir[cleanResolved]; ok {
			return meta, true
		}
		if meta, ok := r.byLocalPath[cleanResolved]; ok {
			return meta, true
		}
	}
	return skillMeta{}, false
}

func (r *skillResolver) resolve(skillName, skillDir string) (string, string) {
	if meta, ok := r.resolveByDir(skillDir); ok {
		return meta.ID, meta.Name
	}

	if meta, ok := r.byLowerName[strings.ToLower(strings.TrimSpace(skillName))]; ok {
		return meta.ID, meta.Name
	}
	return "", skillName
}

// resolveUsageEventsByDir applies exact directory-based bindings (workspace links and local paths)
// at query time without falling back to name matching, so newly linked skills are reflected
// consistently across rankings and charts without misattributing unrelated same-name directories.
func resolveUsageEventsByDir(events []repo.UsageEventRecord, resolver *skillResolver) {
	if resolver == nil || (len(resolver.byLinkDir) == 0 && len(resolver.byLocalPath) == 0) {
		return
	}

	type cachedResolution struct {
		meta skillMeta
		ok   bool
	}
	cache := make(map[string]cachedResolution)

	for i := range events {
		fp := strings.TrimSpace(events[i].SkillFilePath)
		if fp == "" {
			continue
		}

		dir := filepath.Clean(filepath.Dir(fp))
		cached, hit := cache[dir]
		if !hit {
			meta, ok := resolver.resolveByDir(dir)
			cached = cachedResolution{
				meta: meta,
				ok:   ok,
			}
			cache[dir] = cached
		}
		if !cached.ok {
			continue
		}

		events[i].SkillID = cached.meta.ID
		if cached.meta.Name != "" {
			events[i].SkillName = cached.meta.Name
		}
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

func buildUsageHourlySeries(groupBy string, events []repo.UsageEventRecord) ([]UsageBreakdown, []UsageDailyBucket) {
	groupTotals := make(map[string]int64)
	groupLabels := make(map[string]string)
	var hourGroupCounts [24]map[string]int64

	for _, ev := range events {
		key, label := eventGroupKeyLabel(groupBy, ev)
		groupTotals[key]++
		groupLabels[key] = label

		hour := time.Unix(ev.OccurredAt, 0).In(time.Local).Hour()
		if hourGroupCounts[hour] == nil {
			hourGroupCounts[hour] = make(map[string]int64)
		}
		hourGroupCounts[hour][key]++
	}

	totalCalls := int64(len(events))
	legend := sortBreakdowns(groupTotals, groupLabels, totalCalls, 5)
	topKeys := make([]string, 0, len(legend))
	for _, item := range legend {
		if item.Key != "__other__" {
			topKeys = append(topKeys, item.Key)
		}
	}

	hourly := make([]UsageDailyBucket, 0, 24)
	for hour := 0; hour < 24; hour++ {
		counts := hourGroupCounts[hour]
		var hourTotal int64
		var segments []UsageDaySegment
		var otherCalls int64

		for _, k := range topKeys {
			c := counts[k]
			hourTotal += c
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
				hourTotal += c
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

		hourLabel := fmt.Sprintf("%02d", hour)
		hourly = append(hourly, UsageDailyBucket{
			DayKey:     hourLabel,
			Label:      hourLabel,
			TotalCalls: hourTotal,
			Segments:   segments,
		})
	}

	return legend, hourly
}

func buildUsageRanking(events []repo.UsageEventRecord, totalCalls int64) []UsageSkillRank {
	type agg struct {
		skillID         string
		skillName       string
		skillFilePath   string
		skillFilePathAt int64
		calls           int64
		lastUsedAt      int64
		clientCounts    map[string]int64
		clientLabels    map[string]string
		projCounts      map[string]int64
		projLabels      map[string]string
		modelCounts     map[string]int64
		modelLabels     map[string]string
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
				modelCounts:  make(map[string]int64),
				modelLabels:  make(map[string]string),
			}
			bySkill[key] = item
		}

		item.calls++
		if item.skillID == "" {
			if fp := strings.TrimSpace(ev.SkillFilePath); fp != "" && filepath.IsAbs(fp) && (ev.OccurredAt >= item.skillFilePathAt || item.skillFilePath == "") {
				if _, err := os.Stat(fp); err == nil {
					item.skillFilePath = fp
					item.skillFilePathAt = ev.OccurredAt
				}
			}
		}
		if ev.OccurredAt > item.lastUsedAt {
			item.lastUsedAt = ev.OccurredAt
		}

		cKey, cLabel := eventGroupKeyLabel("client", ev)
		item.clientCounts[cKey]++
		item.clientLabels[cKey] = cLabel

		pKey, pLabel := eventGroupKeyLabel("project", ev)
		item.projCounts[pKey]++
		item.projLabels[pKey] = pLabel

		mKey, mLabel := eventGroupKeyLabel("model", ev)
		item.modelCounts[mKey]++
		item.modelLabels[mKey] = mLabel
	}

	ranking := make([]UsageSkillRank, 0, len(bySkill))
	for _, item := range bySkill {
		ranking = append(ranking, UsageSkillRank{
			SkillID:       item.skillID,
			SkillName:     item.skillName,
			SkillFilePath: item.skillFilePath,
			Calls:         item.calls,
			Percentage:    calcPercentage(item.calls, totalCalls),
			LastUsedAt:    item.lastUsedAt,
			ByClient:      sortBreakdowns(item.clientCounts, item.clientLabels, item.calls, 0),
			ByProject:     sortBreakdowns(item.projCounts, item.projLabels, item.calls, 0),
			ByModel:       sortBreakdowns(item.modelCounts, item.modelLabels, item.calls, 0),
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
		if ev.ProjectPath != "" {
			return "project:" + ev.ProjectPath, formatWorkspaceLabel("project", ev.ProjectPath)
		}
		if ev.WorkspacePath == "" {
			return "unknown", "未知工作区"
		}
		return ev.WorkspaceScope + ":" + ev.WorkspacePath, ev.WorkspaceLabel
	case "skill":
		if ev.SkillID != "" {
			return ev.SkillID, ev.SkillName
		}
		return "name:" + strings.ToLower(ev.SkillName), ev.SkillName
	case "model":
		if label := formatModelLabel(ev.Model, ev.Effort); label != "" {
			return label, label
		}
		return "__unknown__", "未知模型"
	default:
		if spec, ok := platformByID[ev.Client]; ok {
			return spec.ID, spec.Label
		}
		return ev.Client, ev.Client
	}
}

func formatModelLabel(model, effort string) string {
	m := strings.TrimSpace(model)
	if m == "" {
		return ""
	}
	e := strings.TrimSpace(effort)
	if e == "" {
		return m
	}
	if strings.HasSuffix(strings.ToLower(m), "-"+strings.ToLower(e)) {
		return m
	}
	return m + "-" + e
}

func formatWorkspaceLabel(scope, wsPath string) string {
	if wsPath == "" {
		return "未知工作区"
	}
	base := filepath.Base(wsPath)
	parent := filepath.Base(filepath.Dir(wsPath))
	if scope == "user" {
		if parent != "" && parent != "." && parent != string(filepath.Separator) {
			return "全局 · " + parent + "/" + base
		}
		return "全局 · " + base
	}
	if parent != "" && parent != "." && parent != string(filepath.Separator) {
		return parent + "/" + base
	}
	return base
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
