package service

import (
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
)

func TestMergeEntryUsesDefaultVersionContentDigest(t *testing.T) {
	skill := model.SkillSnapshot{DefaultVersionId: "version"}
	versions := []model.SkillVersionSnapshot{{
		ID:            "version",
		CommitSha:     "commit",
		ContentDigest: "digest",
	}}
	if got := mergeEntry(skill, versions).DefaultVersion; got != "digest" {
		t.Fatalf("default version = %q, want content digest", got)
	}

	versions[0].ContentDigest = ""
	if got := mergeEntry(skill, versions).DefaultVersion; got != "" {
		t.Fatalf("default version = %q, want empty when digest is unavailable", got)
	}
}
