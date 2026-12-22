package service

import (
	"bufio"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

const (
	usageDedupeWindowSecond = 300
	sharedUserSkillsRelDir  = ".agents/skills"
)

type usageParseState struct {
	SessionID string
	Project   string
	Model     string
	Effort    string
	Source    string
}

func (s usageParseState) hit(skillName, filePath string, occurredAt int64) rawUsageHit {
	return rawUsageHit{
		SkillName:     skillName,
		SkillFilePath: filePath,
		OccurredAt:    occurredAt,
		SessionID:     s.SessionID,
		ProjectPath:   s.Project,
		Model:         s.Model,
		Effort:        s.Effort,
		Source:        s.Source,
	}
}

type usageLineParser func(line string, state *usageParseState) []rawUsageHit

type usagePlatformSpec struct {
	ID            string
	Label         string
	UserRelDir    string
	ProjectSubdir string
	LogRootRel    string
	LogFileName   string
	Parser        usageLineParser
	Snapshot      bool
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
		Snapshot:      true,
	},
	{
		ID:            "antigravity",
		Label:         "Antigravity",
		UserRelDir:    ".gemini/antigravity/skills",
		ProjectSubdir: ".gemini/antigravity/skills",
		Snapshot:      true,
	},
	{
		ID:            "cursor",
		Label:         "Cursor",
		UserRelDir:    ".cursor/skills",
		ProjectSubdir: ".cursor/skills",
		Snapshot:      true,
	},
	{
		ID:            "copilot",
		Label:         "GitHub Copilot",
		UserRelDir:    ".copilot/skills",
		ProjectSubdir: ".github/skills",
		LogRootRel:    ".copilot/session-state",
		LogFileName:   "events.jsonl",
		Parser:        parseCopilotUsageLine,
	},
	{
		ID:            "opencode",
		Label:         "OpenCode",
		UserRelDir:    ".config/opencode/skills",
		ProjectSubdir: ".opencode/skills",
		Snapshot:      true,
	},
	{
		ID:            "codebuddy",
		Label:         "CodeBuddy",
		UserRelDir:    ".codebuddy/skills",
		ProjectSubdir: ".codebuddy/skills",
		LogRootRel:    ".codebuddy/projects",
		Parser:        parseCodeBuddyUsageLine,
	},
	{
		ID:            "junie",
		Label:         "Junie",
		UserRelDir:    ".junie/skills",
		ProjectSubdir: ".junie/skills",
		Snapshot:      true,
	},
	{
		ID:            "pi",
		Label:         "Pi",
		UserRelDir:    ".pi/agent/skills",
		ProjectSubdir: ".pi/agent/skills",
		LogRootRel:    ".pi/agent/sessions",
		Parser:        parsePiUsageLine,
	},
}

var (
	skillPathRegexp     = regexp.MustCompile(`([^\s"'` + "`" + `()<>]+?[/\\]SKILL\.md)\b`)
	platformByID        = make(map[string]usagePlatformSpec, len(usagePlatforms))
	userSkillRelDirs    = []string{sharedUserSkillsRelDir}
	projectSkillMarkers = []string{"/" + sharedUserSkillsRelDir + "/"}
)

func init() {
	for _, p := range usagePlatforms {
		platformByID[p.ID] = p
		if p.UserRelDir != "" && !slices.Contains(userSkillRelDirs, p.UserRelDir) {
			userSkillRelDirs = append(userSkillRelDirs, p.UserRelDir)
		}
		if p.ProjectSubdir != "" {
			marker := "/" + p.ProjectSubdir + "/"
			if !slices.Contains(projectSkillMarkers, marker) {
				projectSkillMarkers = append(projectSkillMarkers, marker)
			}
		}
	}
}

func defaultEnabledUsageClients() []string {
	var out []string
	for _, p := range usagePlatforms {
		if p.Parser != nil || p.Snapshot {
			out = append(out, p.ID)
		}
	}
	return out
}

type rawUsageHit struct {
	SkillName     string
	SkillFilePath string
	OccurredAt    int64
	SessionID     string
	ProjectPath   string
	Model         string
	Effort        string
	Source        string
}

