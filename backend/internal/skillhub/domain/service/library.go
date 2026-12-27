package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/pkg/netproxy"
	"github.com/fino-io/core/go/fino/core"
	"github.com/google/uuid"
)

var (
	ErrInvalid  = errors.New("invalid library input")
	ErrConflict = errors.New("library state changed or conflicts with the operation")
)

type Library struct {
	store          repo.Library
	proxy          *netproxy.Manager
	snapshots      string
	uploads        string
	exports        string
	pickDirectory  func(context.Context) (string, error)
	writes         sync.Mutex
	commits        sync.Mutex
	updateMu       sync.Mutex
	updateChecksMu sync.Mutex
	updateInFlight map[string]chan struct{}
	updateTasks    map[string]updateTask
	updateSlots    chan struct{}
	updateRequests chan repo.SkillFilter
	manualCheck    ManualUpdateCheck
	autoCheck      AutoUpdateCheck
	gitCache       gitCache
}

func (s *Library) Close() {
	s.gitCache.close()
}

type LibraryDeps struct {
	Store         repo.Library
	Proxy         *netproxy.Manager
	SnapshotDir   string
	UploadDir     string
	ExportDir     string
	PickDirectory func(context.Context) (string, error)
}

func NewLibrary(deps LibraryDeps) *Library {
	return &Library{
		store:          deps.Store,
		proxy:          deps.Proxy,
		snapshots:      deps.SnapshotDir,
		uploads:        deps.UploadDir,
		exports:        deps.ExportDir,
		pickDirectory:  deps.PickDirectory,
		updateInFlight: make(map[string]chan struct{}),
		updateTasks:    make(map[string]updateTask),
		updateSlots:    make(chan struct{}, 2),
		updateRequests: make(chan repo.SkillFilter, 1),
	}
}

type SkillDetails struct {
	Skill    model.SkillSnapshot
	Tags     []string
	Default  *model.SkillVersionSnapshot
	Revision string
}

func (s *Library) resolveSkillFilter(ctx context.Context, filter repo.SkillFilter) (repo.SkillFilter, bool, error) {
	if !filter.HasUpdate {
		return filter, false, nil
	}

	candidates, err := s.store.GitHubUpdateCandidateIDs(ctx)
	if err != nil {
		return filter, false, err
	}

	updatable := make([]string, 0, len(candidates))
	for _, id := range candidates {
		status, err := s.UpdateStatus(ctx, id)
		if err != nil {
			if errors.Is(err, repo.ErrNotFound) || errors.Is(err, ErrInvalid) {
				continue
			}
			return filter, false, err
		}

		if status.State == "available" && status.Entry.CheckError == "" && status.Entry.SaveError == "" {
			updatable = append(updatable, id)
		}
	}

	if len(updatable) == 0 {
		return filter, true, nil
	}

	filter.OnlyIDs = true
	filter.IDs = updatable
	return filter, false, nil
}

func (s *Library) CountSkills(ctx context.Context, filter repo.SkillFilter) (int64, error) {
	resolved, empty, err := s.resolveSkillFilter(ctx, filter)
	if err != nil || empty {
		return 0, err
	}

	return s.store.CountSkills(ctx, resolved)
}

func (s *Library) Skills(ctx context.Context, filter repo.SkillFilter, size int, token string) ([]SkillDetails, string, error) {
	resolved, empty, err := s.resolveSkillFilter(ctx, filter)
	if err != nil || empty {
		return nil, "", err
	}

	rows, next, err := s.store.Skills(ctx, resolved, size, token)
	if err != nil {
		return nil, "", err
	}
	details, err := s.details(ctx, rows)
	return details, next, err
}

func (s *Library) SkillsWithCount(ctx context.Context, filter repo.SkillFilter, size int, token string) ([]SkillDetails, int64, string, error) {
	resolved, empty, err := s.resolveSkillFilter(ctx, filter)
	if err != nil || empty {
		return nil, 0, "", err
	}

	rows, next, err := s.store.Skills(ctx, resolved, size, token)
	if err != nil {
		return nil, 0, "", err
	}
	count, err := s.store.CountSkills(ctx, resolved)
	if err != nil {
		return nil, 0, "", err
	}
	details, err := s.details(ctx, rows)
	return details, count, next, err
}

