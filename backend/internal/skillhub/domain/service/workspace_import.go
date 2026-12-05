package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"slices"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

type WorkspaceImportCandidate struct {
	SkillID            string
	Name               string
	Source             string
	MatchingVersionID  string
	DefaultVersionID   string
	SameSource         bool
	SameName           bool
	SnapshotAvailable  bool
	VersionFingerprint []string
}

type WorkspaceImportPreview struct {
	Name       string
	Directory  string
	Digest     string
	Revision   string
	Candidates []WorkspaceImportCandidate
}

func (s *Library) PreviewWorkspaceImport(ctx context.Context, path string) (WorkspaceImportPreview, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	return s.previewWorkspaceImport(ctx, path)
}

func (s *Library) previewWorkspaceImport(ctx context.Context, path string) (WorkspaceImportPreview, error) {
	dir, err := LocalDirectory(path)
	if err != nil {
		return WorkspaceImportPreview{}, err
	}

	if err := checkSkillFiles(dir); err != nil {
		return WorkspaceImportPreview{}, invalid(err)
	}

	manifest, err := ReadManifest(dir)
	if err != nil {
		return WorkspaceImportPreview{}, invalid(err)
	}

	_, digest, err := Archive(dir)
	if err != nil {
		return WorkspaceImportPreview{}, invalid(err)
	}

	var data repo.LibraryData
	err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		var err error
		data, err = tx.BackupData()
		return err
	})
	if err != nil {
		return WorkspaceImportPreview{}, err
	}

	bySkill := versionsBySkill(data.Versions)
	aliases := sourceAliasesBySkill(data.Aliases)
	source := sourceKey("folder", dir)
	preview := WorkspaceImportPreview{
		Name:      manifest.Name,
		Directory: dir,
		Digest:    digest,
	}
	for _, skill := range data.Skills {
		id := string(skill.ID)
		candidate := WorkspaceImportCandidate{
			SkillID:          id,
			Name:             skill.Name,
			Source:           mergeEntry(skill, bySkill[id]).Source,
			DefaultVersionID: skill.DefaultVersionId,
			SameSource:       skill.SourceKey == source || slices.Contains(aliases[id], source),
			SameName:         strings.EqualFold(strings.TrimSpace(skill.Name), strings.TrimSpace(manifest.Name)),
		}
		for _, version := range bySkill[id] {
			candidate.VersionFingerprint = append(candidate.VersionFingerprint, string(version.ID)+":"+version.ContentDigest)
			if version.ContentDigest == digest {
				available := false
				if s.Available(version) {
					data, readErr := s.ReadArchive(version)
					available = readErr == nil && validateBackupSnapshot(data, digest) == nil
				}
				if candidate.MatchingVersionID == "" || (!candidate.SnapshotAvailable && available) {
					candidate.MatchingVersionID = string(version.ID)
					candidate.SnapshotAvailable = available
				}
			}
		}
		if !candidate.SameSource && !candidate.SameName && candidate.MatchingVersionID == "" {
			continue
		}

		slices.Sort(candidate.VersionFingerprint)
		preview.Candidates = append(preview.Candidates, candidate)
	}
	slices.SortFunc(preview.Candidates, func(a, b WorkspaceImportCandidate) int {
		return strings.Compare(a.SkillID, b.SkillID)
	})
	payload, err := json.Marshal(preview)
	if err != nil {
		return WorkspaceImportPreview{}, err
	}

	sum := sha256.Sum256(payload)
	preview.Revision = hex.EncodeToString(sum[:])
	return preview, nil
}

func (s *Library) CommitWorkspaceImport(ctx context.Context, path, digest, revision, action, target string, project ContributionProject) (model.SkillVersionSnapshot, bool, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	project, err := validateContribution(project, path)
	if err != nil {
		return model.SkillVersionSnapshot{}, false, err
	}

	preview, err := s.previewWorkspaceImport(ctx, path)
	if err != nil {
		return model.SkillVersionSnapshot{}, false, err
	}

	if preview.Digest != digest || preview.Revision != revision {
		return model.SkillVersionSnapshot{}, false, ErrConflict
	}

	switch action {
	case "skip":
		if target != "" {
			return model.SkillVersionSnapshot{}, false, ErrInvalid
		}
		return model.SkillVersionSnapshot{}, false, nil
	case "new":
		if target != "" {
			return model.SkillVersionSnapshot{}, false, ErrInvalid
		}
		for _, candidate := range preview.Candidates {
			if candidate.SameSource {
				return model.SkillVersionSnapshot{}, false, ErrConflict
			}
		}
	case "version":
		index := slices.IndexFunc(preview.Candidates, func(candidate WorkspaceImportCandidate) bool {
			return candidate.SkillID == target
		})
		if target == "" || index < 0 {
			return model.SkillVersionSnapshot{}, false, ErrInvalid
		}
		candidate := preview.Candidates[index]
		if candidate.MatchingVersionID != "" {
			version, err := s.store.Version(ctx, target, candidate.MatchingVersionID)
			if err != nil {
				return model.SkillVersionSnapshot{}, false, err
			}

			if !candidate.SnapshotAvailable {
				data, actual, err := Archive(preview.Directory)
				if err != nil {
					return model.SkillVersionSnapshot{}, false, err
				}

				if actual != digest {
					return model.SkillVersionSnapshot{}, false, ErrConflict
				}

				if err := s.restoreSnapshot(version, data, actual); err != nil {
					return model.SkillVersionSnapshot{}, false, err
				}
			}
			if err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
				skill, err := tx.Skill(target)
				if err != nil {
					return err
				}
				return addContribution(tx, skill, project)
			}); err != nil {
				return version, false, err
			}
			return version, false, nil
		}
	default:
		return model.SkillVersionSnapshot{}, false, ErrInvalid
	}
	return s.saveDirectoryLocked(ctx, preview.Directory, target, Source{Kind: "folder"}, VersionInput{
		ExpectedDigest: digest,
		Project:        project,
	})
}