func scanLogFile(
	spec usagePlatformSpec,
	path string,
	offset int64,
	state usageParseState,
	resolver *skillResolver,
) ([]repo.UsageEventRecord, int64, usageParseState, error) {
	file, err := os.Open(path) // #nosec G304 -- path is discovered under the local user's configured agent log directory.
	if err != nil {
		return nil, offset, state, err
	}
	defer func() { _ = file.Close() }()

	if offset > 0 {
		if _, err := file.Seek(offset, io.SeekStart); err != nil {
			return nil, offset, state, err
		}
	}

	if state.SessionID == "" {
		state.SessionID = strings.TrimSuffix(filepath.Base(path), ".jsonl")
		if spec.LogFileName != "" {
			state.SessionID = filepath.Base(filepath.Dir(path))
		}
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
				hits := spec.Parser(trimmed, &state)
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
			return events, currentOffset, state, readErr
		}
	}

	return events, currentOffset, state, nil
}

func shouldInspectUsageLine(line string) bool {
	return strings.Contains(line, "SKILL.md") ||
		strings.Contains(line, `"skill.invoked"`) ||
		strings.Contains(line, `"session.start"`) ||
		strings.Contains(line, `"Skill"`) ||
		strings.Contains(line, `"session_meta"`) ||
		strings.Contains(line, `"turn_context"`) ||
		strings.Contains(line, `"token_usage_record"`) ||
		strings.Contains(line, `"model_change"`) ||
		strings.Contains(line, `"cwd"`)
}

func parseCopilotUsageLine(line string, state *usageParseState) []rawUsageHit {
	var entry struct {
		Type      string `json:"type"`
		Timestamp string `json:"timestamp"`
		Data      struct {
			SessionID string `json:"sessionId"`
			Name      string `json:"name"`
			Path      string `json:"path"`
			Model     string `json:"model"`
			Context   struct {
				Cwd string `json:"cwd"`
			} `json:"context"`
		} `json:"data"`
	}
	if json.Unmarshal([]byte(line), &entry) != nil {
		return nil
	}
	if m := strings.TrimSpace(entry.Data.Model); m != "" {
		state.Model = m
	}
	if entry.Type == "session.start" {
		if entry.Data.SessionID != "" {
			state.SessionID = entry.Data.SessionID
		}
		if entry.Data.Context.Cwd != "" {
			state.Project = filepath.Clean(entry.Data.Context.Cwd)
		}
		return nil
	}
	if entry.Type != "skill.invoked" || strings.TrimSpace(entry.Data.Name) == "" {
		return nil
	}

	path := strings.TrimSpace(entry.Data.Path)
	if path != "" && !isSkillMarkdownPath(path) {
		path = ""
	} else if path != "" && !filepath.IsAbs(path) && state.Project != "" {
		path = filepath.Join(state.Project, path)
	}
	return []rawUsageHit{state.hit(entry.Data.Name, path, parseLogTimestamp(entry.Timestamp))}
}

func parseCodeBuddyUsageLine(line string, state *usageParseState) []rawUsageHit {
	var entry struct {
		Type      string          `json:"type"`
		Name      string          `json:"name"`
		Cwd       string          `json:"cwd"`
		Model     string          `json:"model"`
		Timestamp int64           `json:"timestamp"`
		Arguments json.RawMessage `json:"arguments"`
	}
	if json.Unmarshal([]byte(line), &entry) != nil {
		return nil
	}
	if entry.Cwd != "" {
		state.Project = filepath.Clean(entry.Cwd)
	}
	if m := strings.TrimSpace(entry.Model); m != "" {
		state.Model = m
	}
	if entry.Type != "function_call" || entry.Timestamp <= 0 {
		return nil
	}

	var args map[string]interface{}
	if json.Unmarshal(entry.Arguments, &args) != nil {
		var encoded string
		if json.Unmarshal(entry.Arguments, &encoded) != nil || json.Unmarshal([]byte(encoded), &args) != nil {
			return nil
		}
	}
	var paths []string
	var name string
	switch entry.Name {
	case "Skill":
		name = stringFromMap(args, "skill", "name")
	case "Read":
		if path := stringFromMap(args, "file_path", "path"); isSkillMarkdownPath(path) {
			paths = append(paths, path)
		}
	}
	stamp := entry.Timestamp / 1000
	if name != "" {
		return []rawUsageHit{state.hit(name, "", stamp)}
	}
	var hits []rawUsageHit
	for _, path := range paths {
		if !filepath.IsAbs(path) && state.Project != "" {
			path = filepath.Join(state.Project, path)
		}
		hits = append(hits, state.hit(skillNameFromPath(path), path, stamp))
	}
	return hits
}

