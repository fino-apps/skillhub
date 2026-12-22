package service

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	_ "github.com/mattn/go-sqlite3"
)

type geminiToolCall struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Status    string `json:"status"`
	Timestamp string `json:"timestamp"`
	Args      struct {
		Name string `json:"name"`
	} `json:"args"`
}

type geminiMessage struct {
	Type      string           `json:"type"`
	Timestamp string           `json:"timestamp"`
	ToolCalls []geminiToolCall `json:"toolCalls"`
}

func (s *UsageService) scanUsageSnapshot(ctx context.Context, client string, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	switch client {
	case "gemini":
		return s.scanGeminiSessions(ctx, cutoff, resolver, events)
	case "antigravity":
		return s.scanAntigravitySessions(ctx, cutoff, resolver, events)
	case "cursor":
		return s.scanCursorSessions(ctx, cutoff, resolver, events)
	case "junie":
		return s.scanJunieSessions(ctx, cutoff, resolver, events)
	case "opencode":
		return s.scanOpenCodeSessions(ctx, cutoff, resolver, events)
	default:
		return 0, nil
	}
}

func (s *UsageService) scanGeminiSessions(ctx context.Context, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	root := filepath.Join(s.homeDir, ".gemini", "tmp")
	scanned := 0
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if errors.Is(walkErr, os.ErrNotExist) {
			return nil
		}
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if entry.IsDir() || filepath.Base(filepath.Dir(path)) != "chats" || !strings.HasPrefix(entry.Name(), "session-") || (!strings.HasSuffix(path, ".json") && !strings.HasSuffix(path, ".jsonl")) {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.ModTime().Before(cutoff) {
			return nil
		}

		data, err := os.ReadFile(path) // #nosec G122 G304 -- path is scanned under the local user's Gemini CLI tmp directory.
		if err != nil {
			return err
		}
		projectBytes, err := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(path)), ".project_root"))
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		project := strings.TrimSpace(string(projectBytes))
		var session struct {
			SessionID string          `json:"sessionId"`
			Messages  []geminiMessage `json:"messages"`
		}
		if strings.HasSuffix(path, ".json") {
			if err := json.Unmarshal(data, &session); err != nil {
				return err
			}
		} else {
			scanner := bufio.NewScanner(strings.NewReader(string(data)))
			scanner.Buffer(make([]byte, 4096), 32*1024*1024)
			for scanner.Scan() {
				var line struct {
					SessionID string `json:"sessionId"`
					geminiMessage
				}
				if json.Unmarshal(scanner.Bytes(), &line) != nil {
					continue
				}
				if line.SessionID != "" {
					session.SessionID = line.SessionID
				}
				session.Messages = append(session.Messages, line.geminiMessage)
			}
			if err := scanner.Err(); err != nil {
				return err
			}
		}
		if session.SessionID == "" {
			return nil
		}
		for messageIndex, message := range session.Messages {
			if message.Type != "gemini" {
				continue
			}
			for callIndex, call := range message.ToolCalls {
				if call.Name != "activate_skill" || call.Status != "success" {
					continue
				}
				stamp := parseLogTimestamp(call.Timestamp)
				if stamp == 0 {
					stamp = parseLogTimestamp(message.Timestamp)
				}
				eventKey := call.ID
				if eventKey == "" {
					eventKey = fmt.Sprintf("message:%d:%d", messageIndex, callIndex)
				}
				hit := rawUsageHit{
					EventKey:    eventKey,
					SkillName:   call.Args.Name,
					OccurredAt:  stamp,
					SessionID:   session.SessionID,
					ProjectPath: project,
				}
				if hit.OccurredAt >= cutoff.Unix() {
					if event, ok := buildUsageEvent("gemini", hit, resolver); ok {
						mergeUsageEvent(events, event)
					}
				}
			}
		}
		scanned++
		return nil
	})
	return scanned, err
}

func (s *UsageService) scanAntigravitySessions(ctx context.Context, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	scanned := 0
	for _, product := range []string{"antigravity", "antigravity-ide", "antigravity-cli"} {
		root := filepath.Join(s.homeDir, ".gemini", product, "brain")
		dirs, err := os.ReadDir(root)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return scanned, err
		}
		for _, dir := range dirs {
			if err := ctx.Err(); err != nil {
				return scanned, err
			}
			if !dir.IsDir() || strings.HasPrefix(dir.Name(), ".") {
				continue
			}
			base := filepath.Join(root, dir.Name())
			for _, name := range []string{".system_generated/logs/transcript_full.jsonl", ".system_generated/logs/transcript.jsonl", "transcript.jsonl", "logs/transcript.jsonl"} {
				path := filepath.Join(base, filepath.FromSlash(name))
				info, err := os.Stat(path)
				if errors.Is(err, os.ErrNotExist) {
					continue
				}
				if err != nil {
					return scanned, err
				}
				if !info.ModTime().Before(cutoff) {
					if err := scanAntigravityTranscript(path, dir.Name(), cutoff, resolver, events); err != nil {
						return scanned, err
					}
					scanned++
				}
				break
			}
		}
	}
	return scanned, nil
}

