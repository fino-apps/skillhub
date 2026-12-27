// Package mcpconfig reads native client configuration without starting services.
package mcpconfig

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/pelletier/go-toml/v2"
)

const maxConfigBytes = 4 << 20

var ErrInvalid = errors.New("invalid MCP client configuration")

type Candidate struct {
	Client      string
	Name        string
	Input       service.McpInput
	Unsupported []string
}

type Source struct {
	Client string
	Path   string
}

// Sources returns configuration locations, not claims that clients are installed.
func Sources(home string) []Source {
	return []Source{
		{Client: "codex", Path: filepath.Join(service.CodexHomeDir(home), "config.toml")},
		{Client: "claude", Path: service.ClaudeConfigFile(home)},
		{Client: "gemini", Path: filepath.Join(home, ".gemini", "settings.json")},
		{Client: "antigravity", Path: filepath.Join(home, ".gemini", "config", "mcp_config.json")},
		{Client: "cursor", Path: filepath.Join(home, ".cursor", "mcp.json")},
		{Client: "copilot", Path: filepath.Join(home, ".copilot", "mcp-config.json")},
		{Client: "opencode", Path: filepath.Join(service.OpenCodeConfigDir(home), "opencode.json")},
		{Client: "workbuddy", Path: filepath.Join(service.WorkBuddyRootDir(home), "mcp.json")},
		{Client: "qwen", Path: filepath.Join(home, ".qwen", "settings.json")},
		{Client: "qoder", Path: filepath.Join(home, ".qoder", "settings.json")},
		{Client: "trae", Path: filepath.Join(home, "Library", "Application Support", "Trae", "User", "mcp.json")},
		{Client: "cline", Path: filepath.Join(home, ".cline", "data", "settings", "cline_mcp_settings.json")},
		{Client: "roo", Path: filepath.Join(home, "Library", "Application Support", "Code", "User", "globalStorage", "rooveterinaryinc.roo-cline", "settings", "mcp_settings.json")},
	}
}

// Read reads a bounded configuration file; callers decide how to report missing files.
func Read(source Source) ([]Candidate, error) {
	data, err := readFile(source)
	if err != nil {
		return nil, err
	}
	return Parse(source.Client, data)
}

