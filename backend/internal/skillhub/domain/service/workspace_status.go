package service

import (
	"context"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

// WorkspaceBatchStatus aggregates link state and read-only library matches for a workspace skill directory.
type WorkspaceBatchStatus struct {
	Directory        string
	Linked           bool
	SkillID          string
	SkillName        string
	WorkspaceDigest  string
	TargetVersionID  string
	State            string
	Problem          string
	LibraryMatch     string
	LibrarySkillID   string
	LibrarySkillName string
	Error            string
}

// ListWorkspaceStatuses resolves link, sync, and library-match status for multiple workspace directories in one call.
func (s *Library) ListWorkspaceStatuses(ctx context.Context, paths []string) ([]WorkspaceBatchStatus, error) {
	var data repo.LibraryData
	err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		var err error
		data, err = tx.BackupData()
		return err
	})
	if err != nil {
		return nil, err
	}

	skillsByID := make(map[string]model.SkillSnapshot, len(data.Skills))
	byLowerName := make(map[string]model.SkillSnapshot, len(data.Skills))
	for _, skill := range data.Skills {
		id := string(skill.ID)
		skillsByID[id] = skill
		nameKey := strings.ToLower(strings.TrimSpace(skill.Name))
		if nameKey != "" {
			if _, exists := byLowerName[nameKey]; !exists {
				byLowerName[nameKey] = skill
			}
		}
	}

	byVersionDigest := make(map[string]model.SkillSnapshot, len(data.Versions))
	for _, version := range data.Versions {
		if version.ContentDigest == "" {
			continue
		}
		skill, ok := skillsByID[version.SkillId]
		if !ok {
			continue
		}
		existing, exists := byVersionDigest[version.ContentDigest]
		if !exists || string(version.ID) == skill.DefaultVersionId && string(existing.ID) != string(skill.ID) {
			byVersionDigest[version.ContentDigest] = skill
		}
	}

	results := make([]WorkspaceBatchStatus, 0, len(paths))
	for _, rawPath := range paths {
		item := WorkspaceBatchStatus{
			Directory: rawPath,
		}
		status, linkErr := s.WorkspaceLink(ctx, rawPath)
		if linkErr != nil {
			item.Error = linkErr.Error()
			results = append(results, item)
			continue
		}

		item.Linked = status.Linked
		item.SkillID = status.SkillID
		item.SkillName = status.SkillName
		item.WorkspaceDigest = status.WorkspaceDigest
		item.TargetVersionID = status.TargetVersionID
		item.State = status.State
		item.Problem = status.Problem

		if !item.Linked {
			if match, ok := byVersionDigest[item.WorkspaceDigest]; ok {
				item.LibraryMatch = "exact"
				item.LibrarySkillID = string(match.ID)
				item.LibrarySkillName = match.Name
			} else if dir, dirErr := LocalDirectory(rawPath); dirErr == nil {
				if manifest, manifestErr := ReadManifest(dir); manifestErr == nil {
					nameKey := strings.ToLower(strings.TrimSpace(manifest.Name))
					if match, ok := byLowerName[nameKey]; ok {
						item.LibraryMatch = "name"
						item.LibrarySkillID = string(match.ID)
						item.LibrarySkillName = match.Name
					}
				}
			}
		}

		results = append(results, item)
	}

	return results, nil
}
