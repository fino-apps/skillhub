package mcpconfig

import (
	"bytes"
	"encoding/json"
	"errors"
	"reflect"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/tidwall/sjson"
)

func isJSONClient(client string) bool {
	switch client {
	case "claude", "cursor", "gemini", "antigravity", "copilot", "opencode", "codebuddy", "qwen", "qoder", "trae", "cline", "roo":
		return true
	default:
		return false
	}
}

// RenderJSON changes one client entry in memory; callers must separately verify
// ownership and the source revision before writing its result to disk.
func RenderJSON(client string, data []byte, name string, input *service.McpInput) ([]byte, error) {
	if !isJSONClient(client) || strings.TrimSpace(name) == "" || len(name) > 128 || len(data) > maxConfigBytes {
		return nil, ErrInvalid
	}
	if client == "opencode" {
		return renderOpenCodeJSON(data, name, input)
	}
	if len(data) == 0 {
		data = []byte("{}")
	}
	if !uniqueJSONKeys(data) {
		return nil, ErrInvalid
	}
	var root map[string]any
	if json.Unmarshal(data, &root) != nil || root == nil {
		return nil, ErrInvalid
	}
	var entries map[string]any
	hadMcpServers := false
	if value, exists := root["mcpServers"]; exists {
		var ok bool
		entries, ok = value.(map[string]any)
		if !ok {
			return nil, ErrInvalid
		}
		hadMcpServers = true
	} else {
		if input == nil {
			return append([]byte(nil), data...), nil
		}
		entries = make(map[string]any)
		root["mcpServers"] = entries
	}
	path := "mcpServers." + strings.NewReplacer("\\", "\\\\", ".", "\\.", ":", "\\:", "*", "\\*", "?", "\\?", "#", "\\#").Replace(name)
	var output []byte
	var err error
	if input == nil {
		if _, ok := entries[name]; !ok {
			return append([]byte(nil), data...), nil
		}
		delete(entries, name)
		output, err = sjson.DeleteBytes(data, path)
	} else {
		entry, entryErr := jsonEntry(client, *input)
		if entryErr != nil {
			return nil, entryErr
		}
		rawEntry, marshalErr := json.Marshal(entry)
		if marshalErr != nil {
			return nil, ErrInvalid
		}
		var normalized map[string]any
		if json.Unmarshal(rawEntry, &normalized) != nil {
			return nil, ErrInvalid
		}
		entries[name] = normalized

		if len(root) == 1 && !hadMcpServers && len(bytes.TrimSpace(data)) <= 2 {
			output, err = json.MarshalIndent(map[string]any{
				"mcpServers": map[string]any{
					name: entry,
				},
			}, "", "  ")
			if err == nil {
				output = append(output, '\n')
			}
		} else if !hadMcpServers {
			if formatted, ok := appendTopLevelMcpServers(data, name, entry); ok {
				output = formatted
			} else {
				value, indentErr := json.MarshalIndent(entry, "    ", "  ")
				if indentErr != nil {
					return nil, ErrInvalid
				}
				output, err = sjson.SetRawBytes(data, path, value)
			}
		} else {
			value, indentErr := json.MarshalIndent(entry, "    ", "  ")
			if indentErr != nil {
				return nil, ErrInvalid
			}
			output, err = sjson.SetRawBytes(data, path, value)
		}
	}
	if err != nil || len(output) > maxConfigBytes || !uniqueJSONKeys(output) {
		return nil, ErrInvalid
	}
	var actual map[string]any
	if json.Unmarshal(output, &actual) != nil || !reflect.DeepEqual(root, actual) {
		return nil, errors.New("MCP configuration could not be edited without changing unrelated values")
	}
	return output, nil
}

func buildVariableMap(variables []service.McpVariable) (map[string]string, error) {
	if len(variables) > 100 {
		return nil, ErrInvalid
	}
	result := make(map[string]string, len(variables))
	for _, v := range variables {
		if v.Value == nil || v.Name == "" || len(v.Name) > 256 || len(*v.Value) > 8192 || strings.ContainsAny(v.Name, "\x00\r\n=") || strings.ContainsRune(*v.Value, 0) {
			return nil, ErrInvalid
		}
		if _, exists := result[v.Name]; exists {
			return nil, ErrInvalid
		}
		result[v.Name] = *v.Value
	}
	return result, nil
}

func jsonEntry(client string, input service.McpInput) (map[string]any, error) {
	if service.ValidateMcpInput(input) != nil {
		return nil, ErrInvalid
	}
	entry := make(map[string]any)
	if input.Transport == "stdio" {
		entry["command"] = input.Command
		if len(input.Args) > 0 {
			entry["args"] = input.Args
		}
		env, err := buildVariableMap(input.Env)
		if err != nil {
			return nil, err
		}
		if len(env) > 0 {
			entry["env"] = env
		}
	} else {
		switch client {
		case "gemini", "qwen":
			entry["httpUrl"] = input.URL
		default:
			entry["url"] = input.URL
		}
		switch client {
		case "claude", "copilot", "codebuddy", "qoder":
			entry["type"] = "http"
		case "cline":
			entry["type"] = "streamableHttp"
		case "roo":
			entry["type"] = "streamable-http"
		}
		headers, err := buildVariableMap(input.Headers)
		if err != nil {
			return nil, err
		}
		if len(headers) > 0 {
			entry["headers"] = headers
		}
	}
	return entry, nil
}

