package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

// organizeSnapshot reads the data behind an organization suggestion within a
// single transaction. The revision is a hash of database state, never secrets.
func organizeSnapshot(tx repo.LibraryTx, id string) (SkillDetails, error) {
	skill, err := tx.Skill(id)
	if err != nil {
		return SkillDetails{}, err
	}

	tags, err := tx.SkillTags(id)
	if err != nil {
		return SkillDetails{}, err
	}

	versions, err := tx.SkillVersions(id)
	if err != nil {
		return SkillDetails{}, err
	}

	slices.Sort(tags)
	slices.SortFunc(versions, func(a, b model.SkillVersionSnapshot) int {
		if a.ID < b.ID {
			return -1
		}
		if a.ID > b.ID {
			return 1
		}
		return 0
	})
	if tags == nil {
		tags = []string{}
	}
	if versions == nil {
		versions = []model.SkillVersionSnapshot{}
	}

	data, err := json.Marshal(struct {
		Skill    model.SkillSnapshot
		Tags     []string
		Versions []model.SkillVersionSnapshot
	}{
		Skill:    skill,
		Tags:     tags,
		Versions: versions,
	})
	if err != nil {
		return SkillDetails{}, err
	}

	sum := sha256.Sum256(data)
	details := SkillDetails{
		Skill:    skill,
		Tags:     tags,
		Revision: hex.EncodeToString(sum[:]),
	}
	for i := range versions {
		if string(versions[i].ID) == skill.DefaultVersionId {
			details.Default = &versions[i]
			break
		}
	}

	return details, nil
}
