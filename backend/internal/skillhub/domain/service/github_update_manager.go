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

type ManualUpdateCheck struct {
	State     string
	Ready     bool
	Total     int32
	Checked   int32
	Available int32
	Failed    int32
}

func (s *Library) UpdateSettings(ctx context.Context) (model.GitHubUpdateSettingsSnapshot, error) {
	settings, err := s.store.GitHubUpdateSettings(ctx)
	if errors.Is(err, repo.ErrNotFound) {
		return model.GitHubUpdateSettingsSnapshot{
			Enabled:       true,
			IntervalHours: updateDefaultInterval,
		}, nil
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

	entry = model.GitHubUpdateEntrySnapshot{
		ID:     model.GitHubUpdateEntryID(skill.ID),
		Policy: "follow",
	}
	if skill.DefaultVersionId != "" {
		version, err := s.store.Version(ctx, string(skill.ID), skill.DefaultVersionId)
		if err != nil && !errors.Is(err, repo.ErrNotFound) {
			return entry, err
		}

		entry.SourceRef = normalizeUpdateRef(version.SourceRef)
	}
	if err := s.store.PutGitHubUpdateEntry(ctx, entry); err != nil {
		return entry, err
	}
	return entry, nil
}

func normalizeUpdateRef(ref string) string {
	ref = strings.TrimSpace(ref)
	if CommitPattern.MatchString(strings.ToLower(ref)) {
		return strings.ToLower(ref)
	}
	return ref
}

func (s *Library) SetUpdateEntry(ctx context.Context, skillID, policy, ref string) error {
	if policy != "follow" && policy != "off" && policy != "notify" && policy != "save" {
		return ErrInvalid
	}

	ref = normalizeUpdateRef(ref)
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

	result := GitHubUpdateStatus{
		Entry:        entry,
		GitHubUpdate: GitHubUpdate{State: "unchecked"},
	}
	if entry.ContentDigest == "" || entry.RepositoryUrl != skill.RepositoryUrl ||
		entry.RepositoryPath != skill.RepositoryPath || entry.CheckedRef != entry.SourceRef {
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
	if entry.SaveError != "" && (result.State == "current" || result.State == "saved") {
		entry.SaveError = ""
		if err := s.store.PutGitHubUpdateEntry(ctx, entry); err != nil {
			return result, err
		}

		result.Entry = entry
	}
	result.Commit, result.Digest = entry.CommitSha, entry.ContentDigest
	return result, nil
}

// CheckUpdates runs a manual check, which never saves versions automatically.
func (s *Library) CheckUpdates(ctx context.Context, skillID string) error {
	if skillID == "" {
		if err := ctx.Err(); err != nil {
			return err
		}

		s.updateChecksMu.Lock()
		defer s.updateChecksMu.Unlock()
		if s.manualCheck.State != "queued" && s.manualCheck.State != "running" {
			s.manualCheck = ManualUpdateCheck{State: "queued"}
			s.updateRequests <- struct{}{}
		}
		return nil
	}
	_, err := s.runUpdateCheck(ctx, skillID, false)
	return err
}

func (s *Library) ManualUpdateCheckStatus() ManualUpdateCheck {
	s.updateChecksMu.Lock()
	defer s.updateChecksMu.Unlock()
	return s.manualCheck
}

func (s *Library) setManualUpdateCheck(status ManualUpdateCheck) {
	s.updateChecksMu.Lock()
	defer s.updateChecksMu.Unlock()
	s.manualCheck = status
}

// runUpdateCheck serializes checks of one Skill and caps concurrent Git work.
// Both waits honor cancellation, including when another Skill is being checked.
func (s *Library) runUpdateCheck(ctx context.Context, skillID string, automatic bool) (bool, error) {
	for {
		s.updateChecksMu.Lock()
		if done := s.updateInFlight[skillID]; done != nil {
			s.updateChecksMu.Unlock()
			select {
			case <-ctx.Done():
				return false, ctx.Err()
			case <-done:
				continue
			}
		}
		done := make(chan struct{})
		s.updateInFlight[skillID] = done
		s.updateChecksMu.Unlock()
		defer func() {
			s.updateChecksMu.Lock()
			delete(s.updateInFlight, skillID)
			close(done)
			s.updateChecksMu.Unlock()
		}()
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case s.updateSlots <- struct{}{}:
			defer func() {
				<-s.updateSlots
			}()
			return s.checkUpdate(ctx, skillID, automatic)
		}
	}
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

func (s *Library) checkUpdate(ctx context.Context, skillID string, automatic bool) (bool, error) {
	s.updateMu.Lock()
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		s.updateMu.Unlock()
		return false, err
	}

	entry, err := s.updateEntry(ctx, skill)
	if err != nil {
		s.updateMu.Unlock()
		return false, err
	}

	settings, err := s.UpdateSettings(ctx)
	if err != nil {
		s.updateMu.Unlock()
		return false, err
	}

	enabled := entry.Policy == "notify" || entry.Policy == "save" || (entry.Policy == "follow" && settings.Enabled)
	interval := time.Duration(settings.IntervalHours) * time.Hour
	if entry.CheckError != "" || entry.SaveError != "" {
		interval = time.Hour
	}
	due := time.Since(time.Unix(entry.AttemptedAt, 0)) >= interval ||
		(entry.CheckError == "" && entry.CheckedAt > 0 &&
			(entry.RepositoryUrl != skill.RepositoryUrl || entry.RepositoryPath != skill.RepositoryPath || entry.CheckedRef != entry.SourceRef))
	if automatic && (!enabled || CommitPattern.MatchString(entry.SourceRef) || !due) {
		s.updateMu.Unlock()
		return false, nil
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
		root, commit, cleanup, prepareErr = s.checkoutGitHub(saveCtx, skill.RepositoryUrl, candidate.Commit, []string{skill.RepositoryPath}, false)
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
		return false, err
	}

	current, err := s.updateEntry(ctx, currentSkill)
	if err != nil {
		return false, err
	}

	if current.SourceRef != entry.SourceRef || currentSkill.RepositoryUrl != skill.RepositoryUrl ||
		currentSkill.RepositoryPath != skill.RepositoryPath || current.Policy != entry.Policy {
		return false, ErrConflict
	}

	current.AttemptedAt = time.Now().Unix()
	if checkErr != nil {
		current.CheckError = checkErr.Error()
		if len(current.CheckError) > 1024 {
			current.CheckError = current.CheckError[:1024]
		}
		if err := s.store.PutGitHubUpdateEntry(ctx, current); err != nil {
			return false, err
		}
		return false, checkErr
	}

	if current.ContentDigest != candidate.Digest || current.RepositoryUrl != skill.RepositoryUrl ||
		current.RepositoryPath != skill.RepositoryPath || current.CheckedRef != entry.SourceRef ||
		candidate.State == "current" || candidate.State == "saved" {
		current.SaveError = ""
	}
	current.RepositoryUrl, current.RepositoryPath, current.CheckedRef = skill.RepositoryUrl, skill.RepositoryPath, entry.SourceRef
	current.CommitSha, current.ContentDigest, current.CheckedAt = candidate.Commit, candidate.Digest, current.AttemptedAt
	current.CheckError = ""
	settings, err = s.UpdateSettings(ctx)
	if err != nil {
		return false, err
	}

	if shouldPrepare && (current.Policy == "save" || (current.Policy == "follow" && settings.Enabled && settings.AutoSave)) {
		saveErr := prepareErr
		if saveErr == nil {
			source := Source{
				Kind:               "github",
				Repository:         skill.RepositoryUrl,
				Path:               skill.RepositoryPath,
				Ref:                entry.SourceRef,
				Commit:             candidate.Commit,
				DeduplicateContent: true,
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
	err = s.store.PutGitHubUpdateEntry(ctx, current)
	return err == nil && candidate.State == "available", err
}

func (s *Library) runManualUpdateCheck(ctx context.Context) {
	status := ManualUpdateCheck{State: "running"}
	s.setManualUpdateCheck(status)

	var ids []string
	err := s.eachGitHubSkill(ctx, func(id string) {
		ids = append(ids, id)
	})
	if err != nil {
		status.State = "failed"
		s.setManualUpdateCheck(status)
		return
	}

	status.Ready, status.Total = true, int32(len(ids))
	s.setManualUpdateCheck(status)
	for _, id := range ids {
		if ctx.Err() != nil {
			break
		}

		available, err := s.runUpdateCheck(ctx, id, false)
		status.Checked++
		if err != nil {
			status.Failed++
		} else if available {
			status.Available++
		}
		s.setManualUpdateCheck(status)
	}

	status.State = "completed"
	if status.Failed > 0 || status.Checked < status.Total {
		status.State = "failed"
	}
	s.setManualUpdateCheck(status)
}

// RunGitHubUpdateChecks runs manual and scheduled checks independently.
// Both use the same per-Skill lock and Git concurrency limit.
func (s *Library) RunGitHubUpdateChecks(ctx context.Context) {
	manualDone := make(chan struct{})
	go func() {
		defer close(manualDone)
		for {
			select {
			case <-ctx.Done():
				return
			case <-s.updateRequests:
				s.runManualUpdateCheck(ctx)
			}
		}
	}()
	defer func() {
		<-manualDone
	}()

	run := func() {
		_ = s.eachGitHubSkill(ctx, func(id string) {
			_, _ = s.runUpdateCheck(ctx, id, true)
		})
	}

	run()
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}