func renderOpenCodeJSON(data []byte, name string, input *service.McpInput) ([]byte, error) {
	if len(data) == 0 {
		data = []byte("{}")
	}
	if !uniqueJSONKeys(data) {
		return nil, ErrInvalid
	}
	var root map[string]any
	if json.Unmarshal(data, &root) != nil || root == nil {
		return nil, ErrInvalid
	}

	var mcpObj map[string]any
	if rawMcp, exists := root["mcp"]; exists {
		var ok bool
		mcpObj, ok = rawMcp.(map[string]any)
		if !ok {
			return nil, ErrInvalid
		}
	} else {
		if input == nil {
			return append([]byte(nil), data...), nil
		}
		mcpObj = make(map[string]any)
		root["mcp"] = mcpObj
	}

	var servers map[string]any
	if rawServers, exists := mcpObj["servers"]; exists {
		var ok bool
		servers, ok = rawServers.(map[string]any)
		if !ok {
			return nil, ErrInvalid
		}
	} else {
		if len(mcpObj) > 0 {
			// Refuse to mix OpenCode v2 mcp.servers with an existing v1 mcp map.
			return nil, ErrInvalid
		}
		if input == nil {
			return append([]byte(nil), data...), nil
		}
		servers = make(map[string]any)
		mcpObj["servers"] = servers
	}

	escapedName := strings.NewReplacer("\\", "\\\\", ".", "\\.", ":", "\\:", "*", "\\*", "?", "\\?", "#", "\\#").Replace(name)
	path := "mcp.servers." + escapedName

	var output []byte
	var err error
	if input == nil {
		if _, ok := servers[name]; !ok {
			return append([]byte(nil), data...), nil
		}
		delete(servers, name)
		output, err = sjson.DeleteBytes(data, path)
	} else {
		entry, entryErr := openCodeEntry(*input)
		if entryErr != nil {
			return nil, entryErr
		}
		rawEntry, marshalErr := json.Marshal(entry)
		if marshalErr != nil {
			return nil, ErrInvalid
		}
		var normalized map[string]any
		if json.Unmarshal(rawEntry, &normalized) != nil {
			return nil, ErrInvalid
		}
		servers[name] = normalized

		if len(root) == 1 && len(bytes.TrimSpace(data)) <= 2 {
			output, err = json.MarshalIndent(map[string]any{
				"mcp": map[string]any{
					"servers": map[string]any{
						name: entry,
					},
				},
			}, "", "  ")
			if err == nil {
				output = append(output, '\n')
			}
		} else {
			value, indentErr := json.MarshalIndent(entry, "      ", "  ")
			if indentErr != nil {
				return nil, ErrInvalid
			}
			output, err = sjson.SetRawBytes(data, path, value)
		}
	}
	if err != nil || len(output) > maxConfigBytes || !uniqueJSONKeys(output) {
		return nil, ErrInvalid
	}
	var actual map[string]any
	if json.Unmarshal(output, &actual) != nil || !reflect.DeepEqual(root, actual) {
		return nil, errors.New("MCP configuration could not be edited without changing unrelated values")
	}
	return output, nil
}

func openCodeEntry(input service.McpInput) (map[string]any, error) {
	if service.ValidateMcpInput(input) != nil {
		return nil, ErrInvalid
	}

	entry := make(map[string]any)
	if input.Transport == "stdio" {
		cmd := make([]string, 0, 1+len(input.Args))
		cmd = append(cmd, input.Command)
		cmd = append(cmd, input.Args...)
		entry["type"] = "local"
		entry["command"] = cmd
		env, err := buildVariableMap(input.Env)
		if err != nil {
			return nil, err
		}
		if len(env) > 0 {
			entry["environment"] = env
		}
	} else {
		entry["type"] = "remote"
		entry["url"] = input.URL
		entry["oauth"] = false
		headers, err := buildVariableMap(input.Headers)
		if err != nil {
			return nil, err
		}
		if len(headers) > 0 {
			entry["headers"] = headers
		}
	}
	return entry, nil
}

func appendTopLevelMcpServers(data []byte, name string, entry map[string]any) ([]byte, bool) {
	if !bytes.Contains(data, []byte("\n")) {
		return nil, false
	}
	trimmed := bytes.TrimRight(data, " \t\r\n")
	if len(trimmed) < 2 || trimmed[len(trimmed)-1] != '}' {
		return nil, false
	}
	body := bytes.TrimRight(trimmed[:len(trimmed)-1], " \t\r\n")
	if len(body) == 0 || body[len(body)-1] == '{' {
		return nil, false
	}
	serversBlock, err := json.MarshalIndent(map[string]any{name: entry}, "  ", "  ")
	if err != nil {
		return nil, false
	}
	var out bytes.Buffer
	out.Write(body)
	out.WriteString(",\n  \"mcpServers\": ")
	out.Write(serversBlock)
	out.WriteString("\n}")
	if bytes.HasSuffix(data, []byte("\n")) {
		out.WriteByte('\n')
	}
	return out.Bytes(), true
}
