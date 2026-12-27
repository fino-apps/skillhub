package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestAssistantPathsHonorEnvVars(t *testing.T) {
	home := t.TempDir()
	claudeDir := filepath.Join(t.TempDir(), "custom-claude")
	codexDir := filepath.Join(t.TempDir(), "custom-codex")
	xdgConfig := filepath.Join(t.TempDir(), "xdg-config")
	junieDir := filepath.Join(t.TempDir(), "custom-junie")

	t.Setenv("CLAUDE_CONFIG_DIR", claudeDir)
	t.Setenv("CODEX_HOME", codexDir)
	t.Setenv("XDG_CONFIG_HOME", xdgConfig)
	t.Setenv("JUNIE_HOME", junieDir)

	require.Equal(t, claudeDir, ClaudeConfigDir(home))
	require.Equal(t, filepath.Join(claudeDir, ".claude.json"), ClaudeConfigFile(home))
	require.Equal(t, codexDir, CodexHomeDir(home))
	require.Equal(t, filepath.Join(xdgConfig, "opencode"), OpenCodeConfigDir(home))
	require.Equal(t, junieDir, JunieHomeDir(home))

	// 相对路径或空白值应回退到 $HOME 默认路径。
	t.Setenv("CLAUDE_CONFIG_DIR", "relative/claude")
	t.Setenv("CODEX_HOME", "   ")
	t.Setenv("XDG_CONFIG_HOME", "relative/config")
	t.Setenv("JUNIE_HOME", "")

	require.Equal(t, filepath.Join(home, ".claude"), ClaudeConfigDir(home))
	require.Equal(t, filepath.Join(home, ".claude.json"), ClaudeConfigFile(home))
	require.Equal(t, filepath.Join(home, ".codex"), CodexHomeDir(home))
	require.Equal(t, filepath.Join(home, ".config", "opencode"), OpenCodeConfigDir(home))
	require.Equal(t, filepath.Join(home, ".junie"), JunieHomeDir(home))
}

func TestWorkBuddyRootDirDualTrack(t *testing.T) {
	home := t.TempDir()
	require.Equal(t, filepath.Join(home, ".workbuddy"), WorkBuddyRootDir(home))

	legacyDir := filepath.Join(home, ".workbuddy")
	require.NoError(t, os.MkdirAll(legacyDir, 0o700))
	require.Equal(t, legacyDir, WorkBuddyRootDir(home))

	modernDir := filepath.Join(home, ".workbuddy-ai")
	require.NoError(t, os.MkdirAll(modernDir, 0o700))
	require.Equal(t, modernDir, WorkBuddyRootDir(home))

	specs := defaultGlobalInstructionSpecs(home)
	var found bool
	for _, spec := range specs {
		if spec.Client == "workbuddy" {
			found = true
			require.Equal(t, filepath.Join(modernDir, "WORKBUDDY.md"), spec.Path)
			require.Equal(t, []string{modernDir, legacyDir}, spec.DetectPaths)
		}
	}
	require.True(t, found)
}

func TestScanAntigravityPluginSkills(t *testing.T) {
	home := t.TempDir()
	skillA := filepath.Join(home, ".gemini", "config", "plugins", "alpha-plugin", "skills", "skill-a")
	skillB := filepath.Join(home, ".gemini", "config", "plugins", "beta-plugin", "skills", "skill-b")
	hiddenSkill := filepath.Join(home, ".gemini", "config", "plugins", ".hidden", "skills", "ignored")

	for _, dir := range []struct {
		path string
		name string
	}{
		{path: skillA, name: "skill-a"},
		{path: skillB, name: "skill-b"},
		{path: hiddenSkill, name: "ignored"},
	} {
		require.NoError(t, os.MkdirAll(dir.path, 0o700))
		content := "---\nname: " + dir.name + "\ndescription: demo\n---\n"
		require.NoError(t, os.WriteFile(filepath.Join(dir.path, "SKILL.md"), []byte(content), 0o600))
	}

	items := ScanAntigravityPluginSkills(home)
	require.Len(t, items, 2)
	require.Equal(t, "skill-a", items[0].Name)
	require.Equal(t, "alpha-plugin", items[0].Source)
	require.True(t, items[0].ReadOnly)
	require.Equal(t, filepath.Clean(skillA), items[0].Path)
	require.Equal(t, "skill-b", items[1].Name)
	require.Equal(t, "beta-plugin", items[1].Source)
	require.True(t, items[1].ReadOnly)
	require.True(t, IsAntigravityPluginPath(home, skillA))
	require.False(t, IsAntigravityPluginPath(home, AntigravitySkillsDir(home)))

	// 即使 ~/.gemini/config/skills 目录不存在，也能通过 Antigravity 工作区只读发现插件技能。
	workspaces := scanUserWorkspaces(home, false)
	require.Equal(t, "user-antigravity", workspaces[4].ID)
	require.False(t, workspaces[4].Missing)
	require.Len(t, workspaces[4].Skills, 2)
}

