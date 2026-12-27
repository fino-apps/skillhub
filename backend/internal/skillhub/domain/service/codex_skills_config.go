package service

import (
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/pelletier/go-toml/v2"
)

const (
	codexConfigMaxBytes = 4 << 20
	codexDisabledReason = "已在 Codex 中禁用"
)

type codexConfigFile struct {
	Skills struct {
		Config []codexSkillConfigEntry `toml:"config"`
	} `toml:"skills"`
}

type codexSkillConfigEntry struct {
	Path    string `toml:"path"`
	Enabled *bool  `toml:"enabled"`
}

// CodexDisabledSkillPaths parses $CODEX_HOME/config.toml (or ~/.codex/config.toml) read-only
// and returns normalized directory paths disabled via [[skills.config]] enabled = false.
// Missing, unreadable, oversized, or invalid config files degrade silently.
func CodexDisabledSkillPaths(home string) map[string]struct{} {
	if strings.TrimSpace(home) == "" {
		return nil
	}

	configPath := filepath.Join(CodexHomeDir(home), "config.toml")
	file, err := os.Open(configPath) // #nosec G304 -- reads the local user's Codex config.toml.
	if err != nil {
		return nil
	}
	defer func() {
		_ = file.Close()
	}()

	data, err := io.ReadAll(io.LimitReader(file, codexConfigMaxBytes+1))
	if err != nil || len(data) > codexConfigMaxBytes {
		return nil
	}

	var cfg codexConfigFile
	if err := toml.Unmarshal(data, &cfg); err != nil {
		return nil
	}

	states := make(map[string]bool)
	set := func(raw string, enabled bool) {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			return
		}
		if trimmed == "~" {
			trimmed = home
		} else if strings.HasPrefix(trimmed, "~/") || strings.HasPrefix(trimmed, "~\\") {
			trimmed = filepath.Join(home, trimmed[2:])
		}
		clean := filepath.Clean(trimmed)
		states[clean] = enabled
		if filepath.Base(clean) == "SKILL.md" {
			states[filepath.Dir(clean)] = enabled
		}
		if resolved, evalErr := filepath.EvalSymlinks(clean); evalErr == nil {
			cleanResolved := filepath.Clean(resolved)
			states[cleanResolved] = enabled
			if filepath.Base(cleanResolved) == "SKILL.md" {
				states[filepath.Dir(cleanResolved)] = enabled
			}
		}
	}

	for _, entry := range cfg.Skills.Config {
		if entry.Enabled != nil {
			set(entry.Path, *entry.Enabled)
		}
	}

	disabled := make(map[string]struct{})
	for path, enabled := range states {
		if !enabled {
			disabled[path] = struct{}{}
		}
	}
	if len(disabled) == 0 {
		return nil
	}
	return disabled
}

func sameNormalizedDir(a, b string) bool {
	if strings.TrimSpace(a) == "" || strings.TrimSpace(b) == "" {
		return false
	}

	cleanA := filepath.Clean(a)
	cleanB := filepath.Clean(b)
	if cleanA == cleanB {
		return true
	}

	if resolvedA, err := filepath.EvalSymlinks(cleanA); err == nil {
		cleanA = filepath.Clean(resolvedA)
	}
	if resolvedB, err := filepath.EvalSymlinks(cleanB); err == nil {
		cleanB = filepath.Clean(resolvedB)
	}
	return cleanA == cleanB
}

// IsCodexSkillsDir reports whether dir matches the active Codex user skills directory.
func IsCodexSkillsDir(home, dir string) bool {
	if strings.TrimSpace(home) == "" || strings.TrimSpace(dir) == "" {
		return false
	}
	return sameNormalizedDir(dir, filepath.Join(CodexHomeDir(home), "skills"))
}

// MarkCodexDisabledSkills annotates candidates disabled in Codex config.toml.
func MarkCodexDisabledSkills(home, workspaceDir string, items []Candidate) {
	if len(items) == 0 || !IsCodexSkillsDir(home, workspaceDir) {
		return
	}

	disabled := CodexDisabledSkillPaths(home)
	if len(disabled) == 0 {
		return
	}

	for i := range items {
		skillDir := items[i].Path
		if !filepath.IsAbs(skillDir) {
			skillDir = filepath.Join(workspaceDir, filepath.FromSlash(skillDir))
		}
		cleanDir := filepath.Clean(skillDir)
		if _, ok := disabled[cleanDir]; ok {
			items[i].Disabled = true
			items[i].DisabledReason = codexDisabledReason
			continue
		}
		if resolved, err := filepath.EvalSymlinks(cleanDir); err == nil {
			if _, ok := disabled[filepath.Clean(resolved)]; ok {
				items[i].Disabled = true
				items[i].DisabledReason = codexDisabledReason
			}
		}
	}
}
