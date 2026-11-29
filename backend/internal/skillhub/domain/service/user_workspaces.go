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

func UserWorkspaces() ([]UserWorkspace, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil, err
	}
	return scanUserWorkspaces(home), nil
}

func scanUserWorkspaces(home string) []UserWorkspace {
	items := []UserWorkspace{
		{ID: "user-agents", Name: "共享技能", Path: filepath.Join(home, ".agents", "skills")},
		{ID: "user-codex", Name: "Codex 用户技能", Path: filepath.Join(home, ".codex", "skills")},
		{ID: "user-claude", Name: "Claude 用户技能", Path: filepath.Join(home, ".claude", "skills")},
	}
	for i := range items {
		item := &items[i]
		dir, err := LocalDirectory(item.Path)
		if err != nil {
			if _, statErr := os.Stat(item.Path); errors.Is(statErr, os.ErrNotExist) {
				item.Missing = true
			} else {
				item.Error = "无法访问目录，请检查路径和权限。"
			}
			continue
		}
		item.Skills, err = ScanWorkspace(dir)
		if err != nil {
			item.Error = "扫描失败，请检查目录和文件的访问权限。"
		}
	}
	return items
}
