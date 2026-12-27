package service

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

const (
	CheckStateOK              = "ok"
	CheckStateError           = "error"
	CheckStateUpstreamRemoved = "upstream_removed"
)

// UpstreamRemovedError 表示上游仓库或指定路径已被删除，不应继续自动重试。
type UpstreamRemovedError struct {
	Kind string // repository 或 path
	Err  error
}

func (e *UpstreamRemovedError) Error() string {
	if e.Kind == "repository" {
		return "上游仓库已删除或不可访问: " + e.Err.Error()
	}
	return "上游技能目录或 SKILL.md 已删除: " + e.Err.Error()
}

func (e *UpstreamRemovedError) Unwrap() error {
	return e.Err
}

func isRepositoryRemovedError(err error) bool {
	if err == nil {
		return false
	}
	output := strings.ToLower(err.Error())
	return strings.Contains(output, "repository not found") ||
		strings.Contains(output, "repository does not exist")
}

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
		if isRepositoryRemovedError(err) {
			return GitHubUpdate{}, &UpstreamRemovedError{
				Kind: "repository",
				Err:  err,
			}
		}
		return GitHubUpdate{}, err
	}
	defer cleanup()
	dir, err := Within(root, skill.RepositoryPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return GitHubUpdate{}, &UpstreamRemovedError{
				Kind: "path",
				Err:  err,
			}
		}
		return GitHubUpdate{}, fmt.Errorf("来源目录无效: %w", err)
	}

	if _, err := ReadManifest(dir); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return GitHubUpdate{}, &UpstreamRemovedError{
				Kind: "path",
				Err:  err,
			}
		}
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