type claudeLogEntry struct {
	SessionID string `json:"sessionId"`
	Cwd       string `json:"cwd"`
	Timestamp string `json:"timestamp"`
	Message   struct {
		Model   string          `json:"model"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type claudeContentBlock struct {
	Type  string                 `json:"type"`
	Name  string                 `json:"name"`
	Input map[string]interface{} `json:"input"`
}

func parseClaudeUsageLine(line string, state *usageParseState) []rawUsageHit {
	var entry claudeLogEntry
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		return nil
	}

	if sid := strings.TrimSpace(entry.SessionID); sid != "" {
		state.SessionID = sid
	}
	if cwd := strings.TrimSpace(entry.Cwd); cwd != "" {
		state.Project = filepath.Clean(cwd)
	}
	if m := strings.TrimSpace(entry.Message.Model); m != "" {
		state.Model = m
	}

	if !strings.Contains(line, "SKILL.md") && !strings.Contains(line, `"Skill"`) {
		return nil
	}

	var blocks []claudeContentBlock
	if len(entry.Message.Content) == 0 || json.Unmarshal(entry.Message.Content, &blocks) != nil {
		return nil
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
				hits = append(hits, state.hit(name, "", occurredAt))
			}
		case "Read", "read_file":
			if fp := stringFromMap(block.Input, "file_path", "path"); isSkillMarkdownPath(fp) {
				hits = append(hits, state.hit(skillNameFromPath(fp), fp, occurredAt))
			}
		case "Bash":
			for _, p := range extractSkillPaths(stringFromMap(block.Input, "command")) {
				hits = append(hits, state.hit(skillNameFromPath(p), p, occurredAt))
			}
		}
	}

	return hits
}

type codexLogEntry struct {
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

type codexPayload struct {
	ID               string `json:"id"`
	SessionID        string `json:"session_id"`
	Cwd              string `json:"cwd"`
	Model            string `json:"model"`
	Effort           string `json:"effort"`
	Originator       string `json:"originator"`
	Source           string `json:"source"`
	Arguments        string `json:"arguments"`
	Input            string `json:"input"`
	BaseInstructions struct {
		Provenance struct {
			Model string `json:"model"`
		} `json:"provenance"`
	} `json:"base_instructions"`
}

func parseCodexUsageLine(line string, state *usageParseState) []rawUsageHit {
	var entry codexLogEntry
	if err := json.Unmarshal([]byte(line), &entry); err != nil {
		return nil
	}

	var payload codexPayload
	if len(entry.Payload) > 0 {
		_ = json.Unmarshal(entry.Payload, &payload)
	}

	if cwd := strings.TrimSpace(payload.Cwd); cwd != "" {
		state.Project = filepath.Clean(cwd)
	}
	if m := strings.TrimSpace(payload.Model); m != "" {
		state.Model = m
	} else if m := strings.TrimSpace(payload.BaseInstructions.Provenance.Model); m != "" && state.Model == "" {
		state.Model = m
	}
	if eff := strings.TrimSpace(payload.Effort); eff != "" {
		state.Effort = eff
	}

	switch entry.Type {
	case "session_meta":
		if sid := strings.TrimSpace(payload.SessionID); sid != "" {
			state.SessionID = sid
		} else if sid := strings.TrimSpace(payload.ID); sid != "" {
			state.SessionID = sid
		}
		if src := strings.TrimSpace(payload.Originator); src != "" {
			state.Source = src
		} else if src := strings.TrimSpace(payload.Source); src != "" {
			state.Source = src
		}
		return nil
	case "turn_context", "token_usage_record":
		return nil
	}

	if !strings.Contains(line, "SKILL.md") {
		return nil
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
		hits = append(hits, state.hit(skillNameFromPath(clean), clean, occurredAt))
	}

	return hits
}

func parsePiUsageLine(line string, state *usageParseState) []rawUsageHit {
	var entry struct {
		Type      string `json:"type"`
		ID        string `json:"id"`
		Cwd       string `json:"cwd"`
		Model     string `json:"model"`
		ModelID   string `json:"modelId"`
		Timestamp string `json:"timestamp"`
		Message   struct {
			Role    string          `json:"role"`
			Model   string          `json:"model"`
			Content json.RawMessage `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(line), &entry) != nil {
		return nil
	}
	if entry.Type == "session" {
		if entry.ID != "" {
			state.SessionID = entry.ID
		}
		if entry.Cwd != "" {
			state.Project = filepath.Clean(entry.Cwd)
		}
		return nil
	}
	if entry.Type == "model_change" {
		if m := strings.TrimSpace(entry.ModelID); m != "" {
			state.Model = m
		} else if m := strings.TrimSpace(entry.Model); m != "" {
			state.Model = m
		}
		return nil
	}
	if m := strings.TrimSpace(entry.Message.Model); m != "" {
		state.Model = m
	}
	if entry.Type != "message" || entry.Message.Role != "assistant" {
		return nil
	}

	var blocks []struct {
		Type      string                 `json:"type"`
		Name      string                 `json:"name"`
		Arguments map[string]interface{} `json:"arguments"`
	}
	if json.Unmarshal(entry.Message.Content, &blocks) != nil {
		return nil
	}

	var hits []rawUsageHit
	for _, block := range blocks {
		if block.Type != "toolCall" || block.Name != "read" {
			continue
		}
		path := stringFromMap(block.Arguments, "path")
		if !isSkillMarkdownPath(path) {
			continue
		}
		if !filepath.IsAbs(path) && state.Project != "" {
			path = filepath.Join(state.Project, path)
		}
		hits = append(hits, state.hit(skillNameFromPath(path), path, parseLogTimestamp(entry.Timestamp)))
	}
	return hits
}

