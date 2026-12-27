package service

import (
	"errors"
	"os"
	"path/filepath"
)

type UserWorkspace struct {
	ID      string
	Name    string
	Path    string
	Skills  []Candidate
	Missing bool
	Error   string
}

func UserWorkspaces(sharedOnly bool) ([]UserWorkspace, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	return scanUserWorkspaces(home, sharedOnly), nil
}

func scanUserWorkspaces(home string, sharedOnly bool) []UserWorkspace {
	items := []UserWorkspace{
		{
			ID:   "user-agents",
			Name: "共享技能",
			Path: filepath.Join(home, ".agents", "skills"),
		},
		{
			ID:   "user-codex",
			Name: "Codex",
			Path: filepath.Join(CodexHomeDir(home), "skills"),
		},
		{
			ID:   "user-claude",
			Name: "Claude Code",
			Path: filepath.Join(ClaudeConfigDir(home), "skills"),
		},
		{
			ID:   "user-gemini",
			Name: "Gemini CLI",
			Path: filepath.Join(home, ".gemini", "skills"),
		},
		{
			ID:   "user-antigravity",
			Name: "Antigravity",
			Path: AntigravitySkillsDir(home),
		},
		{
			ID:   "user-cursor",
			Name: "Cursor",
			Path: filepath.Join(home, ".cursor", "skills"),
		},
		{
			ID:   "user-copilot",
			Name: "GitHub Copilot",
			Path: filepath.Join(home, ".copilot", "skills"),
		},
		{
			ID:   "user-opencode",
			Name: "OpenCode",
			Path: filepath.Join(OpenCodeConfigDir(home), "skills"),
		},
		{
			ID:   "user-workbuddy",
			Name: "WorkBuddy",
			Path: filepath.Join(WorkBuddyRootDir(home), "skills"),
		},
		{
			ID:   "user-junie",
			Name: "Junie",
			Path: filepath.Join(JunieHomeDir(home), "skills"),
		},
		{
			ID:   "user-pi",
			Name: "Pi",
			Path: filepath.Join(home, ".pi", "agent", "skills"),
		},
		{
			ID:   "user-trae",
			Name: "Trae",
			Path: filepath.Join(home, ".trae", "skills"),
		},
		{
			ID:   "user-qoder",
			Name: "Qoder",
			Path: filepath.Join(home, ".qoder", "skills"),
		},
		{
			ID:   "user-qwen",
			Name: "Qwen Code",
			Path: filepath.Join(home, ".qwen", "skills"),
		},
		{
			ID:   "user-cline",
			Name: "Cline",
			Path: filepath.Join(home, ".cline", "skills"),
		},
		{
			ID:   "user-roo",
			Name: "Roo Code",
			Path: filepath.Join(home, ".roo", "skills"),
		},
	}
	if sharedOnly {
		items = items[:1]
	}
	for i := range items {
		item := &items[i]
		dir, err := LocalDirectory(item.Path)
		if err != nil {
			if _, statErr := os.Stat(item.Path); errors.Is(statErr, os.ErrNotExist) {
				if item.ID == "user-antigravity" {
					if plugins := ScanAntigravityPluginSkills(home); len(plugins) > 0 {
						item.Skills = plugins
						continue
					}
				}
				item.Missing = true
			} else {
				item.Error = "无法访问目录，请检查路径和权限。"
			}
			continue
		}

		item.Skills, err = ScanWorkspace(dir)
		if err != nil {
			item.Error = "扫描失败，请检查目录和文件的访问权限。"
			continue
		}
		item.Skills = enrichWorkspaceCandidatesWithHome(home, item.Path, item.Skills)
	}
	return items
}
