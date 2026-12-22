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
	content := `{"mcpServers":{"skillhub":{"type":"http","url":"http://127.0.0.1:31201/mcp"},"example":{"command":"npx","env":{"TOKEN":"private-value"}}}}`
	if err := os.WriteFile(file, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	scanner := NewScanner(home)
	results, err := scanner.Scan()
	if err != nil || len(results) != 13 || results[0].Status != "missing" || results[4].Client != "cursor" || results[4].Status != "ok" || len(results[4].Candidates) != 1 {
		t.Fatalf("scan: %#v %v", results, err)
	}
	preview := results[4].Candidates[0]
	serialized, err := json.Marshal(preview)
	if err != nil || preview.Token == "" || strings.Contains(string(serialized), "private-value") {
		t.Fatalf("unsafe preview: %s %v", serialized, err)
	}
	if got := scanner.CheckSkillhub("codex", "", "http://127.0.0.1:31201/mcp", "secret"); got != "missing" {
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
	token := results[4].Candidates[0].Token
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
	if got := scanner.CheckSkillhub("codex", codexHome, url, token); got != "missing" {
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
			if got := scanner.CheckSkillhub("codex", codexHome, url, token); got != tt.want {
				t.Fatalf("got %q, want %q", got, tt.want)
			}
		})
	}
}

func TestCheckSkillhubMultiClientConfig(t *testing.T) {
	home := t.TempDir()
	scanner := NewScanner(home)
	const mcpURL = "http://127.0.0.1:31201/mcp"
	const token = "private-token"

	cases := []struct {
		client string
		rel    string
		config string
	}{
		{
			client: "claude",
			rel:    ".claude.json",
			config: `{"mcpServers":{"skillhub":{"type":"http","url":"` + mcpURL + `","headers":{"Authorization":"Bearer ` + token + `"}}}}`,
		},
		{
			client: "gemini",
			rel:    filepath.Join(".gemini", "settings.json"),
			config: `{"mcpServers":{"skillhub":{"httpUrl":"` + mcpURL + `","headers":{"Authorization":"Bearer ` + token + `"}}}}`,
		},
		{
			client: "antigravity",
			rel:    filepath.Join(".gemini", "config", "mcp_config.json"),
			config: `{"mcpServers":{"skillhub":{"url":"` + mcpURL + `","headers":{"Authorization":"Bearer ` + token + `"}}}}`,
		},
		{
			client: "cursor",
			rel:    filepath.Join(".cursor", "mcp.json"),
			config: `{"mcpServers":{"skillhub":{"url":"` + mcpURL + `","headers":{"Authorization":"Bearer ` + token + `"}}}}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.client, func(t *testing.T) {
			if got := scanner.CheckSkillhub(tc.client, "", mcpURL, token); got != "missing" {
				t.Fatalf("before write: got %q, want missing", got)
			}

			fullPath := filepath.Join(home, tc.rel)
			if err := os.MkdirAll(filepath.Dir(fullPath), 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(fullPath, []byte(tc.config), 0600); err != nil {
				t.Fatal(err)
			}

			if got := scanner.CheckSkillhub(tc.client, "", mcpURL, token); got != "match" {
				t.Fatalf("after match write: got %q, want match", got)
			}
			if got := scanner.CheckSkillhub(tc.client, "", mcpURL, "wrong-token"); got != "mismatch" {
				t.Fatalf("wrong token: got %q, want mismatch", got)
			}
		})
	}

	if got := scanner.CheckSkillhub("unknown", "", mcpURL, token); got != "unavailable" {
		t.Fatalf("unknown client: got %q, want unavailable", got)
	}
}
