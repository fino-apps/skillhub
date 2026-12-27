package service

import (
	"cmp"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"os"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-io/core/go/fino/core"
	"github.com/google/uuid"
)

type Source struct {
	Kind                string
	Repository          string
	Path                string
	Ref                 string
	Commit              string
	ArchiveURL          string
	ArchiveETag         string
	ArchiveLastModified string
	InitialMetadata     Metadata
	SeparateKey         string
	DeduplicateContent  bool
}

func sourceKey(kind, value string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(kind+"\x00"+value)))
}

type VersionInput struct {
	Notes          string
	ExpectedDigest string
	MakeDefault    bool
	Project        ContributionProject
}

func (s *Library) saveDirectory(ctx context.Context, dir, target string, source Source, input VersionInput) (model.SkillVersionSnapshot, bool, error) {
	s.writes.Lock()
	defer s.writes.Unlock()
	return s.saveDirectoryLocked(ctx, dir, target, source, input)
}

func (s *Library) saveDirectoryLocked(ctx context.Context, dir, target string, source Source, input VersionInput) (model.SkillVersionSnapshot, bool, error) {
	if err := checkSkillFiles(dir); err != nil {
		return model.SkillVersionSnapshot{}, false, invalid(err)
	}

	manifest, err := ReadManifest(dir)
	if err != nil {
		return model.SkillVersionSnapshot{}, false, invalid(err)
	}

	data, digest, err := Archive(dir)
	if err != nil {
		return model.SkillVersionSnapshot{}, false, invalid(err)
	}

	if input.ExpectedDigest != "" && input.ExpectedDigest != digest {
		return model.SkillVersionSnapshot{}, false, ErrConflict
	}

	keyKind, value := source.Kind, dir
	switch source.Kind {
	case "github":
		value = source.Repository + "\x00" + source.Path
	case "zip_url":
		value = source.ArchiveURL + "\x00" + source.Path
	case "zip", "directory_upload":
		// Both upload modes share the archive's content identity.
		keyKind, value = "zip", digest
	}

	key := sourceKey(keyKind, value)
	if source.SeparateKey != "" {
		key = sourceKey("separate", source.SeparateKey)
	}
	now := core.Now()
	var version model.SkillVersionSnapshot
	var savedFile string
	var created bool
	err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		var skill model.SkillSnapshot
		if target != "" {
			row, err := tx.Skill(target)
			if err != nil {
				return err
			}

			skill = row
		} else {
			if existing, err := tx.SkillBySource(key); err == nil {
				version, err = tx.MatchingVersion(string(existing.ID), source.Commit, digest)
				if errors.Is(err, repo.ErrNotFound) {
					return nil
				}
				if err != nil {
					return err
				}

				if !s.Available(version) {
					if err := s.restoreSnapshot(version, data, digest); err != nil {
						return err
					}
				}
				return addContribution(tx, existing, input.Project)
			} else if !errors.Is(err, repo.ErrNotFound) {
				return err
			}

			id, err := uuid.NewV7()
			if err != nil {
				return err
			}

			metadata := source.InitialMetadata
			skill = model.SkillSnapshot{
				ID:                  model.SkillID(id.String()),
				Name:                manifest.Name,
				Description:         manifest.Description,
				SourceKey:           key,
				ImportKind:          source.Kind,
				RepositoryUrl:       source.Repository,
				RepositoryPath:      source.Path,
				Category:            metadata.Category,
				Purpose:             metadata.Purpose,
				Notes:               metadata.Notes,
				UpstreamName:        metadata.UpstreamName,
				UpstreamUrl:         cmp.Or(metadata.UpstreamURL, source.Repository, source.ArchiveURL),
				ArchiveUrl:          source.ArchiveURL,
				ArchiveEtag:         source.ArchiveETag,
				ArchiveLastModified: source.ArchiveLastModified,
				CreateTime:          now,
				UpdateTime:          now,
			}
			if source.Kind == "folder" {
				skill.LocalPath = dir
			}
			if err := tx.CreateSkill(skill); err != nil {
				return err
			}

			if source.Kind == "github" && source.Repository != "" {
				policy := repo.GitHubUpdatePolicy{
					SkillID:   string(skill.ID),
					Policy:    "follow",
					SourceRef: normalizeUpdateRef(source.Ref),
				}
				if err := tx.CreateGitHubUpdatePolicy(policy); err != nil {
					return err
				}
			}
			if tags := metadata.Tags; len(tags) > 0 {
				if err := tx.ChangeTags(string(skill.ID), false, tags, nil); err != nil {
					return err
				}
			}
		}

		var existing model.SkillVersionSnapshot
		var err error
		if target != "" && source.Kind == "directory_upload" {
			existing, err = s.matchDirectoryUpload(tx, string(skill.ID), data)
			if err != nil {
				return err
			}
		}
		if existing.ID == "" && source.DeduplicateContent {
			var versions []model.SkillVersionSnapshot
			versions, err = tx.SkillVersions(string(skill.ID))
			if err != nil {
				return err
			}

			for _, candidate := range versions {
				if candidate.ContentDigest == digest {
					usable := s.usableSnapshot(candidate)
					if existing.ID == "" || usable {
						existing = candidate
					}
					if usable {
						break
					}
				}
			}
		}
		if existing.ID == "" {
			existing, err = tx.MatchingVersion(string(skill.ID), source.Commit, digest)
		}
		switch {
		case err == nil:
			version = existing
			if !s.Available(version) || (source.DeduplicateContent && !s.usableSnapshot(version)) {
				if err := s.restoreSnapshot(version, data, digest); err != nil {
					return err
				}
			}
		case errors.Is(err, repo.ErrNotFound):
			id, err := uuid.NewV7()
			if err != nil {
				return err
			}
			version = model.SkillVersionSnapshot{
				ID:            model.SkillVersionID(id.String()),
				SkillId:       string(skill.ID),
				Name:          manifest.Name,
				Description:   manifest.Description,
				Notes:         input.Notes,
				ContentDigest: digest,
				SourceRef:     source.Ref,
				CommitSha:     source.Commit,
				CreateTime:    now,
				UpdateTime:    now,
			}
			savedFile = s.snapshotPath(string(version.ID))
			if err := os.WriteFile(savedFile, data, 0600); err != nil {
				return err
			}

			if err := tx.CreateVersion(version); err != nil {
				return err
			}
			created = true
		default:
			return err
		}

		if err := addContribution(tx, skill, input.Project); err != nil {
			return err
		}

		if target != "" && source.Kind == "zip_url" {
			skill.ArchiveEtag = source.ArchiveETag
			skill.ArchiveLastModified = source.ArchiveLastModified
			skill.UpdateTime = now
			if err := tx.UpdateSkill(skill, "archiveEtag", "archiveLastModified", "updateTime"); err != nil {
				return err
			}
		}

		if skill.DefaultVersionId == "" || input.MakeDefault {
			return setDefault(tx, skill, version)
		}
		return nil
	})
	if err != nil && savedFile != "" {
		_ = os.Remove(savedFile)
	}
	return version, created, err
}

