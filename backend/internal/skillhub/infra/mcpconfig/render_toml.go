package mcpconfig

import (
	"bytes"
	"errors"
	"reflect"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/pelletier/go-toml/v2"
	"github.com/pelletier/go-toml/v2/unstable"
)

type tomlTable struct {
	start int
	keys  []string
	array bool
}

// RenderTOML produces an in-memory Codex configuration without changing other
// values or removing comments. Files with ambiguous target layout are rejected.
func RenderTOML(data []byte, name string, input *service.McpInput) ([]byte, error) {
	if strings.TrimSpace(name) == "" || len(name) > 128 || len(data) > maxConfigBytes {
		return nil, ErrInvalid
	}
	root := make(map[string]any)
	if err := toml.Unmarshal(data, &root); err != nil {
		return nil, ErrInvalid
	}
	var servers map[string]any
	if value, exists := root["mcp_servers"]; exists {
		var ok bool
		servers, ok = value.(map[string]any)
		if !ok {
			return nil, ErrInvalid
		}
	} else {
		if input == nil {
			return append([]byte(nil), data...), nil
		}
		servers = map[string]any{}
		root["mcp_servers"] = servers
	}
	_, existed := servers[name]
	if !existed && input == nil {
		return append([]byte(nil), data...), nil
	}
	if existed {
		candidates, err := Parse("codex", data)
		if err != nil {
			return nil, err
		}
		for _, candidate := range candidates {
			if candidate.Name == name && len(candidate.Unsupported) > 0 {
				return nil, ErrInvalid
			}
		}
	}
	var parser unstable.Parser
	parser.KeepComments = true
	parser.Reset(data)
	var tables []tomlTable
	var comments []int
	var collectComments func(*unstable.Node)
	collectComments = func(node *unstable.Node) {
		for node != nil {
			if node.Kind == unstable.Comment {
				comments = append(comments, int(node.Raw.Offset))
			}
			collectComments(node.Child())
			node = node.Next()
		}
	}

	for parser.NextExpression() {
		node := parser.Expression()
		collectComments(node)
		if node.Kind != unstable.Table && node.Kind != unstable.ArrayTable {
			continue
		}
		iterator := node.Key()
		var keys []string
		start := -1
		for iterator.Next() {
			key := iterator.Node()
			if start < 0 {
				offset := int(key.Raw.Offset)
				start = bytes.LastIndexByte(data[:offset], '\n') + 1
				if !strings.HasPrefix(strings.TrimLeft(string(data[start:offset]), " \t"), "[") {
					return nil, ErrInvalid
				}
			}
			keys = append(keys, string(key.Data))
		}
		if start < 0 {
			return nil, ErrInvalid
		}
		tables = append(tables, tomlTable{
			start: start,
			keys:  keys,
			array: node.Kind == unstable.ArrayTable,
		})
	}
	if parser.Error() != nil {
		return nil, ErrInvalid
	}
	var output bytes.Buffer
	cursor, removed := 0, false
	for i, table := range tables {
		if len(table.keys) < 2 || table.keys[0] != "mcp_servers" || table.keys[1] != name {
			continue
		}
		if table.array {
			return nil, ErrInvalid
		}
		end := len(data)
		if i+1 < len(tables) {
			end = tables[i+1].start
		}
		for _, comment := range comments {
			if comment >= table.start && comment < end {
				return nil, errors.New("target TOML table contains comments and cannot be edited safely")
			}
		}
		output.Write(data[cursor:table.start])
		cursor, removed = end, true
	}
	if existed && !removed {
		return nil, errors.New("target TOML entry uses an unsupported layout")
	}
	output.Write(data[cursor:])
	delete(servers, name)
	if input != nil {
		entry, err := jsonEntry("cursor", *input)
		if err != nil {
			return nil, err
		}
		if headers, ok := entry["headers"]; ok {
			delete(entry, "headers")
			entry["http_headers"] = headers
		}
		fragment, err := toml.Marshal(map[string]any{"mcp_servers": map[string]any{name: entry}})
		if err != nil {
			return nil, ErrInvalid
		}
		var normalized map[string]any
		if toml.Unmarshal(fragment, &normalized) != nil {
			return nil, ErrInvalid
		}
		servers[name] = normalized["mcp_servers"].(map[string]any)[name]
		fragment, ok := bytes.CutPrefix(fragment, []byte("[mcp_servers]\n"))
		if !ok {
			return nil, ErrInvalid
		}
		if output.Len() > 0 && !bytes.HasSuffix(output.Bytes(), []byte("\n")) {
			output.WriteByte('\n')
		}
		output.Write(fragment)
	}
	var actual map[string]any
	if output.Len() > maxConfigBytes || toml.Unmarshal(output.Bytes(), &actual) != nil {
		return nil, ErrInvalid
	}
	if len(servers) == 0 && actual["mcp_servers"] == nil {
		delete(root, "mcp_servers")
	}
	if !reflect.DeepEqual(root, actual) {
		return nil, errors.New("MCP configuration could not be edited without changing unrelated values")
	}
	return output.Bytes(), nil
}