func (s *Library) Skill(ctx context.Context, id string) (model.SkillSnapshot, error) {
	return s.store.Skill(ctx, id)
}

func (s *Library) Detail(ctx context.Context, id string) (SkillDetails, error) {
	var result SkillDetails
	err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		var err error
		result, err = organizeSnapshot(tx, id)
		return err
	})
	return result, err
}

func (s *Library) details(ctx context.Context, rows []model.SkillSnapshot) ([]SkillDetails, error) {
	result := make([]SkillDetails, 0, len(rows))
	if len(rows) == 0 {
		return result, nil
	}

	ids := make([]string, 0, len(rows))
	var versions []string
	for _, row := range rows {
		ids = append(ids, string(row.ID))
		if row.DefaultVersionId != "" {
			versions = append(versions, row.DefaultVersionId)
		}
	}

	tags, err := s.store.Tags(ctx, ids)
	if err != nil {
		return nil, err
	}

	defaults, err := s.store.DefaultVersions(ctx, versions)
	if err != nil {
		return nil, err
	}

	byID := make(map[string]*model.SkillVersionSnapshot, len(defaults))
	for i := range defaults {
		byID[string(defaults[i].ID)] = &defaults[i]
	}

	for _, row := range rows {
		version := byID[row.DefaultVersionId]
		if version != nil && version.SkillId != string(row.ID) {
			version = nil
		}
		result = append(result, SkillDetails{
			Skill:   row,
			Tags:    tags[string(row.ID)],
			Default: version,
		})
	}
	return result, nil
}

func (s *Library) Facets(ctx context.Context) (repo.Facets, error) {
	return s.store.Facets(ctx)
}

type Metadata struct {
	Category     string
	Purpose      string
	Notes        string
	UpstreamName string
	UpstreamURL  string
	Tags         []string
}

type MetadataChange struct {
	SkillID    string
	Revision   string
	Category   *string
	Purpose    *string
	AddTags    []string
	RemoveTags []string
}

func normalizeTags(values []string) ([]string, error) {
	if len(values) > 100 {
		return nil, ErrInvalid
	}

	cleaned := make([]string, 0, len(values))
	for _, value := range values {
		tag := strings.TrimSpace(value)
		if tag == "" || utf8.RuneCountInString(tag) > 128 {
			return nil, ErrInvalid
		}

		cleaned = append(cleaned, tag)
	}
	slices.Sort(cleaned)
	return slices.Compact(cleaned), nil
}

func (s *Library) ReplaceMetadata(ctx context.Context, id string, input Metadata) (SkillDetails, error) {
	tags, err := normalizeTags(input.Tags)
	if err != nil {
		return SkillDetails{}, err
	}

	err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(id)
		if err != nil {
			return err
		}

		skill.Category, skill.Purpose = strings.TrimSpace(input.Category), strings.TrimSpace(input.Purpose)
		skill.Notes, skill.UpstreamName, skill.UpstreamUrl = input.Notes, strings.TrimSpace(input.UpstreamName), strings.TrimSpace(input.UpstreamURL)
		skill.UpdateTime = core.Now()
		if err := tx.UpdateSkill(skill, "category", "purpose", "notes", "upstreamName", "upstreamUrl", "updateTime"); err != nil {
			return err
		}
		return tx.ChangeTags(id, true, tags, nil)
	})
	if err != nil {
		return SkillDetails{}, err
	}
	return s.Detail(ctx, id)
}

func (s *Library) Organize(ctx context.Context, changes []MetadataChange) error {
	return s.store.Transaction(ctx, func(tx repo.LibraryTx) error { return organizeChanges(tx, changes) })
}

