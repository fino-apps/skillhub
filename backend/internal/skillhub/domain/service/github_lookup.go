package service

import (
	"context"
	"errors"
	"io/fs"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-io/core/go/fino/core"
)

func (s *Library) FindGitHubSkill(ctx context.Context, repository, path string) (string, error) {
	repository, err := GitHubURL(repository)
	if err != nil {
		return "", invalid(err)
	}

	if path == "." {
		path = ""
	}
	if path != "" && (!fs.ValidPath(path) || strings.ContainsAny(path, "\\:")) {
		return "", invalid(errors.New("无效的 Skill 路径"))
	}

	key := sourceKey("github", repository+"\x00"+path)
	var id string
	err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.SkillBySource(key)
		if errors.Is(err, repo.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}

		id = string(skill.ID)
		return nil
	})
	return id, err
}

func (s *Library) BindGitHubSource(ctx context.Context, skillID, repository, path, ref string) (SkillDetails, error) {
	repository, err := GitHubURL(repository)
	if err != nil {
		return SkillDetails{}, invalid(err)
	}

	path = strings.Trim(strings.TrimSpace(path), "/")
	if path == "." {
		path = ""
	}
	if path != "" && (!fs.ValidPath(path) || strings.ContainsAny(path, "\\:")) {
		return SkillDetails{}, invalid(errors.New("无效的 Skill 路径"))
	}

	ref = normalizeUpdateRef(ref)
	if len(ref) > 200 || strings.HasPrefix(ref, "-") || strings.ContainsAny(ref, ": \t\r\n") {
		return SkillDetails{}, invalid(errors.New("无效的分支或提交引用"))
	}

	key := sourceKey("github", repository+"\x00"+path)

	s.writes.Lock()
	err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(skillID)
		if err != nil {
			return err
		}

		owner, err := tx.SkillBySource(key)
		if err != nil && !errors.Is(err, repo.ErrNotFound) {
			return err
		}
		if err == nil && string(owner.ID) != skillID {
			return ErrConflict
		}

		if skill.SourceKey != "" && skill.SourceKey != key {
			if err := rememberSource(tx, skillID, skill.SourceKey, true); err != nil {
				return err
			}
		}

		skill.ImportKind = "github"
		skill.RepositoryUrl = repository
		skill.RepositoryPath = path
		skill.SourceKey = key
		if skill.UpstreamUrl == "" {
			skill.UpstreamUrl = repository
		}
		skill.UpdateTime = core.Now()
		return tx.UpdateSkill(
			skill,
			"importKind",
			"repositoryUrl",
			"repositoryPath",
			"sourceKey",
			"upstreamUrl",
			"updateTime",
		)
	})
	s.writes.Unlock()
	if err != nil {
		return SkillDetails{}, err
	}

	s.updateMu.Lock()
	skill, err := s.Skill(ctx, skillID)
	if err == nil {
		entry, entryErr := s.updateEntry(ctx, skill)
		if entryErr == nil {
			if entry.Policy == "" {
				entry.Policy = "follow"
			}
			entry.SourceRef = ref
			entry.RepositoryUrl = repository
			entry.RepositoryPath = path
			entry.CommitSha = ""
			entry.ContentDigest = ""
			entry.CheckError = ""
			entry.SaveError = ""
			entry.CheckedAt = 0
			entry.AttemptedAt = 0
			err = s.store.PutGitHubUpdateEntry(ctx, entry)
		} else {
			err = entryErr
		}
	}
	s.updateMu.Unlock()
	if err != nil {
		return SkillDetails{}, err
	}

	return s.Detail(ctx, skillID)
}
