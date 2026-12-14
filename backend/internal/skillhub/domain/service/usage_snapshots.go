package service

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	_ "github.com/mattn/go-sqlite3"
)

type geminiToolCall struct {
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

		data, err := os.ReadFile(path)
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
		for _, message := range session.Messages {
			if message.Type != "gemini" {
				continue
			}
			for _, call := range message.ToolCalls {
				if call.Name != "activate_skill" || call.Status != "success" {
					continue
				}
				stamp := parseLogTimestamp(call.Timestamp)
				if stamp == 0 {
					stamp = parseLogTimestamp(message.Timestamp)
				}
				hit := rawUsageHit{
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
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()

	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 4096), 32*1024*1024)
	project := ""
	for scanner.Scan() {
		var step struct {
			Timestamp string `json:"created_at"`
			ToolCalls []struct {
				Name string          `json:"name"`
				Args json.RawMessage `json:"args"`
			} `json:"tool_calls"`
		}
		if json.Unmarshal(scanner.Bytes(), &step) != nil {
			continue
		}
		for _, call := range step.ToolCalls {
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
			if call.Name != "view_file" && call.Name != "read_file" {
				continue
			}
			skillPath := stringFromMap(args, "AbsolutePath", "Path", "path", "file_path")
			if !isSkillMarkdownPath(skillPath) {
				continue
			}
			if !filepath.IsAbs(skillPath) && project != "" {
				skillPath = filepath.Join(project, skillPath)
			}
			hit := rawUsageHit{
				SkillName:     skillNameFromPath(skillPath),
				SkillFilePath: skillPath,
				OccurredAt:    parseLogTimestamp(step.Timestamp),
				SessionID:     sessionID,
				ProjectPath:   project,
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

func (s *UsageService) scanOpenCodeSessions(ctx context.Context, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) (int, error) {
	dataHome := os.Getenv("XDG_DATA_HOME")
	if dataHome == "" || !filepath.IsAbs(dataHome) {
		dataHome = filepath.Join(s.homeDir, ".local", "share")
	}
	path := filepath.Join(dataHome, "opencode", "opencode.db")
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}

	uri := (&url.URL{Scheme: "file", Path: path, RawQuery: "mode=ro&_query_only=1"}).String()
	db, err := sql.Open("sqlite3", uri)
	if err != nil {
		return 0, err
	}
	defer db.Close()
	var hasV2 bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_v2')`).Scan(&hasV2); err != nil {
		return 0, err
	}
	if !hasV2 {
		return 0, nil
	}
	rows, err := db.QueryContext(ctx, `SELECT m.session_id, s.directory, m.time_created, m.type, m.data FROM session_message m JOIN session_v2 s ON s.id = m.session_id WHERE m.type IN ('skill', 'assistant') AND m.time_updated >= ?`, cutoff.UnixMilli())
	if err != nil {
		return 0, err
	}
	for rows.Next() {
		var sessionID, project, kind, data string
		var created int64
		if err := rows.Scan(&sessionID, &project, &created, &kind, &data); err != nil {
			rows.Close()
			return 0, err
		}
		collectOpenCodeMessage(kind, data, sessionID, project, created, cutoff, resolver, events)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	var hasParts bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_part')`).Scan(&hasParts); err != nil {
		return 0, err
	}
	if !hasParts {
		return 1, nil
	}
	rows, err = db.QueryContext(ctx, `SELECT p.session_id, s.directory, p.time_created, p.data FROM session_part p JOIN session_v2 s ON s.id = p.session_id WHERE p.type = 'tool' AND p.time_updated >= ?`, cutoff.UnixMilli())
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	for rows.Next() {
		var sessionID, project, data string
		var created int64
		if err := rows.Scan(&sessionID, &project, &created, &data); err != nil {
			return 0, err
		}
		collectOpenCodeTool(json.RawMessage(data), sessionID, project, created, cutoff, resolver, events)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	return 1, nil
}

func collectOpenCodeMessage(kind, data, sessionID, project string, created int64, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) {
	var message struct {
		Name    string            `json:"name"`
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
	if kind == "skill" {
		collectOpenCodeHit(message.Name, sessionID, project, created, cutoff, resolver, events)
		return
	}
	for _, content := range message.Content {
		collectOpenCodeTool(content, sessionID, project, created, cutoff, resolver, events)
	}
}

func collectOpenCodeTool(data json.RawMessage, sessionID, project string, created int64, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) {
	var tool struct {
		Type  string `json:"type"`
		Name  string `json:"name"`
		State struct {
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
	collectOpenCodeHit(tool.State.Input.Name, sessionID, project, created, cutoff, resolver, events)
}

func collectOpenCodeHit(name, sessionID, project string, created int64, cutoff time.Time, resolver *skillResolver, events map[string]repo.UsageEventRecord) {
	hit := rawUsageHit{
		SkillName:   name,
		OccurredAt:  created / 1000,
		SessionID:   sessionID,
		ProjectPath: project,
	}
	if hit.OccurredAt >= cutoff.Unix() {
		if event, ok := buildUsageEvent("opencode", hit, resolver); ok {
			mergeUsageEvent(events, event)
		}
	}
}
