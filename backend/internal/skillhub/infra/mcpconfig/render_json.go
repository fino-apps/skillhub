package mcpconfig

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/tidwall/sjson"
)

// RenderJSON changes one client entry in memory; callers must separately verify
// ownership and the source revision before writing its result to disk.
func RenderJSON(client string, data []byte, name string, input *service.McpInput) ([]byte, error) {
	if client != "claude" && client != "cursor" || strings.TrimSpace(name) == "" || len(name) > 128 || len(data) > maxConfigBytes {
		return nil, ErrInvalid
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
	if value, exists := root["mcpServers"]; exists {
		var ok bool
		entries, ok = value.(map[string]any)
		if !ok {
			return nil, ErrInvalid
		}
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
		value, marshalErr := json.Marshal(entry)
		if marshalErr != nil {
			return nil, ErrInvalid
		}
		var normalized map[string]any
		if json.Unmarshal(value, &normalized) != nil {
			return nil, ErrInvalid
		}
		entries[name] = normalized
		output, err = sjson.SetRawBytes(data, path, value)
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

func jsonEntry(client string, input service.McpInput) (map[string]any, error) {
	if service.ValidateMcpInput(input) != nil {
		return nil, ErrInvalid
	}
	values := func(variables []service.McpVariable) (map[string]string, error) {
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
	entry := make(map[string]any)
	if input.Transport == "stdio" {
		entry["command"] = input.Command
		if len(input.Args) > 0 {
			entry["args"] = input.Args
		}
		env, err := values(input.Env)
		if err != nil {
			return nil, err
		}
		if len(env) > 0 {
			entry["env"] = env
		}
	} else {
		entry["url"] = input.URL
		if client == "claude" {
			entry["type"] = "http"
		}
		headers, err := values(input.Headers)
		if err != nil {
			return nil, err
		}
		if len(headers) > 0 {
			entry["headers"] = headers
		}
	}
	return entry, nil
}
