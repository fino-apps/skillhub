package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

const updateDefaultInterval = 24

// GitHubUpdateStatus combines the stored check with current saved versions.
type GitHubUpdateStatus struct {
	Entry model.GitHubUpdateEntrySnapshot
	GitHubUpdate
}

func (s *Library) UpdateSettings(ctx context.Context) (model.GitHubUpdateSettingsSnapshot, error) {
	settings, err := s.store.GitHubUpdateSettings(ctx)
	if errors.Is(err, repo.ErrNotFound) {
		return model.GitHubUpdateSettingsSnapshot{Enabled: true, IntervalHours: updateDefaultInterval}, nil
	}
	return settings, err
}

func (s *Library) SetUpdateSettings(ctx context.Context, settings model.GitHubUpdateSettingsSnapshot) error {
	if settings.IntervalHours != 1 && settings.IntervalHours != 24 && settings.IntervalHours != 168 {
		return ErrInvalid
	}
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	return s.store.PutGitHubUpdateSettings(ctx, settings)
}

func (s *Library) updateEntry(ctx context.Context, skill model.SkillSnapshot) (model.GitHubUpdateEntrySnapshot, error) {
	entry, err := s.store.GitHubUpdateEntry(ctx, string(skill.ID))
	if !errors.Is(err, repo.ErrNotFound) {
		return entry, err
	}
	entry = model.GitHubUpdateEntrySnapshot{ID: model.GitHubUpdateEntryID(skill.ID), Policy: "follow"}
	if skill.DefaultVersionId != "" {
		version, err := s.store.Version(ctx, string(skill.ID), skill.DefaultVersionId)
		if err != nil && !errors.Is(err, repo.ErrNotFound) {
			return entry, err
		}
		entry.SourceRef = version.SourceRef
		if CommitPattern.MatchString(strings.ToLower(entry.SourceRef)) {
			entry.SourceRef = strings.ToLower(entry.SourceRef)
		}
	}
	if err := s.store.PutGitHubUpdateEntry(ctx, entry); err != nil {
		return entry, err
	}
	return entry, nil
}

func (s *Library) SetUpdateEntry(ctx context.Context, skillID, policy, ref string) error {
	if policy != "follow" && policy != "off" && policy != "notify" && policy != "save" {
		return ErrInvalid
	}
	ref = strings.TrimSpace(ref)
	if CommitPattern.MatchString(strings.ToLower(ref)) {
		ref = strings.ToLower(ref)
	}
	if len(ref) > 200 || strings.HasPrefix(ref, "-") || strings.ContainsAny(ref, ": \t\r\n") {
		return ErrInvalid
	}
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		return err
	}
	if skill.RepositoryUrl == "" {
		return ErrInvalid
	}
	entry, err := s.updateEntry(ctx, skill)
	if err != nil {
		return err
	}
	if entry.SourceRef != ref {
		entry.CommitSha, entry.ContentDigest, entry.CheckError, entry.SaveError = "", "", "", ""
		entry.CheckedAt, entry.AttemptedAt = 0, 0
	}
	entry.Policy, entry.SourceRef = policy, ref
	return s.store.PutGitHubUpdateEntry(ctx, entry)
}

func (s *Library) UpdateStatus(ctx context.Context, skillID string) (GitHubUpdateStatus, error) {
	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		return GitHubUpdateStatus{}, err
	}
	if skill.RepositoryUrl == "" {
		return GitHubUpdateStatus{}, ErrInvalid
	}
	entry, err := s.updateEntry(ctx, skill)
	if err != nil {
		return GitHubUpdateStatus{}, err
	}
	result := GitHubUpdateStatus{Entry: entry, GitHubUpdate: GitHubUpdate{State: "unchecked"}}
	if entry.ContentDigest == "" || entry.RepositoryUrl != skill.RepositoryUrl || entry.RepositoryPath != skill.RepositoryPath || entry.CheckedRef != entry.SourceRef {
		return result, nil
	}
	var versions []model.SkillVersionSnapshot
	var token string
	for {
		page, next, err := s.Versions(ctx, skillID, 100, token)
		if err != nil {
			return result, err
		}
		versions = append(versions, page...)
		if next == "" {
			break
		}
		token = next
	}
	result.GitHubUpdate = classifyGitHubUpdate(entry.ContentDigest, skill.DefaultVersionId, versions, s.snapshotChecks())
	result.Commit, result.Digest = entry.CommitSha, entry.ContentDigest
	return result, nil
}

// CheckUpdates runs a manual check, which never saves versions automatically.
func (s *Library) CheckUpdates(ctx context.Context, skillID string) error {
	if skillID == "" {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case s.updateRequests <- struct{}{}:
		default: // A complete manual check is already queued.
		}
		return nil
	}
	s.updateChecks.Lock()
	defer s.updateChecks.Unlock()
	return s.checkUpdate(ctx, skillID, false)
}

func (s *Library) eachGitHubSkill(ctx context.Context, run func(string)) error {
	var token string
	for {
		rows, next, err := s.store.Skills(ctx, repo.SkillFilter{}, 100, token)
		if err != nil {
			return err
		}
		for _, skill := range rows {
			if err := ctx.Err(); err != nil {
				return err
			}
			if skill.RepositoryUrl != "" {
				run(string(skill.ID))
			}
		}
		if next == "" {
			return nil
		}
		token = next
	}
}