func readFile(source Source) ([]byte, error) {
	file, err := os.Open(source.Path)
	if err != nil {
		return nil, err
	}
	defer func() {
		_ = file.Close()
	}()

	data, err := io.ReadAll(io.LimitReader(file, maxConfigBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxConfigBytes {
		return nil, ErrInvalid
	}

	return data, nil
}

// Parse rejects unknown entry fields so import cannot silently discard configuration.
// Candidate.Input contains sensitive values and must never be returned directly to a client.
func Parse(client string, data []byte) ([]Candidate, error) {
	root := make(map[string]any)
	var key string
	switch client {
	case "codex":
		if err := toml.Unmarshal(data, &root); err != nil {
			return nil, ErrInvalid
		}
		key = "mcp_servers"
	case "claude", "cursor", "gemini", "antigravity", "copilot", "workbuddy", "qwen", "qoder", "trae", "cline", "roo":
		if !uniqueJSONKeys(data) {
			return nil, ErrInvalid
		}
		if err := json.Unmarshal(data, &root); err != nil {
			return nil, ErrInvalid
		}
		key = "mcpServers"
	case "opencode":
		if !uniqueJSONKeys(data) {
			return nil, ErrInvalid
		}
		if err := json.Unmarshal(data, &root); err != nil {
			return nil, ErrInvalid
		}
		key = "mcp"
	default:
		return nil, ErrInvalid
	}
	if root == nil {
		return nil, ErrInvalid
	}

	raw, ok := root[key]
	if !ok {
		return nil, nil
	}
	entries, ok := raw.(map[string]any)
	if !ok {
		return nil, ErrInvalid
	}
	if client == "opencode" {
		if servers, hasServers := entries["servers"]; hasServers {
			nested, ok := servers.(map[string]any)
			if !ok {
				return nil, ErrInvalid
			}
			entries = nested
		}
	}
	if len(entries) > 1000 {
		return nil, ErrInvalid
	}

	names := make([]string, 0, len(entries))
	for name := range entries {
		names = append(names, name)
	}
	sort.Strings(names)

	result := make([]Candidate, 0, len(names))
	for _, name := range names {
		candidate := Candidate{
			Client: client,
			Name:   name,
		}
		entry, ok := entries[name].(map[string]any)
		if !ok || strings.TrimSpace(name) == "" || len(name) > 128 {
			candidate.Unsupported = []string{"无效的服务配置"}
		} else {
			candidate.Input, candidate.Unsupported = parseEntry(client, name, entry)
		}
		result = append(result, candidate)
	}

	return result, nil
}

func uniqueJSONKeys(data []byte) bool {
	decoder := json.NewDecoder(bytes.NewReader(data))
	var readValue func(int) bool
	readValue = func(depth int) bool {
		if depth > 128 {
			return false
		}
		token, err := decoder.Token()
		if err != nil {
			return false
		}
		delimiter, ok := token.(json.Delim)
		if !ok {
			return true
		}
		switch delimiter {
		case '{':
			keys := make(map[string]bool)
			for decoder.More() {
				key, err := decoder.Token()
				name, ok := key.(string)
				if err != nil || !ok || keys[name] {
					return false
				}
				keys[name] = true
				if !readValue(depth + 1) {
					return false
				}
			}
			end, err := decoder.Token()
			return err == nil && end == json.Delim('}')
		case '[':
			for decoder.More() {
				if !readValue(depth + 1) {
					return false
				}
			}
			end, err := decoder.Token()
			return err == nil && end == json.Delim(']')
		default:
			return false
		}
	}
	if !readValue(0) {
		return false
	}
	_, err := decoder.Token()
	return errors.Is(err, io.EOF)
}

func parseEntry(client, name string, entry map[string]any) (service.McpInput, []string) {
	if client == "opencode" {
		return parseOpenCodeEntry(name, entry)
	}

	input := service.McpInput{Name: name}
	var unsupported []string

	allowed := map[string]bool{
		"command": true,
		"args":    true,
		"env":     true,
		"url":     true,
	}
	headerKey := "headers"
	if client == "codex" {
		headerKey = "http_headers"
	} else {
		allowed["type"] = true
	}
	if client == "gemini" || client == "qwen" {
		allowed["httpUrl"] = true
	}
	if client == "antigravity" {
		allowed["serverUrl"] = true
	}
	allowed[headerKey] = true
	for key := range entry {
		if !allowed[key] {
			unsupported = append(unsupported, key)
		}
	}

	getString := func(key string) string {
		value, exists := entry[key]
		if !exists {
			return ""
		}
		str, ok := value.(string)
		if !ok {
			unsupported = append(unsupported, key)
			return ""
		}
		return str
	}

	input.Command = getString("command")
	input.URL = getString("url")
	if input.URL == "" && (client == "gemini" || client == "qwen") {
		input.URL = getString("httpUrl")
	}
	if input.URL == "" && client == "antigravity" {
		input.URL = getString("serverUrl")
	}
	kind := getString("type")
	if input.Command != "" && input.URL == "" && (kind == "" || kind == "stdio") {
		input.Transport = "stdio"
	} else if input.URL != "" && input.Command == "" && (kind == "" || kind == "http" || kind == "streamable-http" || kind == "streamableHttp") {
		input.Transport = "http"
	} else {
		unsupported = append(unsupported, "transport")
	}

	if value, exists := entry["args"]; exists {
		args, ok := value.([]any)
		if !ok {
			unsupported = append(unsupported, "args")
		} else {
			for _, arg := range args {
				str, ok := arg.(string)
				if !ok {
					unsupported = append(unsupported, "args")
					break
				}
				input.Args = append(input.Args, str)
			}
		}
	}

	input.Env = parseVariableMap(entry, "env", &unsupported)
	input.Headers = parseVariableMap(entry, headerKey, &unsupported)

	if input.Transport == "http" && !validHTTPURL(input.URL) {
		unsupported = append(unsupported, "url")
	}
	if input.Transport == "stdio" && len(input.Headers) > 0 ||
		input.Transport == "http" && (len(input.Env) > 0 || len(input.Args) > 0) {
		unsupported = append(unsupported, "transport fields")
	}
	if len(unsupported) == 0 && service.ValidateMcpInput(input) != nil {
		unsupported = append(unsupported, "配置字段无效")
	}

	sort.Strings(unsupported)
	return input, compact(unsupported)
}

func parseOpenCodeEntry(name string, entry map[string]any) (service.McpInput, []string) {
	input := service.McpInput{Name: name}
	var unsupported []string

	allowed := map[string]bool{
		"type":        true,
		"url":         true,
		"headers":     true,
		"oauth":       true,
		"command":     true,
		"environment": true,
	}
	for key := range entry {
		if !allowed[key] {
			unsupported = append(unsupported, key)
		}
	}

	getString := func(key string) string {
		value, exists := entry[key]
		if !exists {
			return ""
		}
		str, ok := value.(string)
		if !ok {
			unsupported = append(unsupported, key)
			return ""
		}
		return str
	}

	kind := getString("type")
	input.URL = getString("url")
	if oauthVal, exists := entry["oauth"]; exists {
		if enabled, ok := oauthVal.(bool); !ok || enabled {
			unsupported = append(unsupported, "oauth")
		}
	}

	if rawCmd, exists := entry["command"]; exists {
		cmdSlice, ok := rawCmd.([]any)
		if !ok || len(cmdSlice) == 0 {
			unsupported = append(unsupported, "command")
		} else {
			parts := make([]string, 0, len(cmdSlice))
			for _, item := range cmdSlice {
				str, ok := item.(string)
				if !ok {
					unsupported = append(unsupported, "command")
					break
				}
				parts = append(parts, str)
			}
			if len(parts) > 0 {
				input.Command = parts[0]
				if len(parts) > 1 {
					input.Args = parts[1:]
				}
			}
		}
	}

	if input.Command != "" && input.URL == "" && (kind == "" || kind == "local") {
		input.Transport = "stdio"
	} else if input.URL != "" && input.Command == "" && (kind == "" || kind == "remote") {
		input.Transport = "http"
	} else {
		unsupported = append(unsupported, "transport")
	}

	input.Env = parseVariableMap(entry, "environment", &unsupported)
	input.Headers = parseVariableMap(entry, "headers", &unsupported)

	if input.Transport == "http" && !validHTTPURL(input.URL) {
		unsupported = append(unsupported, "url")
	}
	if input.Transport == "stdio" && len(input.Headers) > 0 ||
		input.Transport == "http" && (len(input.Env) > 0 || len(input.Args) > 0) {
		unsupported = append(unsupported, "transport fields")
	}
	if len(unsupported) == 0 && service.ValidateMcpInput(input) != nil {
		unsupported = append(unsupported, "配置字段无效")
	}

	sort.Strings(unsupported)
	return input, compact(unsupported)
}

func parseVariableMap(entry map[string]any, key string, unsupported *[]string) []service.McpVariable {
	value, exists := entry[key]
	if !exists {
		return nil
	}
	values, ok := value.(map[string]any)
	if !ok {
		*unsupported = append(*unsupported, key)
		return nil
	}

	keys := make([]string, 0, len(values))
	for k := range values {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	result := make([]service.McpVariable, 0, len(keys))
	for _, k := range keys {
		str, ok := values[k].(string)
		if !ok {
			*unsupported = append(*unsupported, key)
			return nil
		}
		v := str
		result = append(result, service.McpVariable{
			Name:  k,
			Value: &v,
		})
	}
	return result
}

func validHTTPURL(raw string) bool {
	parsed, err := url.Parse(raw)
	return err == nil &&
		(parsed.Scheme == "http" || parsed.Scheme == "https") &&
		parsed.Host != "" &&
		parsed.User == nil &&
		parsed.RawQuery == "" &&
		parsed.Fragment == ""
}

func compact(values []string) []string {
	if len(values) == 0 {
		return nil
	}
	result := values[:1]
	for _, value := range values[1:] {
		if value != result[len(result)-1] {
			result = append(result, value)
		}
	}
	return result
}
