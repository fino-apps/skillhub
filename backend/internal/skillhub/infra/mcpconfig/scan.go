package mcpconfig

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

var ErrChanged = errors.New("MCP configuration changed; scan again")

type Preview = service.McpImportPreview
type ScanResult = service.McpScanResult

type scannedCandidate struct {
	source  Source
	name    string
	digest  [32]byte
	expires time.Time
}

type Scanner struct {
	home      string
	backupDir string
	sources   []Source
	mu        sync.Mutex
	tokens    map[string]scannedCandidate
}

func NewScanner(home string) *Scanner {
	return &Scanner{
		home:    home,
		sources: Sources(home),
		tokens:  make(map[string]scannedCandidate),
	}
}

// SetBackupDir sets the directory used for backups when writing client configs.
func (s *Scanner) SetBackupDir(dir string) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.backupDir = dir
}

// CheckSkillhub compares the requested client's skillhub entry without exposing or modifying credentials.
func (s *Scanner) CheckSkillhub(client, directory, url, token string) string {
	if client == "" {
		client = "codex"
	}

	path, ok := clientConfigPath(s.home, client, directory)
	if !ok {
		return "unavailable"
	}

	data, err := readFile(Source{Client: client, Path: path})
	if errors.Is(err, os.ErrNotExist) && path != "" {
		return "missing"
	}
	if err != nil {
		return "unreadable"
	}

	candidates, err := Parse(client, data)
	if err != nil {
		return "invalid"
	}

	for _, candidate := range candidates {
		if candidate.Name != "skillhub" {
			continue
		}
		if len(candidate.Unsupported) != 0 {
			return "unsupported"
		}
		if candidate.Input.Transport != "http" || candidate.Input.URL != url {
			return "mismatch"
		}
		for _, header := range candidate.Input.Headers {
			if strings.EqualFold(header.Name, "Authorization") && header.Value != nil && *header.Value == "Bearer "+token {
				return "match"
			}
		}
		return "mismatch"
	}

	return "missing"
}

func clientConfigPath(home, client, directory string) (string, bool) {
	var fileName string
	var defaultPath string
	switch client {
	case "codex":
		fileName = "config.toml"
		defaultPath = filepath.Join(service.CodexHomeDir(home), fileName)
	case "claude":
		fileName = ".claude.json"
		defaultPath = service.ClaudeConfigFile(home)
	case "gemini":
		fileName = "settings.json"
		defaultPath = filepath.Join(home, ".gemini", fileName)
	case "antigravity":
		fileName = "mcp_config.json"
		defaultPath = filepath.Join(home, ".gemini", "config", fileName)
	case "cursor":
		fileName = "mcp.json"
		defaultPath = filepath.Join(home, ".cursor", fileName)
	case "copilot":
		fileName = "mcp-config.json"
		defaultPath = filepath.Join(home, ".copilot", fileName)
	case "opencode":
		fileName = "opencode.json"
		defaultPath = filepath.Join(service.OpenCodeConfigDir(home), fileName)
	case "workbuddy":
		fileName = "mcp.json"
		defaultPath = filepath.Join(service.WorkBuddyRootDir(home), fileName)
	case "qwen":
		fileName = "settings.json"
		defaultPath = filepath.Join(home, ".qwen", fileName)
	case "qoder":
		fileName = "settings.json"
		defaultPath = filepath.Join(home, ".qoder", fileName)
	case "trae":
		fileName = "mcp.json"
		defaultPath = filepath.Join(home, "Library", "Application Support", "Trae", "User", fileName)
	case "cline":
		fileName = "cline_mcp_settings.json"
		defaultPath = filepath.Join(home, ".cline", "data", "settings", fileName)
	case "roo":
		fileName = "mcp_settings.json"
		defaultPath = filepath.Join(home, "Library", "Application Support", "Code", "User", "globalStorage", "rooveterinaryinc.roo-cline", "settings", fileName)
	default:
		return "", false
	}

	if directory == "" {
		if home == "" {
			return "", false
		}
		return defaultPath, true
	}

	if !filepath.IsAbs(directory) {
		return "", false
	}

	return filepath.Join(directory, fileName), true
}

// Scan replaces previous tokens. Only supported candidates receive a token.
func (s *Scanner) Scan() ([]ScanResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.tokens = make(map[string]scannedCandidate)
	results := make([]ScanResult, 0, len(s.sources))
	for _, source := range s.sources {
		result := ScanResult{
			Client: source.Client,
			Path:   source.Path,
			Status: "ok",
		}

		data, err := readFile(source)
		if errors.Is(err, os.ErrNotExist) {
			result.Status = "missing"
			results = append(results, result)
			continue
		}
		if err != nil {
			result.Status = "unreadable"
			results = append(results, result)
			continue
		}

		candidates, err := Parse(source.Client, data)
		if err != nil {
			result.Status = "invalid"
			results = append(results, result)
			continue
		}

		digest := sha256.Sum256(data)
		for _, candidate := range candidates {
			if candidate.Name == "skillhub" {
				continue
			}

			input := candidate.Input
			preview := Preview{
				Client:      source.Client,
				Name:        candidate.Name,
				Transport:   input.Transport,
				Command:     input.Command,
				URL:         input.URL,
				ArgCount:    len(input.Args),
				Unsupported: candidate.Unsupported,
			}
			for _, variable := range input.Env {
				preview.EnvNames = append(preview.EnvNames, variable.Name)
			}
			for _, variable := range input.Headers {
				preview.HeaderNames = append(preview.HeaderNames, variable.Name)
			}
			if len(preview.Unsupported) == 0 {
				var id [32]byte
				if _, err := rand.Read(id[:]); err != nil {
					return nil, err
				}
				preview.Token = hex.EncodeToString(id[:])
				s.tokens[preview.Token] = scannedCandidate{
					source:  source,
					name:    candidate.Name,
					digest:  digest,
					expires: time.Now().Add(10 * time.Minute),
				}
			}
			result.Candidates = append(result.Candidates, preview)
		}

		results = append(results, result)
	}

	return results, nil
}

// Resolve rereads the source and rejects expired or stale previews. The token is one-use.
func (s *Scanner) Resolve(token string) (service.McpInput, error) {
	s.mu.Lock()
	entry, ok := s.tokens[token]
	delete(s.tokens, token)
	s.mu.Unlock()

	if !ok || time.Now().After(entry.expires) {
		return service.McpInput{}, ErrChanged
	}

	data, err := readFile(entry.source)
	if err != nil || sha256.Sum256(data) != entry.digest {
		return service.McpInput{}, ErrChanged
	}

	candidates, err := Parse(entry.source.Client, data)
	if err != nil {
		return service.McpInput{}, ErrChanged
	}

	for _, candidate := range candidates {
		if candidate.Name == entry.name && len(candidate.Unsupported) == 0 {
			return candidate.Input, nil
		}
	}
	return service.McpInput{}, ErrChanged
}
