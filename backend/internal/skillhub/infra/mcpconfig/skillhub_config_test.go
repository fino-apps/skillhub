package mcpconfig

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSkillhubConfigPreviewAndApply(t *testing.T) {
	home := t.TempDir()
	backupDir := filepath.Join(home, "backups")
	scanner := NewScanner(home)
	scanner.SetBackupDir(backupDir)

	mcpURL := "http://127.0.0.1:31201/mcp"
	token := "tok-secret-123"

	// 1. Codex: update existing config while preserving comments and other tables.
	codexDir := filepath.Join(home, ".codex")
	require.NoError(t, os.MkdirAll(codexDir, 0o700))
	codexPath := filepath.Join(codexDir, "config.toml")
	initialToml := "# keep this comment\nmodel = \"gpt-5\"\n\n[mcp_servers.other]\ncommand = \"npx\"\n"
	require.NoError(t, os.WriteFile(codexPath, []byte(initialToml), 0o600))

	preview := scanner.PreviewSkillhub("codex", "", mcpURL, token)
	require.Equal(t, "update", preview.Status)
	require.Equal(t, codexPath, preview.Path)
	require.Equal(t, initialToml, preview.CurrentContent)
	require.Contains(t, preview.NextContent, "# keep this comment")
	require.Contains(t, preview.NextContent, "[mcp_servers.other]")
	require.Contains(t, preview.NextContent, "[mcp_servers.skillhub]")

	applied, err := scanner.ApplySkillhub("codex", "", mcpURL, token)
	require.NoError(t, err)
	require.Equal(t, "match", applied.ConfigStatus)
	require.NotEmpty(t, applied.BackupPath)

	backupData, err := os.ReadFile(applied.BackupPath)
	require.NoError(t, err)
	require.Equal(t, initialToml, string(backupData))

	// Re-applying with same URL/token should be unchanged.
	unchanged := scanner.PreviewSkillhub("codex", "", mcpURL, token)
	require.Equal(t, "unchanged", unchanged.Status)

	// 2. JSON clients (claude, gemini, antigravity, cursor, copilot, opencode, workbuddy, qwen, qoder, trae, cline, roo).
	clients := []struct {
		name     string
		expected string
	}{
		{name: "claude", expected: `"type":"http"`},
		{name: "gemini", expected: `"httpUrl":"http://127.0.0.1:31201/mcp"`},
		{name: "antigravity", expected: `"url":"http://127.0.0.1:31201/mcp"`},
		{name: "cursor", expected: `"url":"http://127.0.0.1:31201/mcp"`},
		{name: "copilot", expected: `"type":"http"`},
		{name: "opencode", expected: `"type":"remote"`},
		{name: "workbuddy", expected: `"type":"http"`},
		{name: "qwen", expected: `"httpUrl":"http://127.0.0.1:31201/mcp"`},
		{name: "qoder", expected: `"type":"http"`},
		{name: "trae", expected: `"url":"http://127.0.0.1:31201/mcp"`},
		{name: "cline", expected: `"type":"streamableHttp"`},
		{name: "roo", expected: `"type":"streamable-http"`},
	}

	for _, tc := range clients {
		t.Run(tc.name, func(t *testing.T) {
			p := scanner.PreviewSkillhub(tc.name, "", mcpURL, token)
			require.Equal(t, "create", p.Status)
			require.True(t, strings.Contains(strings.ReplaceAll(p.NextContent, " ", ""), tc.expected), "nextContent=%s", p.NextContent)

			res, applyErr := scanner.ApplySkillhub(tc.name, "", mcpURL, token)
			require.NoError(t, applyErr)
			require.Equal(t, "match", res.ConfigStatus)
			require.Empty(t, res.BackupPath)
		})
	}
}
