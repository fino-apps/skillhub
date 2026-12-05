package service

import (
	"context"
	"errors"
	"io/fs"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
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