func TestMarkCodexDisabledSkills(t *testing.T) {
	home := t.TempDir()
	codexHome := filepath.Join(t.TempDir(), "custom-codex")
	t.Setenv("CODEX_HOME", codexHome)

	skillsDir := filepath.Join(codexHome, "skills")
	disabledDir := filepath.Join(skillsDir, "disabled-skill")
	enabledDir := filepath.Join(skillsDir, "enabled-skill")
	require.NoError(t, os.MkdirAll(disabledDir, 0o700))
	require.NoError(t, os.MkdirAll(enabledDir, 0o700))

	// 1. 缺少 config.toml 时静默降级。
	items := []Candidate{
		{Path: "disabled-skill", Manifest: Manifest{Name: "disabled-skill"}},
		{Path: "enabled-skill", Manifest: Manifest{Name: "enabled-skill"}},
	}
	MarkCodexDisabledSkills(home, skillsDir, items)
	require.False(t, items[0].Disabled)
	require.False(t, items[1].Disabled)

	// 2. 非法 TOML 时静默降级。
	require.NoError(t, os.WriteFile(filepath.Join(codexHome, "config.toml"), []byte("[[skills.config]\nbroken = "), 0o600))
	MarkCodexDisabledSkills(home, skillsDir, items)
	require.False(t, items[0].Disabled)

	// 3. 正确解析 enabled = false（兼容目录路径与 SKILL.md 文件路径）。
	configTOML := `
[[skills.config]]
path = "` + filepath.ToSlash(filepath.Join(disabledDir, "SKILL.md")) + `"
enabled = false

[[skills.config]]
path = "` + filepath.ToSlash(enabledDir) + `"
enabled = true
`
	require.NoError(t, os.WriteFile(filepath.Join(codexHome, "config.toml"), []byte(configTOML), 0o600))
	MarkCodexDisabledSkills(home, skillsDir, items)
	require.True(t, items[0].Disabled)
	require.Equal(t, "已在 Codex 中禁用", items[0].DisabledReason)
	require.False(t, items[1].Disabled)

	// 4. 同路径重复配置时，后续 enabled = true 覆盖前面的 enabled = false。
	overrideTOML := `
[[skills.config]]
path = "` + filepath.ToSlash(disabledDir) + `"
enabled = false

[[skills.config]]
path = "` + filepath.ToSlash(disabledDir) + `"
enabled = true
`
	require.NoError(t, os.WriteFile(filepath.Join(codexHome, "config.toml"), []byte(overrideTOML), 0o600))
	overrideItems := []Candidate{{Path: "disabled-skill", Manifest: Manifest{Name: "disabled-skill"}}}
	MarkCodexDisabledSkills(home, skillsDir, overrideItems)
	require.False(t, overrideItems[0].Disabled)

	// 5. ~/ 前缀展开。
	homeCodex := filepath.Join(home, ".codex")
	homeSkill := filepath.Join(homeCodex, "skills", "tilde-skill")
	require.NoError(t, os.MkdirAll(homeSkill, 0o700))
	t.Setenv("CODEX_HOME", "")
	require.NoError(t, os.WriteFile(filepath.Join(homeCodex, "config.toml"), []byte(`
[[skills.config]]
path = "~/.codex/skills/tilde-skill"
enabled = false
`), 0o600))
	tildeItems := []Candidate{{Path: "tilde-skill", Manifest: Manifest{Name: "tilde-skill"}}}
	MarkCodexDisabledSkills(home, filepath.Join(homeCodex, "skills"), tildeItems)
	require.True(t, tildeItems[0].Disabled)
}

func TestManageWorkspaceSkillRejectsAntigravityPluginPath(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)

	skillsDir := AntigravitySkillsDir(home)
	pluginSkillDir := filepath.Join(home, ".gemini", "config", "plugins", "demo-plugin", "skills", "demo-skill")
	require.NoError(t, os.MkdirAll(skillsDir, 0o700))
	require.NoError(t, os.MkdirAll(pluginSkillDir, 0o700))

	lib := &Library{}
	_, err := lib.ManageWorkspaceSkill(context.Background(), "delete", pluginSkillDir, "", "", "", "", "demo-skill", "")
	require.Error(t, err)
	require.Contains(t, err.Error(), "插件目录为只读")

	_, err = lib.ManageWorkspaceSkill(context.Background(), "delete", skillsDir, "", "", "", "", "../plugins/demo-plugin/skills/demo-skill", "")
	require.Error(t, err)
	require.Contains(t, err.Error(), "插件目录为只读")

	_, err = lib.ApplyWorkspaceVersion(context.Background(), pluginSkillDir, "skill-id", "version-id", "")
	require.Error(t, err)
	require.Contains(t, err.Error(), "插件目录为只读")
}