func isValidUsageSkillName(name string) bool {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || trimmed == "." || trimmed == ".." {
		return false
	}
	return !strings.ContainsAny(trimmed, "${}*?")
}

func buildUsageEvent(client string, hit rawUsageHit, resolver *skillResolver) (repo.UsageEventRecord, bool) {
	if hit.OccurredAt <= 0 || !isValidUsageSkillName(hit.SkillName) {
		return repo.UsageEventRecord{}, false
	}

	if fp := strings.TrimSpace(hit.SkillFilePath); fp != "" && !filepath.IsAbs(fp) && strings.TrimSpace(hit.ProjectPath) != "" {
		hit.SkillFilePath = filepath.Clean(filepath.Join(hit.ProjectPath, fp))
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
		ProjectPath:    strings.TrimSpace(hit.ProjectPath),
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
		Model:          strings.TrimSpace(hit.Model),
		Effort:         strings.TrimSpace(hit.Effort),
		Source:         strings.TrimSpace(hit.Source),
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

	if repo.UsageScopePriority(ev.WorkspaceScope) > repo.UsageScopePriority(existing.WorkspaceScope) {
		if ev.Model == "" {
			ev.Model = existing.Model
		}
		if ev.Effort == "" {
			ev.Effort = existing.Effort
		}
		if ev.Source == "" {
			ev.Source = existing.Source
		}
		target[ev.ID] = ev
		return
	}

	if existing.Model == "" && ev.Model != "" {
		existing.Model = ev.Model
	}
	if existing.Effort == "" && ev.Effort != "" {
		existing.Effort = ev.Effort
	}
	if existing.Source == "" && ev.Source != "" {
		existing.Source = ev.Source
	}
	target[ev.ID] = existing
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