func (s *Library) checkUpdate(ctx context.Context, skillID string, automatic bool) error {
	s.updateMu.Lock()
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		s.updateMu.Unlock()
		return err
	}
	entry, err := s.updateEntry(ctx, skill)
	if err != nil {
		s.updateMu.Unlock()
		return err
	}
	settings, err := s.UpdateSettings(ctx)
	if err != nil {
		s.updateMu.Unlock()
		return err
	}
	enabled := entry.Policy == "notify" || entry.Policy == "save" || (entry.Policy == "follow" && settings.Enabled)
	interval := time.Duration(settings.IntervalHours) * time.Hour
	if entry.CheckError != "" || entry.SaveError != "" {
		interval = time.Hour
	}
	due := time.Since(time.Unix(entry.AttemptedAt, 0)) >= interval || (entry.CheckError == "" && entry.CheckedAt > 0 && (entry.RepositoryUrl != skill.RepositoryUrl || entry.RepositoryPath != skill.RepositoryPath || entry.CheckedRef != entry.SourceRef))
	if automatic && (!enabled || CommitPattern.MatchString(entry.SourceRef) || !due) {
		s.updateMu.Unlock()
		return nil
	}
	s.updateMu.Unlock()

	checkCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
	candidate, checkErr := s.CheckGitHubUpdate(checkCtx, skillID, entry.SourceRef)
	cancel()

	// Fetch the fixed candidate outside updateMu so a slow remote never blocks
	// status reads or policy changes for every Skill.
	var candidateDir string
	var cleanup func()
	var prepareErr error
	shouldPrepare := automatic && checkErr == nil && candidate.State == "available" &&
		(entry.Policy == "save" || (entry.Policy == "follow" && settings.Enabled && settings.AutoSave))
	if shouldPrepare {
		saveCtx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		var root, commit string
		root, commit, cleanup, prepareErr = Checkout(saveCtx, skill.RepositoryUrl, candidate.Commit, []string{skill.RepositoryPath}, false)
		if prepareErr == nil && commit != candidate.Commit {
			prepareErr = ErrConflict
		}
		if prepareErr == nil {
			candidateDir, prepareErr = Within(root, skill.RepositoryPath)
		}
		cancel()
		if cleanup != nil {
			defer cleanup()
		}
	}

	s.updateMu.Lock()
	defer s.updateMu.Unlock()
	currentSkill, err := s.Skill(ctx, skillID)
	if err != nil {
		return err
	}
	current, err := s.updateEntry(ctx, currentSkill)
	if err != nil {
		return err
	}
	if current.SourceRef != entry.SourceRef || currentSkill.RepositoryUrl != skill.RepositoryUrl || currentSkill.RepositoryPath != skill.RepositoryPath || current.Policy != entry.Policy {
		return ErrConflict
	}
	current.AttemptedAt = time.Now().Unix()
	if checkErr != nil {
		current.CheckError = checkErr.Error()
		if len(current.CheckError) > 1024 {
			current.CheckError = current.CheckError[:1024]
		}
		if err := s.store.PutGitHubUpdateEntry(ctx, current); err != nil {
			return err
		}
		return checkErr
	}
	if current.ContentDigest != candidate.Digest || current.RepositoryUrl != skill.RepositoryUrl || current.RepositoryPath != skill.RepositoryPath || current.CheckedRef != entry.SourceRef || candidate.State == "current" || candidate.State == "saved" {
		current.SaveError = ""
	}
	current.RepositoryUrl, current.RepositoryPath, current.CheckedRef = skill.RepositoryUrl, skill.RepositoryPath, entry.SourceRef
	current.CommitSha, current.ContentDigest, current.CheckedAt = candidate.Commit, candidate.Digest, current.AttemptedAt
	current.CheckError = ""
	settings, err = s.UpdateSettings(ctx)
	if err != nil {
		return err
	}
	if shouldPrepare && (current.Policy == "save" || (current.Policy == "follow" && settings.Enabled && settings.AutoSave)) {
		saveErr := prepareErr
		if saveErr == nil {
			source := Source{
				Kind: "github", Repository: skill.RepositoryUrl, Path: skill.RepositoryPath,
				Ref: entry.SourceRef, Commit: candidate.Commit, DeduplicateContent: true,
			}
			_, _, saveErr = s.saveDirectory(ctx, candidateDir, skillID, source, VersionInput{ExpectedDigest: candidate.Digest})
		}
		current.SaveError = ""
		if saveErr != nil {
			current.SaveError = saveErr.Error()
			if len(current.SaveError) > 1024 {
				current.SaveError = current.SaveError[:1024]
			}
		}
	}
	return s.store.PutGitHubUpdateEntry(ctx, current)
}

// RunGitHubUpdateChecks owns a single background loop for this Library.
func (s *Library) RunGitHubUpdateChecks(ctx context.Context) {
	run := func(automatic bool) {
		_ = s.eachGitHubSkill(ctx, func(id string) {
			s.updateChecks.Lock()
			defer s.updateChecks.Unlock()
			_ = s.checkUpdate(ctx, id, automatic)
		})
	}
	run(true)
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run(true)
		case <-s.updateRequests:
			run(false)
		}
	}
}
