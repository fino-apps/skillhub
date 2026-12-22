package mcpconfig

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

// SkillhubConfigPreview describes the planned change for a client's skillhub entry.
type SkillhubConfigPreview struct {
	Client         string
	Path           string
	Status         string
	CurrentContent string
	NextContent    string
	BackupPath     string
}

// SkillhubConfigApplyResult describes the outcome of writing a client's skillhub entry.
type SkillhubConfigApplyResult struct {
	Client       string
	Path         string
	ConfigStatus string
	BackupPath   string
}

// PreviewSkillhub computes the merged configuration for the requested client without modifying disk.
func (s *Scanner) PreviewSkillhub(client, directory, url, token string) SkillhubConfigPreview {
	s.mu.Lock()
	backupDir := s.backupDir
	s.mu.Unlock()

	preview, _, _ := s.planSkillhubWrite(client, directory, url, token, backupDir)
	return preview
}

// ApplySkillhub writes the merged skillhub MCP entry for the requested client with backup.
func (s *Scanner) ApplySkillhub(client, directory, url, token string) (SkillhubConfigApplyResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	preview, nextData, existed := s.planSkillhubWrite(client, directory, url, token, s.backupDir)
	if preview.Status == "unchanged" {
		return SkillhubConfigApplyResult{
			Client:       preview.Client,
			Path:         preview.Path,
			ConfigStatus: s.CheckSkillhub(preview.Client, directory, url, token),
		}, nil
	}
	if preview.Status != "create" && preview.Status != "update" {
		return SkillhubConfigApplyResult{}, fmt.Errorf("cannot write %s config (status: %s)", preview.Client, preview.Status)
	}

	if err := os.MkdirAll(filepath.Dir(preview.Path), 0o700); err != nil {
		return SkillhubConfigApplyResult{}, err
	}

	mode := os.FileMode(0o600)
	if existed {
		if info, err := os.Stat(preview.Path); err == nil {
			mode = info.Mode().Perm()
		}
		if preview.BackupPath != "" {
			if err := os.MkdirAll(filepath.Dir(preview.BackupPath), 0o700); err != nil {
				return SkillhubConfigApplyResult{}, err
			}
			if err := os.WriteFile(preview.BackupPath, []byte(preview.CurrentContent), 0o600); err != nil {
				return SkillhubConfigApplyResult{}, err
			}
		}
	}

	if err := writeAtomic(preview.Path, nextData, mode); err != nil {
		return SkillhubConfigApplyResult{}, err
	}

	return SkillhubConfigApplyResult{
		Client:       preview.Client,
		Path:         preview.Path,
		ConfigStatus: s.CheckSkillhub(preview.Client, directory, url, token),
		BackupPath:   preview.BackupPath,
	}, nil
}

func (s *Scanner) planSkillhubWrite(client, directory, url, token, backupDir string) (SkillhubConfigPreview, []byte, bool) {
	if client == "" {
		client = "codex"
	}

	preview := SkillhubConfigPreview{
		Client: client,
		Status: "unavailable",
	}
	if strings.TrimSpace(url) == "" || strings.TrimSpace(token) == "" {
		return preview, nil, false
	}

	path, ok := clientConfigPath(s.home, client, directory)
	if !ok {
		return preview, nil, false
	}
	preview.Path = path

	data, err := readFile(Source{Client: client, Path: path})
	existed := true
	if errors.Is(err, os.ErrNotExist) {
		existed = false
		data = nil
	} else if err != nil {
		preview.Status = "unreadable"
		return preview, nil, false
	}

	if existed {
		preview.CurrentContent = string(data)
	}

	headerValue := "Bearer " + token
	input := service.McpInput{
		Name:      "skillhub",
		Transport: "http",
		URL:       url,
		Headers: []service.McpVariable{
			{
				Name:  "Authorization",
				Value: &headerValue,
			},
		},
	}

	var nextData []byte
	var renderErr error
	switch client {
	case "codex":
		nextData, renderErr = RenderTOML(data, "skillhub", &input)
	case "claude", "gemini", "antigravity", "cursor", "copilot", "opencode", "codebuddy", "qwen", "qoder", "trae", "cline", "roo":
		nextData, renderErr = RenderJSON(client, data, "skillhub", &input)
	default:
		return preview, nil, existed
	}

	if renderErr != nil {
		if existed {
			if _, parseErr := Parse(client, data); parseErr != nil {
				preview.Status = "invalid"
				return preview, nil, true
			}
		}
		preview.Status = "unsupported"
		return preview, nil, existed
	}

	preview.NextContent = string(nextData)
	if !existed {
		preview.Status = "create"
		return preview, nextData, false
	}

	if bytes.Equal(data, nextData) {
		preview.Status = "unchanged"
		return preview, nextData, true
	}

	preview.Status = "update"
	preview.BackupPath = skillhubBackupPath(path, client, backupDir)
	return preview, nextData, true
}

func skillhubBackupPath(path, client, backupDir string) string {
	stamp := time.Now().UTC().Format("20060102T150405Z")
	if backupDir != "" {
		return filepath.Join(backupDir, fmt.Sprintf("skillhub-%s-%s.bak", client, stamp))
	}
	return path + ".skillhub.bak"
}

func writeAtomic(path string, data []byte, mode os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".skillhub-mcp-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if err := tmp.Chmod(mode); err != nil {
		_ = tmp.Close()
		return err
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		return err
	}
	cleanup = false
	return nil
}
