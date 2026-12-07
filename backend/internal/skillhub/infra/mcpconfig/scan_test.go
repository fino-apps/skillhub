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
	scanner := NewScanner(home, "")
	results, err := scanner.Scan()
	if err != nil || len(results) != 3 || results[0].Status != "missing" || results[2].Status != "ok" || len(results[2].Candidates) != 1 {
		t.Fatalf("scan: %#v %v", results, err)
	}
	preview := results[2].Candidates[0]
	serialized, err := json.Marshal(preview)
	if err != nil || preview.Token == "" || strings.Contains(string(serialized), "private-value") {
		t.Fatalf("unsafe preview: %s %v", serialized, err)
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
