package mcpconfig

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestScanResolveChecksSourceAndHidesSecrets(t *testing.T) {
	home := t.TempDir()
	if err := os.Mkdir(filepath.Join(home, ".cursor"), 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(home, ".cursor", "mcp.json")
	content := `{"mcpServers":{"example":{"command":"npx","env":{"TOKEN":"private-value"}}}}`
	if err := os.WriteFile(file, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	scanner := NewScanner(home)
	results, err := scanner.Scan()
	if err != nil || len(results) != 3 || results[0].Status != "missing" || results[2].Status != "ok" || len(results[2].Candidates) != 1 {
		t.Fatalf("scan: %#v %v", results, err)
	}
	preview := results[2].Candidates[0]
	serialized, err := json.Marshal(preview)
	if err != nil || preview.Token == "" || strings.Contains(string(serialized), "private-value") {
		t.Fatalf("unsafe preview: %s %v", serialized, err)
	}
	if got := scanner.CheckSkillhub("", "http://127.0.0.1:31201/mcp", "secret"); got != "missing" {
		t.Fatalf("codex check: %s", got)
	}
	input, err := scanner.Resolve(preview.Token)
	if err != nil || len(input.Env) != 1 || *input.Env[0].Value != "private-value" {
		t.Fatalf("resolve: %#v %v", input, err)
	}
	if _, err := scanner.Resolve(preview.Token); err != ErrChanged {
		t.Fatalf("token reused: %v", err)
	}
	results, err = scanner.Scan()
	if err != nil {
		t.Fatal(err)
	}
	token := results[2].Candidates[0].Token
	if err := os.WriteFile(file, []byte(content+" "), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := scanner.Resolve(token); err != ErrChanged {
		t.Fatalf("changed source: %v", err)
	}
}

func TestCheckSkillhubCodexConfig(t *testing.T) {
	home := t.TempDir()
	codexHome := filepath.Join(home, "custom-codex")
	if err := os.Mkdir(codexHome, 0700); err != nil {
		t.Fatal(err)
	}
	scanner := NewScanner(home)
	const url = "http://127.0.0.1:31201/mcp"
	const token = "private-token"
	path := filepath.Join(codexHome, "config.toml")
	if got := scanner.CheckSkillhub(codexHome, url, token); got != "missing" {
		t.Fatalf("missing file: %s", got)
	}
	tests := []struct{ name, config, want string }{
		{"missing entry", `model = "test"`, "missing"},
		{"matching", "[mcp_servers.skillhub]\nurl = \"" + url + "\"\nhttp_headers = { Authorization = \"Bearer " + token + "\" }\n", "match"},
		{"different port", "[mcp_servers.skillhub]\nurl = \"http://127.0.0.1:1/mcp\"\nhttp_headers = { Authorization = \"Bearer " + token + "\" }\n", "mismatch"},
		{"different token", "[mcp_servers.skillhub]\nurl = \"" + url + "\"\nhttp_headers = { Authorization = \"Bearer other\" }\n", "mismatch"},
		{"disabled", "[mcp_servers.skillhub]\nurl = \"" + url + "\"\nenabled = false\n", "unsupported"},
		{"invalid", "[mcp_servers.skillhub\n", "invalid"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if err := os.WriteFile(path, []byte(tt.config), 0600); err != nil {
				t.Fatal(err)
			}
			if got := scanner.CheckSkillhub(codexHome, url, token); got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}
