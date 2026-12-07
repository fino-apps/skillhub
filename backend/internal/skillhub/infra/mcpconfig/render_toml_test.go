package mcpconfig

import (
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

func TestRenderTOMLPreservesOtherTables(t *testing.T) {
	original := []byte("# global note\nmodel = 'test'\n\n[mcp_servers.existing]\ncommand = 'other'\n\n[features]\nflag = true\n")
	secret := "private"
	input := service.McpInput{Name: "my.tool", Transport: "stdio", Command: "npx", Args: []string{"-y", "example"}, Env: []service.McpVariable{{Name: "TOKEN", Value: &secret}}}
	added, err := RenderTOML(original, input.Name, &input)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(added), string(original)) {
		t.Fatalf("unrelated text changed: %s", added)
	}
	parsed, err := Parse("codex", added)
	if err != nil || len(parsed) != 2 || parsed[1].Name != "my.tool" || len(parsed[1].Input.Env) != 1 {
		t.Fatalf("parse: %#v %v", parsed, err)
	}
	input.Command = "new-command"
	updated, err := RenderTOML(added, input.Name, &input)
	if err != nil || !strings.Contains(string(updated), "new-command") || !strings.Contains(string(updated), "# global note") {
		t.Fatalf("update: %s %v", updated, err)
	}
	removed, err := RenderTOML(updated, input.Name, nil)
	if err != nil || !strings.Contains(string(removed), "[features]") || strings.Contains(string(removed), "new-command") {
		t.Fatalf("delete: %s %v", removed, err)
	}
}

func TestRenderTOMLRejectsAmbiguousTarget(t *testing.T) {
	input := service.McpInput{Name: "test", Transport: "stdio", Command: "npx"}
	for _, value := range []string{
		"[mcp_servers.test]\ncommand = 'old' # user comment\n",
		"[mcp_servers]\ntest = { command = 'old' }\n",
		"[mcp_servers.test]\ncommand = 'old'\nenabled = false\n",
	} {
		if _, err := RenderTOML([]byte(value), "test", &input); err == nil {
			t.Fatalf("accepted unsafe target: %s", value)
		}
	}
}

func TestRenderTOMLHTTPHeaders(t *testing.T) {
	value := "Bearer sample"
	input := service.McpInput{Name: "remote", Transport: "http", URL: "https://example.test/mcp", Headers: []service.McpVariable{{Name: "Authorization", Value: &value}}}
	output, err := RenderTOML(nil, "remote", &input)
	if err != nil {
		t.Fatal(err)
	}
	result, err := Parse("codex", output)
	if err != nil || len(result) != 1 || len(result[0].Unsupported) != 0 || len(result[0].Input.Headers) != 1 {
		t.Fatalf("headers: %#v %v", result, err)
	}
}
