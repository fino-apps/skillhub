package service

import (
	"errors"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/stretchr/testify/require"
)

func TestIsRepositoryRemovedError(t *testing.T) {
	require.True(t, isRepositoryRemovedError(errors.New("remote: Repository not found.")))
	require.True(t, isRepositoryRemovedError(errors.New("fatal: repository does not exist")))
	require.False(t, isRepositoryRemovedError(errors.New("connection timed out")))
	require.False(t, isRepositoryRemovedError(errors.New("403 forbidden")))
	require.False(t, isRepositoryRemovedError(nil))
}

func TestAutoCheckDueSkipsUpstreamRemoved(t *testing.T) {
	skill := model.SkillSnapshot{
		RepositoryUrl:  "https://github.com/acme/skills",
		RepositoryPath: "skills/removed",
	}
	settings := model.GitHubUpdateSettingsSnapshot{
		Enabled:       true,
		IntervalHours: 1,
	}
	entry := model.GitHubUpdateEntrySnapshot{
		Policy:         "follow",
		SourceRef:      "main",
		RepositoryUrl:  skill.RepositoryUrl,
		RepositoryPath: skill.RepositoryPath,
		CheckedRef:     "main",
		CheckState:     CheckStateUpstreamRemoved,
		CheckError:     "上游技能目录或 SKILL.md 已删除",
		AttemptedAt:    time.Now().Add(-48 * time.Hour).Unix(),
	}
	require.False(t, autoCheckDue(skill, entry, settings))

	// When user changes the tracked ref, auto check should be eligible again.
	entry.SourceRef = "v2"
	require.True(t, autoCheckDue(skill, entry, settings))

	// Transient errors should still retry normally after backoff.
	entry.SourceRef = "main"
	entry.CheckState = CheckStateError
	require.True(t, autoCheckDue(skill, entry, settings))
}