func (s *Library) restoreSnapshot(version model.SkillVersionSnapshot, data []byte, digest string) error {
	if version.ContentDigest != "" && version.ContentDigest != digest {
		return ErrConflict
	}
	return s.writeSnapshot(string(version.ID), data)
}

func (s *Library) writeSnapshot(id string, data []byte) error {
	temporary, err := os.CreateTemp(s.snapshots, ".restore-")
	if err != nil {
		return err
	}
	defer func() {
		_ = os.Remove(temporary.Name())
	}()
	_, err = temporary.Write(data)
	if err = errors.Join(err, temporary.Close()); err != nil {
		return err
	}
	return os.Rename(temporary.Name(), s.snapshotPath(id))
}

func (s *Library) Repair(ctx context.Context, skillID, versionID string) error {
	skill, err := s.store.Skill(ctx, skillID)
	if err != nil {
		return err
	}

	row, err := s.store.Version(ctx, skillID, versionID)
	if err != nil {
		return err
	}

	if s.Available(row) {
		return nil
	}

	repository, path := skill.RepositoryUrl, skill.RepositoryPath
	if row.UpstreamRepository != "" && row.UpstreamCommit == row.CommitSha {
		repository, path = row.UpstreamRepository, row.UpstreamPath
	}
	if repository == "" || !CommitPattern.MatchString(row.CommitSha) {
		return ErrConflict
	}

	root, _, cleanup, err := s.checkoutGitHub(ctx, repository, row.CommitSha, []string{path}, false)
	if err != nil {
		return invalid(err)
	}
	defer cleanup()
	dir, err := Within(root, path)
	if err != nil {
		return invalid(err)
	}

	if err := checkSkillFiles(dir); err != nil {
		return invalid(err)
	}

	data, digest, err := Archive(dir)
	if err != nil {
		return invalid(err)
	}

	if row.ContentDigest != "" && row.ContentDigest != digest {
		return ErrConflict
	}

	s.writes.Lock()
	defer s.writes.Unlock()
	if _, err := s.store.Version(ctx, skillID, versionID); err != nil {
		return err
	}

	return s.restoreSnapshot(row, data, digest)
}

func invalid(err error) error {
	return fmt.Errorf("%w: %w", ErrInvalid, err)
}