func scanAntigravityTranscript(path, sessionID string, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) error {
	file, err := os.Open(path) // #nosec G304 -- path is discovered under the local user's Antigravity directory.
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()

	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), 32*1024*1024)
	project := ""
	model := ""
	for line := 1; scanner.Scan(); line++ {
		var step struct {
			Timestamp string `json:"created_at"`
			StepIndex *int   `json:"step_index"`
			Status    string `json:"status"`
			Model     string `json:"model"`
			ToolCalls []struct {
				Name string          `json:"name"`
				Args json.RawMessage `json:"args"`
			} `json:"tool_calls"`
		}
		if json.Unmarshal(scanner.Bytes(), &step) != nil {
			continue
		}
		if m := strings.TrimSpace(step.Model); m != "" {
			model = m
		}
		for callIndex, call := range step.ToolCalls {
			var args map[string]interface{}
			if json.Unmarshal(call.Args, &args) != nil {
				var encoded string
				if json.Unmarshal(call.Args, &encoded) != nil || json.Unmarshal([]byte(encoded), &args) != nil {
					continue
				}
			}
			if cwd := stringFromMap(args, "Cwd", "cwd"); cwd != "" {
				project = filepath.Clean(cwd)
			}
			if (call.Name != "view_file" && call.Name != "read_file") || (step.Status != "" && !strings.EqualFold(step.Status, "done")) {
				continue
			}
			skillPath := stringFromMap(args, "AbsolutePath", "Path", "path", "file_path")
			if !isSkillMarkdownPath(skillPath) {
				continue
			}
			if !filepath.IsAbs(skillPath) && project != "" {
				skillPath = filepath.Join(project, skillPath)
			}
			stepKey := fmt.Sprintf("line:%d", line)
			if step.StepIndex != nil {
				stepKey = fmt.Sprintf("step:%d", *step.StepIndex)
			}
			hit := rawUsageHit{
				EventKey:      fmt.Sprintf("%s:%d", stepKey, callIndex),
				SkillName:     skillNameFromPath(skillPath),
				SkillFilePath: skillPath,
				OccurredAt:    parseLogTimestamp(step.Timestamp),
				SessionID:     sessionID,
				ProjectPath:   project,
				Model:         model,
			}
			if hit.OccurredAt >= cutoff.Unix() {
				if event, ok := buildUsageEvent("antigravity", hit, resolver); ok {
					mergeUsageEvent(events, event)
				}
			}
		}
	}
	return scanner.Err()
}

var cursorTimestampPattern = regexp.MustCompile(`<timestamp>([^<\n]+?)\s+\(UTC([+-])(\d{1,2})(?::(\d{2}))?\)</timestamp>`)

func cursorPromptTime(text string) int64 {
	match := cursorTimestampPattern.FindStringSubmatch(text)
	if match == nil {
		return 0
	}
	hours, _ := strconv.Atoi(match[3])
	minutes, _ := strconv.Atoi(match[4])
	if hours > 14 || minutes > 59 {
		return 0
	}
	offset := (hours*60 + minutes) * 60
	if match[2] == "-" {
		offset = -offset
	}
	parsed, err := time.ParseInLocation("Monday, Jan 2, 2006, 3:04 PM", match[1], time.FixedZone("", offset))
	if err != nil {
		return 0
	}
	return parsed.Unix()
}

func (s *UsageService) scanCursorSessions(ctx context.Context, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	root := filepath.Join(s.homeDir, ".cursor", "projects")
	scanned := 0
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if errors.Is(walkErr, os.ErrNotExist) {
			return nil
		}
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".jsonl") || !strings.Contains(filepath.ToSlash(path), "/agent-transcripts/") {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if info.ModTime().Before(cutoff) {
			return nil
		}
		if err := scanCursorTranscript(path, cutoff, resolver, events); err != nil {
			return err
		}
		scanned++
		return nil
	})
	return scanned, err
}

