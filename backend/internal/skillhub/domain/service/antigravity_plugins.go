package service

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// AntigravitySkillsDir returns the Antigravity user skills directory.
func AntigravitySkillsDir(home string) string {
	return filepath.Join(home, ".gemini", "config", "skills")
}

// IsAntigravitySkillsDir reports whether dir matches the Antigravity user skills directory.
func IsAntigravitySkillsDir(home, dir string) bool {
	if strings.TrimSpace(home) == "" || strings.TrimSpace(dir) == "" {
		return false
	}
	return sameNormalizedDir(dir, AntigravitySkillsDir(home))
}

// IsAntigravityPluginPath reports whether path is inside the read-only Antigravity plugins directory.
func IsAntigravityPluginPath(home, path string) bool {
	if strings.TrimSpace(home) == "" || strings.TrimSpace(path) == "" {
		return false
	}

	pluginsDir := filepath.Clean(AntigravityPluginsDir(home))
	target := filepath.Clean(path)
	if hasPathPrefix(target, pluginsDir) {
		return true
	}

	resolvedPlugins, errA := filepath.EvalSymlinks(pluginsDir)
	resolvedTarget, errB := filepath.EvalSymlinks(target)
	if errA == nil && errB == nil {
		return hasPathPrefix(filepath.Clean(resolvedTarget), filepath.Clean(resolvedPlugins))
	}
	return false
}

// ScanAntigravityPluginSkills performs read-only discovery of skills installed under
// ~/.gemini/config/plugins/<plugin>/skills/<skill>/SKILL.md.
func ScanAntigravityPluginSkills(home string) []Candidate {
	if strings.TrimSpace(home) == "" {
		return nil
	}

	pluginsDir := AntigravityPluginsDir(home)
	plugins, err := os.ReadDir(pluginsDir)
	if err != nil {
		return nil
	}

	var items []Candidate
	for _, plugin := range plugins {
		if !plugin.IsDir() || strings.HasPrefix(plugin.Name(), ".") {
			continue
		}

		skillsDir := filepath.Join(pluginsDir, plugin.Name(), "skills")
		entries, readErr := os.ReadDir(skillsDir)
		if readErr != nil {
			continue
		}

		for _, entry := range entries {
			if !entry.IsDir() || strings.HasPrefix(entry.Name(), ".") {
				continue
			}

			skillDir := filepath.Join(skillsDir, entry.Name())
			manifest, manifestErr := ReadManifest(skillDir)
			if manifestErr != nil {
				continue
			}

			items = append(items, Candidate{
				Path:     filepath.Clean(skillDir),
				Manifest: manifest,
				ReadOnly: true,
				Source:   plugin.Name(),
			})
		}
	}

	slices.SortFunc(items, func(a, b Candidate) int {
		if order := strings.Compare(a.Source, b.Source); order != 0 {
			return order
		}
		if order := strings.Compare(a.Name, b.Name); order != 0 {
			return order
		}
		return strings.Compare(a.Path, b.Path)
	})
	return items
}

// EnrichWorkspaceCandidates adds Codex disabled flags and Antigravity plugin skills for known user directories.
func EnrichWorkspaceCandidates(workspaceDir string, items []Candidate) []Candidate {
	home, err := os.UserHomeDir()
	if err != nil {
		return items
	}
	return enrichWorkspaceCandidatesWithHome(home, workspaceDir, items)
}

func enrichWorkspaceCandidatesWithHome(home, workspaceDir string, items []Candidate) []Candidate {
	if IsCodexSkillsDir(home, workspaceDir) {
		MarkCodexDisabledSkills(home, workspaceDir, items)
	}
	if IsAntigravitySkillsDir(home, workspaceDir) {
		plugins := ScanAntigravityPluginSkills(home)
		if len(plugins) > 0 {
			items = append(items, plugins...)
		}
	}
	return items
}
