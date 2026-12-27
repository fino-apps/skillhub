package service

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

func envAbsDir(name string) (string, bool) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" || !filepath.IsAbs(value) {
		return "", false
	}
	return filepath.Clean(value), true
}

// ClaudeConfigDir returns the Claude Code configuration root, honoring CLAUDE_CONFIG_DIR when it is an absolute path.
func ClaudeConfigDir(home string) string {
	if dir, ok := envAbsDir("CLAUDE_CONFIG_DIR"); ok {
		return dir
	}
	return filepath.Join(home, ".claude")
}

// ClaudeConfigFile returns the Claude Code main JSON config path, honoring CLAUDE_CONFIG_DIR when it is an absolute path.
func ClaudeConfigFile(home string) string {
	if dir, ok := envAbsDir("CLAUDE_CONFIG_DIR"); ok {
		return filepath.Join(dir, ".claude.json")
	}
	return filepath.Join(home, ".claude.json")
}

// CodexHomeDir returns the Codex configuration root, honoring CODEX_HOME when it is an absolute path.
func CodexHomeDir(home string) string {
	if dir, ok := envAbsDir("CODEX_HOME"); ok {
		return dir
	}
	return filepath.Join(home, ".codex")
}

// OpenCodeConfigDir returns the OpenCode configuration root, honoring XDG_CONFIG_HOME when it is an absolute path.
func OpenCodeConfigDir(home string) string {
	if dir, ok := envAbsDir("XDG_CONFIG_HOME"); ok {
		return filepath.Join(dir, "opencode")
	}
	return filepath.Join(home, ".config", "opencode")
}

// JunieHomeDir returns the Junie configuration root, honoring JUNIE_HOME when it is an absolute path.
func JunieHomeDir(home string) string {
	if dir, ok := envAbsDir("JUNIE_HOME"); ok {
		return dir
	}
	return filepath.Join(home, ".junie")
}

// WorkBuddyRootDir prefers ~/.workbuddy-ai when present and falls back to the legacy ~/.workbuddy directory.
func WorkBuddyRootDir(home string) string {
	modern := filepath.Join(home, ".workbuddy-ai")
	if info, err := os.Stat(modern); err == nil && info.IsDir() {
		return modern
	}
	return filepath.Join(home, ".workbuddy")
}

// WorkBuddyRootDirs returns both the modern and legacy WorkBuddy roots for detection and usage scanning.
func WorkBuddyRootDirs(home string) []string {
	return []string{
		filepath.Join(home, ".workbuddy-ai"),
		filepath.Join(home, ".workbuddy"),
	}
}

// AntigravityPluginsDir returns the Antigravity installed plugins root directory.
func AntigravityPluginsDir(home string) string {
	return filepath.Join(home, ".gemini", "config", "plugins")
}

func usageLogRoots(home string, spec usagePlatformSpec) []string {
	if home == "" || spec.LogRootRel == "" {
		return nil
	}

	switch spec.ID {
	case "claude":
		return []string{filepath.Join(ClaudeConfigDir(home), "projects")}
	case "codex":
		return []string{filepath.Join(CodexHomeDir(home), "sessions")}
	case "workbuddy":
		roots := WorkBuddyRootDirs(home)
		out := make([]string, 0, len(roots))
		for _, root := range roots {
			out = append(out, filepath.Join(root, "projects"))
		}
		return out
	default:
		return []string{filepath.Join(home, filepath.FromSlash(spec.LogRootRel))}
	}
}

func userSkillBaseDirs(home string) []string {
	if home == "" {
		return nil
	}

	var out []string
	add := func(dir string) {
		clean := filepath.Clean(dir)
		if !slices.Contains(out, clean) {
			out = append(out, clean)
		}
	}

	for _, rel := range userSkillRelDirs {
		add(filepath.Join(home, filepath.FromSlash(rel)))
	}

	add(filepath.Join(ClaudeConfigDir(home), "skills"))
	add(filepath.Join(CodexHomeDir(home), "skills"))
	add(filepath.Join(OpenCodeConfigDir(home), "skills"))
	add(filepath.Join(JunieHomeDir(home), "skills"))
	add(filepath.Join(home, ".workbuddy-ai", "skills"))
	add(AntigravityPluginsDir(home))
	return out
}
