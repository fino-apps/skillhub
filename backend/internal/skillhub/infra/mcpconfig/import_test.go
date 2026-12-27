package mcpconfig

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestParseClientConfigs(t *testing.T) {
	tests := []struct{ client, data string }{
		{"codex", "model = 'test'\n[mcp_servers.example]\ncommand = 'npx'\nargs = ['-y', 'server']\n[mcp_servers.example.env]\nTOKEN = 'secret'\n"},
		{"claude", `{"other": 123, "mcpServers": {"example": {"command":"npx", "args":["-y","server"], "env":{"TOKEN":"secret"}}}}`},
		{"cursor", `{"mcpServers": {"example": {"command":"npx", "args":["-y","server"], "env":{"TOKEN":"secret"}}}}`},
	}
	for _, tc := range tests {
		t.Run(tc.client, func(t *testing.T) {
			candidates, err := Parse(tc.client, []byte(tc.data))
			if err != nil || len(candidates) != 1 {
				t.Fatalf("parse: %#v %v", candidates, err)
			}
			c := candidates[0]
			if c.Name != "example" || c.Input.Command != "npx" || !reflect.DeepEqual(c.Input.Args, []string{"-y", "server"}) || len(c.Input.Env) != 1 || *c.Input.Env[0].Value != "secret" || len(c.Unsupported) != 0 {
				t.Fatalf("unexpected candidate: %#v", c)
			}
		})
	}
}

func TestParseRejectsUnsupportedFieldsWithoutDroppingThem(t *testing.T) {
	data := `{"mcpServers":{"test":{"command":"npx","disabled":true},"remote":{"url":"https://example.test/mcp?token=secret"}}}`
	candidates, err := Parse("cursor", []byte(data))
	if err != nil || len(candidates) != 2 {
		t.Fatalf("parse: %#v %v", candidates, err)
	}
	if !reflect.DeepEqual(candidates[0].Unsupported, []string{"url"}) || !reflect.DeepEqual(candidates[1].Unsupported, []string{"disabled"}) {
		t.Fatalf("missing unsupported fields: %#v", candidates)
	}
}

func TestReadBoundedAndMissing(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "mcp.json")
	if _, err := Read(Source{Client: "cursor", Path: path}); !os.IsNotExist(err) {
		t.Fatalf("missing: %v", err)
	}
	if err := os.WriteFile(path, make([]byte, maxConfigBytes+1), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Read(Source{Client: "cursor", Path: path}); err != ErrInvalid {
		t.Fatalf("oversize: %v", err)
	}
}

func TestParseRejectsDuplicateJSONKeys(t *testing.T) {
	data := `{"mcpServers":{"example":{"command":"first","command":"second"}}}`
	if _, err := Parse("cursor", []byte(data)); err != ErrInvalid {
		t.Fatalf("expected ambiguous JSON to be rejected, got %v", err)
	}
}

func TestSourcesUseDefaultCodexDirectory(t *testing.T) {
	home := t.TempDir()
	if Sources(home)[0].Path != filepath.Join(home, ".codex", "config.toml") {
		t.Fatal("unexpected default path")
	}
}

func TestSourcesHonorEnvAndWorkBuddyModernDir(t *testing.T) {
	home := t.TempDir()
	codexDir := filepath.Join(t.TempDir(), "codex")
	claudeDir := filepath.Join(t.TempDir(), "claude")
	xdgConfig := filepath.Join(t.TempDir(), "xdg")
	t.Setenv("CODEX_HOME", codexDir)
	t.Setenv("CLAUDE_CONFIG_DIR", claudeDir)
	t.Setenv("XDG_CONFIG_HOME", xdgConfig)

	modernWorkBuddy := filepath.Join(home, ".workbuddy-ai")
	if err := os.MkdirAll(modernWorkBuddy, 0o700); err != nil {
		t.Fatal(err)
	}

	got := make(map[string]string)
	for _, src := range Sources(home) {
		got[src.Client] = src.Path
	}

	if got["codex"] != filepath.Join(codexDir, "config.toml") {
		t.Fatalf("codex path = %q", got["codex"])
	}
	if got["claude"] != filepath.Join(claudeDir, ".claude.json") {
		t.Fatalf("claude path = %q", got["claude"])
	}
	if got["opencode"] != filepath.Join(xdgConfig, "opencode", "opencode.json") {
		t.Fatalf("opencode path = %q", got["opencode"])
	}
	if got["workbuddy"] != filepath.Join(modernWorkBuddy, "mcp.json") {
		t.Fatalf("workbuddy path = %q", got["workbuddy"])
	}
}
