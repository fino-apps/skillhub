package service

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

type ContributionProject struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

func ContributionProjects(value string) []ContributionProject {
	var projects []ContributionProject
	_ = json.Unmarshal([]byte(value), &projects)
	return projects
}

func mergeContributions(target, source string) string {
	projects := ContributionProjects(target)
	for _, project := range ContributionProjects(source) {
		found := false
		for i := range projects {
			if projects[i].Path == project.Path {
				projects[i] = project
				found = true
				break
			}
		}
		if !found {
			projects = append(projects, project)
		}
	}
	if len(projects) == 0 {
		return ""
	}

	data, _ := json.Marshal(projects)
	return string(data)
}

func validateContribution(project ContributionProject, directory string) (ContributionProject, error) {
	if project.Name == "" && project.Path == "" {
		return project, nil
	}

	project.Name = strings.TrimSpace(project.Name)
	if project.Name == "" || len(project.Name) > 128 || len(project.Path) > 2048 {
		return project, invalid(errors.New("贡献项目名称或目录无效"))
	}

	root, err := LocalDirectory(project.Path)
	if err != nil {
		return project, err
	}

	dir, err := LocalDirectory(directory)
	if err != nil {
		return project, err
	}

	rel, err := filepath.Rel(root, dir)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return project, invalid(errors.New("Skill 不在项目目录中"))
	}

	project.Path = root
	return project, nil
}

func addContribution(tx repo.LibraryTx, skill model.SkillSnapshot, project ContributionProject) error {
	if project.Name == "" {
		return nil
	}

	data, err := json.Marshal([]ContributionProject{project})
	if err != nil {
		return err
	}
	return addContributions(tx, skill, string(data))
}

func addContributions(tx repo.LibraryTx, skill model.SkillSnapshot, source string) error {
	for _, value := range []string{skill.ContributionProjects, source} {
		if value != "" {
			var projects []ContributionProject
			if err := json.Unmarshal([]byte(value), &projects); err != nil || projects == nil {
				return invalid(errors.New("贡献项目数据无效"))
			}
		}
	}
	merged := mergeContributions(skill.ContributionProjects, source)
	if merged == skill.ContributionProjects {
		return nil
	}

	if len(merged) > 65535 {
		return invalid(errors.New("贡献项目过多"))
	}

	skill.ContributionProjects = merged
	return tx.UpdateSkill(skill, "contributionProjects")
}

func validateContributions(value string) error {
	if value == "" {
		return nil
	}

	var projects []ContributionProject
	if len(value) > 65535 || json.Unmarshal([]byte(value), &projects) != nil || projects == nil {
		return errors.New("技能库备份包含无效的贡献项目")
	}

	seen := make(map[string]bool, len(projects))
	for _, project := range projects {
		if project.Name == "" || strings.TrimSpace(project.Name) != project.Name || len(project.Name) > 128 ||
			len(project.Path) > 2048 || !filepath.IsAbs(project.Path) ||
			filepath.Clean(project.Path) != project.Path || seen[project.Path] {
			return errors.New("技能库备份包含无效或重复的贡献项目")
		}

		seen[project.Path] = true
	}
	return nil
}