func organizeChanges(tx repo.LibraryTx, changes []MetadataChange) error {
	for _, change := range changes {
		if _, err := uuid.Parse(change.SkillID); err != nil {
			return ErrInvalid
		}

		skill, err := tx.Skill(change.SkillID)
		if err != nil {
			return err
		}

		if change.Revision != "" {
			current, err := organizeSnapshot(tx, change.SkillID)
			if err != nil {
				return err
			}
			if change.Revision != current.Revision {
				return ErrConflict
			}
		}

		fields := []string{"updateTime"}
		if change.Category != nil {
			skill.Category = strings.TrimSpace(*change.Category)
			if utf8.RuneCountInString(skill.Category) > 128 {
				return ErrInvalid
			}

			fields = append(fields, "category")
		}
		if change.Purpose != nil {
			skill.Purpose = strings.TrimSpace(*change.Purpose)
			if utf8.RuneCountInString(skill.Purpose) > 240 {
				return ErrInvalid
			}

			fields = append(fields, "purpose")
		}

		add, err := normalizeTags(change.AddTags)
		if err != nil {
			return err
		}

		remove, err := normalizeTags(change.RemoveTags)
		if err != nil {
			return err
		}

		skill.UpdateTime = core.Now()
		if err := tx.UpdateSkill(skill, fields...); err != nil {
			return err
		}

		if err := tx.ChangeTags(change.SkillID, false, add, remove); err != nil {
			return err
		}
	}
	return nil
}

func (s *Library) Versions(ctx context.Context, skill string, size int, token string) ([]model.SkillVersionSnapshot, string, error) {
	if _, err := s.store.Skill(ctx, skill); err != nil {
		return nil, "", err
	}
	return s.store.Versions(ctx, skill, size, token)
}

func (s *Library) Version(ctx context.Context, skill, id string) (model.SkillVersionSnapshot, error) {
	return s.store.Version(ctx, skill, id)
}

type SyncSkillNameResult struct {
	Details            SkillDetails
	LinkedDirectories  []string
	RenamedDirectories []string
	SkippedDirectories []string
}