func scanCursorTranscript(path string, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) error {
	file, err := os.Open(path) // #nosec G304 -- path is discovered under the local user's Cursor directory.
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()

	sessionID := strings.TrimSuffix(filepath.Base(path), ".jsonl")
	var promptTime int64
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), 32*1024*1024)
	for line := 1; scanner.Scan(); line++ {
		var entry struct {
			Role    string `json:"role"`
			Message struct {
				Content []struct {
					Type  string                 `json:"type"`
					ID    string                 `json:"id"`
					Text  string                 `json:"text"`
					Name  string                 `json:"name"`
					Input map[string]interface{} `json:"input"`
				} `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal(scanner.Bytes(), &entry) != nil {
			continue
		}
		if entry.Role == "user" {
			promptTime = 0
			for _, block := range entry.Message.Content {
				if block.Type == "text" {
					if stamp := cursorPromptTime(block.Text); stamp > 0 {
						promptTime = stamp
						break
					}
				}
			}
			continue
		}
		if entry.Role != "assistant" || promptTime < cutoff.Unix() {
			continue
		}
		for blockIndex, block := range entry.Message.Content {
			if block.Type != "tool_use" || block.Name != "Read" {
				continue
			}
			skillPath := stringFromMap(block.Input, "path", "file_path")
			if !filepath.IsAbs(skillPath) || !isSkillMarkdownPath(skillPath) {
				continue
			}
			eventKey := block.ID
			if eventKey == "" {
				eventKey = fmt.Sprintf("line:%d:%d", line, blockIndex)
			}
			hit := rawUsageHit{
				EventKey:      eventKey,
				SkillName:     skillNameFromPath(skillPath),
				SkillFilePath: skillPath,
				OccurredAt:    promptTime,
				SessionID:     sessionID,
			}
			if event, ok := buildUsageEvent("cursor", hit, resolver); ok {
				mergeUsageEvent(events, event)
			}
		}
	}
	return scanner.Err()
}

func (s *UsageService) scanJunieSessions(ctx context.Context, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	home := os.Getenv("JUNIE_HOME")
	if home == "" {
		home = filepath.Join(s.homeDir, ".junie")
	}
	root := filepath.Join(home, "sessions")
	dirs, err := os.ReadDir(root)
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	scanned := 0
	for _, dir := range dirs {
		if err := ctx.Err(); err != nil {
			return scanned, err
		}
		if !dir.IsDir() {
			continue
		}
		path := filepath.Join(root, dir.Name(), "events.jsonl")
		info, err := os.Stat(path) // #nosec G703 -- path is scoped to the local user's Junie sessions directory.
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return scanned, err
		}
		if info.ModTime().Before(cutoff) {
			continue
		}
		if err := scanJunieTranscript(path, dir.Name(), cutoff, resolver, events); err != nil {
			return scanned, err
		}
		scanned++
	}
	return scanned, nil
}

func scanJunieTranscript(path, sessionID string, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) error {
	file, err := os.Open(path) // #nosec G304 G703 -- path is discovered under the local user's Junie sessions directory.
	if err != nil {
		return err
	}
	defer func() { _ = file.Close() }()

	seen := make(map[string]bool)
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), 32*1024*1024)
	for scanner.Scan() {
		var entry struct {
			Kind      string `json:"kind"`
			Timestamp int64  `json:"timestampMs"`
			Event     struct {
				State      string `json:"state"`
				AgentEvent struct {
					Kind   string `json:"kind"`
					StepID string `json:"stepId"`
					Files  []struct {
						Path string `json:"relativePath"`
					} `json:"files"`
				} `json:"agentEvent"`
			} `json:"event"`
		}
		if json.Unmarshal(scanner.Bytes(), &entry) != nil || entry.Kind != "SessionA2uxEvent" || entry.Event.State != "COMPLETED" || entry.Event.AgentEvent.Kind != "ViewFilesBlockUpdatedEvent" || entry.Event.AgentEvent.StepID == "" || entry.Timestamp <= 0 {
			continue
		}
		stepID := entry.Event.AgentEvent.StepID
		if seen[stepID] || len(entry.Event.AgentEvent.Files) == 0 {
			continue
		}
		seen[stepID] = true
		for _, file := range entry.Event.AgentEvent.Files {
			if !filepath.IsAbs(file.Path) || !isSkillMarkdownPath(file.Path) {
				continue
			}
			hit := rawUsageHit{
				EventKey:      stepID,
				SkillName:     skillNameFromPath(file.Path),
				SkillFilePath: file.Path,
				OccurredAt:    entry.Timestamp / 1000,
				SessionID:     sessionID,
			}
			if hit.OccurredAt >= cutoff.Unix() {
				if event, ok := buildUsageEvent("junie", hit, resolver); ok {
					mergeUsageEvent(events, event)
				}
			}
		}
	}
	return scanner.Err()
}

func (s *UsageService) scanOpenCodeSessions(ctx context.Context, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	dataHome := os.Getenv("XDG_DATA_HOME")
	if dataHome == "" || !filepath.IsAbs(dataHome) {
		dataHome = filepath.Join(s.homeDir, ".local", "share")
	}
	path := filepath.Join(dataHome, "opencode", "opencode.db")
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) { // #nosec G703 -- path is scoped to XDG_DATA_HOME/opencode or the user's home directory.
		return 0, nil
	} else if err != nil {
		return 0, err
	}

	uri := (&url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&_query_only=1"}).String()
	db, err := sql.Open("sqlite3", uri)
	if err != nil {
		return 0, err
	}
	defer func() { _ = db.Close() }()
	var hasV2 bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_v2')`).Scan(&hasV2); err != nil {
		return 0, err
	}
	if !hasV2 {
		return 0, nil
	}
	rows, err := db.QueryContext(ctx, `SELECT m.session_id, s.directory, m.time_created, m.type, m.data,
		ROW_NUMBER() OVER (PARTITION BY m.session_id, m.time_created, m.type, m.data)
		FROM session_message m JOIN session_v2 s ON s.id = m.session_id
		WHERE m.type IN ('skill', 'assistant') AND m.time_updated >= ?`, cutoff.UnixMilli())
	if err != nil {
		return 0, err
	}
	for rows.Next() {
		var sessionID, project, kind, data string
		var created, occurrence int64
		if err := rows.Scan(&sessionID, &project, &created, &kind, &data, &occurrence); err != nil {
			_ = rows.Close()
			return 0, err
		}
		key := fmt.Sprintf("message:%s:%d:%s:%d", kind, created, digestUsageKey(data), occurrence)
		collectOpenCodeMessage(kind, data, key, sessionID, project, created, cutoff, resolver, events)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return 0, err
	}
	_ = rows.Close()

	var hasParts bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_part')`).Scan(&hasParts); err != nil {
		return 0, err
	}
	if !hasParts {
		return 1, nil
	}
	rows, err = db.QueryContext(ctx, `SELECT p.session_id, s.directory, p.time_created, p.data,
		ROW_NUMBER() OVER (PARTITION BY p.session_id, p.time_created, p.data)
		FROM session_part p JOIN session_v2 s ON s.id = p.session_id
		WHERE p.type = 'tool' AND p.time_updated >= ?`, cutoff.UnixMilli())
	if err != nil {
		return 0, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var sessionID, project, data string
		var created, occurrence int64
		if err := rows.Scan(&sessionID, &project, &created, &data, &occurrence); err != nil {
			return 0, err
		}
		key := fmt.Sprintf("part:%d:%s:%d", created, digestUsageKey(data), occurrence)
		collectOpenCodeTool(json.RawMessage(data), key, sessionID, project, "", created, cutoff, resolver, events)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	return 1, nil
}

func collectOpenCodeMessage(kind, data, fallbackKey, sessionID, project string, created int64, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) {
	var message struct {
		ID      string            `json:"id"`
		Name    string            `json:"name"`
		ModelID string            `json:"modelID"`
		Content []json.RawMessage `json:"content"`
		Time    struct {
			Created int64 `json:"created"`
		} `json:"time"`
	}
	if json.Unmarshal([]byte(data), &message) != nil {
		return
	}
	if message.Time.Created > 0 {
		created = message.Time.Created
	}
	model := strings.TrimSpace(message.ModelID)
	key := fallbackKey
	if message.ID != "" {
		key = "message:" + message.ID
	}
	if kind == "skill" {
		collectOpenCodeHit(message.Name, key, sessionID, project, model, created, cutoff, resolver, events)
		return
	}
	for index, content := range message.Content {
		collectOpenCodeTool(content, fmt.Sprintf("inline:%s:%d", key, index), sessionID, project, model, created, cutoff, resolver, events)
	}
}

func collectOpenCodeTool(data json.RawMessage, fallbackKey, sessionID, project, model string, created int64, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) {
	var tool struct {
		ID     string `json:"id"`
		CallID string `json:"callID"`
		Type   string `json:"type"`
		Name   string `json:"name"`
		State  struct {
			Status string `json:"status"`
			Input  struct {
				Name string `json:"name"`
			} `json:"input"`
		} `json:"state"`
		Time struct {
			Created int64 `json:"created"`
		} `json:"time"`
	}
	if json.Unmarshal(data, &tool) != nil || (tool.Type != "" && tool.Type != "tool") || tool.Name != "skill" || tool.State.Status != "completed" {
		return
	}
	if tool.Time.Created > 0 {
		created = tool.Time.Created
	}
	key := tool.CallID
	if key == "" {
		key = tool.ID
	}
	if key == "" {
		key = fallbackKey
	}
	collectOpenCodeHit(tool.State.Input.Name, key, sessionID, project, model, created, cutoff, resolver, events)
}

func collectOpenCodeHit(name, eventKey, sessionID, project, model string, created int64, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) {
	hit := rawUsageHit{
		EventKey:    eventKey,
		SkillName:   name,
		OccurredAt:  created / 1000,
		SessionID:   sessionID,
		ProjectPath: project,
		Model:       model,
	}
	if hit.OccurredAt >= cutoff.Unix() {
		if event, ok := buildUsageEvent("opencode", hit, resolver); ok {
			mergeUsageEvent(events, event)
		}
	}
}
