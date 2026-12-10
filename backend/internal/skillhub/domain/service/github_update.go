package service

import (
	"context"
	"fmt"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

// GitHubUpdate describes a candidate's content relative to the saved versions.
type GitHubUpdate struct {
	Commit          string
	Digest          string
	State           string
	MatchingVersion string
}

// CheckGitHubUpdate reads the selected Skill at a resolved commit and compares
// the same archive digest used when a version is saved.
func (s *Library) CheckGitHubUpdate(ctx context.Context, skillID, ref string) (GitHubUpdate, error) {
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		return GitHubUpdate{}, err
	}

	if skill.RepositoryUrl == "" {
		return GitHubUpdate{}, ErrInvalid
	}

	root, commit, cleanup, err := s.checkoutGitHub(ctx, skill.RepositoryUrl, ref, []string{skill.RepositoryPath}, false)
	if err != nil {
		return GitHubUpdate{}, err
	}
	defer cleanup()
	dir, err := Within(root, skill.RepositoryPath)
	if err != nil {
		return GitHubUpdate{}, fmt.Errorf("来源目录无效: %w", err)
	}

	if _, err := ReadManifest(dir); err != nil {
		return GitHubUpdate{}, fmt.Errorf("来源目录不存在或不是有效的 Skill: %w", err)
	}

	if err := checkSkillFiles(dir); err != nil {
		return GitHubUpdate{}, fmt.Errorf("来源 Skill 文件无效: %w", err)
	}

	_, digest, err := Archive(dir)
	if err != nil {
		return GitHubUpdate{}, err
	}

	var versions []model.SkillVersionSnapshot
	var token string
	for {
		page, next, err := s.Versions(ctx, skillID, 100, token)
		if err != nil {
			return GitHubUpdate{}, err
		}

		versions = append(versions, page...)
		if next == "" {
			break
		}
		token = next
	}

	result := classifyGitHubUpdate(digest, skill.DefaultVersionId, versions, s.snapshotChecks())
	result.Commit, result.Digest = commit, digest
	return result, nil
}

func classifyGitHubUpdate(digest, defaultID string, versions []model.SkillVersionSnapshot, available func(model.SkillVersionSnapshot) bool) GitHubUpdate {
	var matching string
	defaultKnown, unknown := false, false
	for _, version := range versions {
		isDefault := string(version.ID) == defaultID
		matches := version.ContentDigest != "" && version.ContentDigest == digest
		if version.ContentDigest == "" {
			unknown = true
			continue
		}

		if !isDefault && !matches {
			continue
		}

		valid := available(version)
		if !valid {
			unknown = true
		}

		if isDefault {
			defaultKnown = valid
			if valid && matches {
				return GitHubUpdate{
					State:           "current",
					MatchingVersion: defaultID,
				}
			}
		}

		if valid && matches {
			matching = string(version.ID)
		}
	}

	if !defaultKnown {
		return GitHubUpdate{State: "unknown"}
	}

	if matching != "" {
		return GitHubUpdate{
			State:           "saved",
			MatchingVersion: matching,
		}
	}

	if unknown {
		return GitHubUpdate{State: "unknown"}
	}
	return GitHubUpdate{State: "available"}
}