func validateSkillName(name string) (string, error) {
	cleaned := strings.TrimSpace(name)
	if cleaned == "" || utf8.RuneCountInString(cleaned) > 128 {
		return "", ErrInvalid
	}
	if cleaned == "." || cleaned == ".." || strings.ContainsAny(cleaned, `/\`) {
		return "", ErrInvalid
	}
	return cleaned, nil
}

func (s *Library) SyncSkillName(ctx context.Context, skillID, name string, renameWorkspaces bool) (SyncSkillNameResult, error) {
	cleaned, err := validateSkillName(name)
	if err != nil {
		return SyncSkillNameResult{}, err
	}

	s.writes.Lock()
	defer s.writes.Unlock()

	var oldName string
	var matchedLinks []repo.WorkspaceLink
	err = s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(skillID)
		if err != nil {
			return err
		}

		conflict, err := tx.SkillNameConflict(cleaned, skillID)
		if err != nil {
			return err
		}
		if conflict {
			return ErrConflict
		}

		links, err := tx.WorkspaceLinks()
		if err != nil {
			return err
		}
		for _, link := range links {
			if link.SkillID == skillID {
				matchedLinks = append(matchedLinks, link)
			}
		}

		oldName = skill.Name
		if skill.Name == cleaned {
			return nil
		}

		skill.Name = cleaned
		skill.UpdateTime = core.Now()
		return tx.UpdateSkill(skill, "name", "updateTime")
	})
	if err != nil {
		return SyncSkillNameResult{}, err
	}

	result := SyncSkillNameResult{
		LinkedDirectories: make([]string, 0, len(matchedLinks)),
	}
	for _, link := range matchedLinks {
		result.LinkedDirectories = append(result.LinkedDirectories, link.Directory)
	}

	if renameWorkspaces && oldName != cleaned {
		for _, link := range matchedLinks {
			if filepath.Base(link.Directory) != oldName {
				result.SkippedDirectories = append(result.SkippedDirectories, link.Directory)
				continue
			}

			target := filepath.Join(filepath.Dir(link.Directory), cleaned)
			if target == link.Directory {
				continue
			}
			// Allow case-only renames on case-insensitive filesystems (e.g. macOS APFS).
			if !strings.EqualFold(oldName, cleaned) {
				if _, err := os.Stat(target); err == nil {
					result.SkippedDirectories = append(result.SkippedDirectories, link.Directory)
					continue
				}
			}
			if err := os.Rename(link.Directory, target); err != nil {
				result.SkippedDirectories = append(result.SkippedDirectories, link.Directory)
				continue
			}

			newLinkID, err := uuid.NewV7()
			if err != nil {
				_ = os.Rename(target, link.Directory)
				result.SkippedDirectories = append(result.SkippedDirectories, link.Directory)
				continue
			}

			updated := repo.WorkspaceLink{
				ID:         newLinkID.String(),
				Directory:  target,
				SkillID:    link.SkillID,
				BaseDigest: link.BaseDigest,
			}
			if err := s.store.PutWorkspaceLink(ctx, updated); err != nil {
				_ = os.Rename(target, link.Directory)
				result.SkippedDirectories = append(result.SkippedDirectories, link.Directory)
				continue
			}
			if err := s.store.DeleteWorkspaceLink(ctx, link.Directory); err != nil {
				_ = s.store.DeleteWorkspaceLink(ctx, target)
				_ = os.Rename(target, link.Directory)
				result.SkippedDirectories = append(result.SkippedDirectories, link.Directory)
				continue
			}
			result.RenamedDirectories = append(result.RenamedDirectories, target)
		}
	}

	details, err := s.Detail(ctx, skillID)
	if err != nil {
		return SyncSkillNameResult{}, err
	}
	result.Details = details
	return result, nil
}

func setDefault(tx repo.LibraryTx, skill model.SkillSnapshot, version model.SkillVersionSnapshot) error {
	skill.DefaultVersionId, skill.Description, skill.UpdateTime = string(version.ID), version.Description, core.Now()
	return tx.UpdateSkill(skill, "defaultVersionId", "description", "updateTime")
}

func (s *Library) SetDefault(ctx context.Context, skillID, versionID string) error {
	s.writes.Lock()
	defer s.writes.Unlock()
	return s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(skillID)
		if err != nil {
			return err
		}

		version, err := tx.Version(skillID, versionID)
		if err != nil {
			return err
		}
		return setDefault(tx, skill, version)
	})
}

func (s *Library) DeleteVersion(ctx context.Context, skillID, versionID string) error {
	s.writes.Lock()
	defer s.writes.Unlock()
	err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		skill, err := tx.Skill(skillID)
		if err != nil {
			return err
		}

		if skill.DefaultVersionId == versionID {
			return ErrConflict
		}

		version, err := tx.Version(skillID, versionID)
		if err != nil {
			return err
		}
		return tx.DeleteVersion(version)
	})
	if err == nil {
		_ = os.Remove(s.snapshotPath(versionID))
	}
	return err
}

func (s *Library) DeleteSkill(ctx context.Context, id string) error {
	return s.deleteSkills(ctx, []string{id})
}

func (s *Library) BatchDeleteSkills(ctx context.Context, ids []string) error {
	if len(ids) == 0 || len(ids) > 100 {
		return ErrInvalid
	}

	unique := make(map[uuid.UUID]struct{}, len(ids))
	skillIDs := make([]string, 0, len(ids))
	for _, id := range ids {
		parsed, err := uuid.Parse(id)
		if err != nil || len(id) != 36 {
			return ErrInvalid
		}

		if _, exists := unique[parsed]; exists {
			continue
		}

		unique[parsed] = struct{}{}
		skillIDs = append(skillIDs, parsed.String())
	}
	return s.deleteSkills(ctx, skillIDs)
}

func (s *Library) deleteSkills(ctx context.Context, ids []string) error {
	s.writes.Lock()
	defer s.writes.Unlock()
	var versions []string
	err := s.store.Transaction(ctx, func(tx repo.LibraryTx) error {
		for _, id := range ids {
			skill, err := tx.Skill(id)
			if err != nil {
				return err
			}

			removed, err := tx.DeleteSkill(skill)
			if err != nil {
				return err
			}

			versions = append(versions, removed...)
		}
		return nil
	})
	if err == nil {
		for _, id := range versions {
			_ = os.Remove(s.snapshotPath(id))
		}
	}
	return err
}

func (s *Library) snapshotPath(id string) string {
	return filepath.Join(s.snapshots, id+".zip")
}

func (s *Library) Available(version model.SkillVersionSnapshot) bool {
	info, err := os.Stat(s.snapshotPath(string(version.ID)))
	return err == nil && info.Mode().IsRegular()
}

func (s *Library) ReadArchive(version model.SkillVersionSnapshot) ([]byte, error) {
	if _, err := uuid.Parse(string(version.ID)); err != nil {
		return nil, repo.ErrNotFound
	}

	data, err := os.ReadFile(s.snapshotPath(string(version.ID)))
	if errors.Is(err, os.ErrNotExist) {
		return nil, repo.ErrNotFound
	}
	return data, err
}
