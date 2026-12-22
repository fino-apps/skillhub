package mcpconfig

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

func TestRenderJSONPreservesUnrelatedConfiguration(t *testing.T) {
	for _, name := range []string{"sample", "company.tool", "a:b", "*odd?", `quote"slash\\`} {
		t.Run(name, func(t *testing.T) {
			data := []byte("{\n  \"other\": {\"theme\": \"dark\"},\n  \"mcpServers\": {\"unmanaged\": {\"command\": \"existing\", \"extra\": true}}\n}\n")
			secret := "secret"
			input := service.McpInput{Name: name, Transport: "stdio", Command: "npx", Args: []string{"-y", "example"}, Env: []service.McpVariable{{Name: "TOKEN", Value: &secret}}}
			updated, err := RenderJSON("cursor", data, name, &input)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(string(updated), `"other": {"theme": "dark"}`) || !strings.Contains(string(updated), `"unmanaged": {"command": "existing", "extra": true}`) {
				t.Fatalf("unrelated formatting changed: %s", updated)
			}
			var parsed map[string]any
			if err := json.Unmarshal(updated, &parsed); err != nil {
				t.Fatal(err)
			}
			servers := parsed["mcpServers"].(map[string]any)
			if _, ok := servers[name]; !ok {
				t.Fatalf("missing server %q", name)
			}
			removed, err := RenderJSON("cursor", updated, name, nil)
			if err != nil {
				t.Fatal(err)
			}
			var after map[string]any
			if err := json.Unmarshal(removed, &after); err != nil {
				t.Fatal(err)
			}
			var before map[string]any
			if err := json.Unmarshal(data, &before); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(before, after) {
				t.Fatalf("round trip changed unrelated config: %s", removed)
			}
		})
	}
}

func TestRenderJSONRejectsAmbiguousConfiguration(t *testing.T) {
	input := service.McpInput{Name: "test", Transport: "stdio", Command: "npx"}
	for _, data := range []string{`{"mcpServers":[],"other":1}`, `{"mcpServers":{"x":{},"x":{}}}`, `{"mcpServers":{},}`, `null`} {
		if _, err := RenderJSON("cursor", []byte(data), "test", &input); err == nil {
			t.Fatalf("accepted invalid configuration: %s", data)
		}
	}
}

func TestRenderJSONCreatesRemoteEntry(t *testing.T) {
	input := service.McpInput{Name: "remote", Transport: "http", URL: "https://example.test/mcp"}
	data, err := RenderJSON("claude", nil, "remote", &input)
	if err != nil {
		t.Fatal(err)
	}
	candidates, err := Parse("claude", data)
	if err != nil || len(candidates) != 1 || candidates[0].Input.URL != input.URL || len(candidates[0].Unsupported) != 0 {
		t.Fatalf("roundtrip: %#v %v", candidates, err)
	}
	if !strings.Contains(string(data), "\n  \"mcpServers\": {\n") {
		t.Fatalf("expected indented JSON, got: %s", data)
	}
}

func TestRenderJSONAppendsFormattedMcpServers(t *testing.T) {
	original := []byte("{\n  \"numStartups\": 1,\n  \"machineID\": \"abc\"\n}\n")
	token := "Bearer secret"
	input := service.McpInput{
		Name:      "skillhub",
		Transport: "http",
		URL:       "http://127.0.0.1:31201/mcp",
		Headers:   []service.McpVariable{{Name: "Authorization", Value: &token}},
	}
	updated, err := RenderJSON("claude", original, "skillhub", &input)
	if err != nil {
		t.Fatal(err)
	}
	expected := "{\n  \"numStartups\": 1,\n  \"machineID\": \"abc\",\n  \"mcpServers\": {\n    \"skillhub\": {\n      \"headers\": {\n        \"Authorization\": \"Bearer secret\"\n      },\n      \"type\": \"http\",\n      \"url\": \"http://127.0.0.1:31201/mcp\"\n    }\n  }\n}\n"
	if string(updated) != expected {
		t.Fatalf("unexpected formatted output:\n%s\nwant:\n%s", updated, expected)
	}
}

func TestRenderJSONOpenCodeRoundTripAndRejectsV1Mix(t *testing.T) {
	token := "Bearer secret"
	input := service.McpInput{
		Name:      "skillhub",
		Transport: "http",
		URL:       "http://127.0.0.1:31201/mcp",
		Headers: []service.McpVariable{
			{
				Name:  "Authorization",
				Value: &token,
			},
		},
	}

	// Refuse mixing v2 mcp.servers into an existing v1 mcp object.
	v1 := []byte(`{"mcp":{"other":{"type":"remote","url":"https://example.test/mcp"}}}`)
	if _, err := RenderJSON("opencode", v1, "skillhub", &input); err != ErrInvalid {
		t.Fatalf("expected ErrInvalid for OpenCode v1 config, got: %v", err)
	}

	// Round-trip create, update, and remove on v2 config.
	created, err := RenderJSON("opencode", nil, "skillhub", &input)
	if err != nil {
		t.Fatal(err)
	}
	candidates, err := Parse("opencode", created)
	if err != nil || len(candidates) != 1 || candidates[0].Input.URL != input.URL || len(candidates[0].Unsupported) != 0 {
		t.Fatalf("opencode roundtrip parse failed: %#v %v", candidates, err)
	}

	updatedToken := "Bearer rotated"
	updatedInput := input
	updatedInput.Headers = []service.McpVariable{
		{
			Name:  "Authorization",
			Value: &updatedToken,
		},
	}
	updated, err := RenderJSON("opencode", created, "skillhub", &updatedInput)
	if err != nil {
		t.Fatal(err)
	}
	candidates, err = Parse("opencode", updated)
	if err != nil || len(candidates) != 1 || len(candidates[0].Input.Headers) != 1 || *candidates[0].Input.Headers[0].Value != updatedToken {
		t.Fatalf("opencode update parse failed: %#v %v", candidates, err)
	}

	removed, err := RenderJSON("opencode", updated, "skillhub", nil)
	if err != nil {
		t.Fatal(err)
	}
	candidates, err = Parse("opencode", removed)
	if err != nil || len(candidates) != 0 {
		t.Fatalf("expected empty servers after remove, got: %#v %v", candidates, err)
	}
}
