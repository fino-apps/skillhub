package service

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

func TestClassifyGitHubUpdate(t *testing.T) {
	version := func(id, digest string) model.SkillVersionSnapshot {
		return model.SkillVersionSnapshot{
			ID:            model.SkillVersionID(id),
			ContentDigest: digest,
		}
	}
	good := func(v model.SkillVersionSnapshot) bool { return v.ID != "broken" }
	for _, tc := range []struct {
		name      string
		digest    string
		defaultID string
		state     string
		matching  string
		versions  []model.SkillVersionSnapshot
	}{
		{"default matches", "a", "one", "current", "one", []model.SkillVersionSnapshot{version("one", "a")}},
		{"history matches", "b", "one", "saved", "two", []model.SkillVersionSnapshot{version("one", "a"), version("two", "b")}},
		{"new content", "b", "one", "available", "", []model.SkillVersionSnapshot{version("one", "a")}},
		{"missing default", "b", "one", "unknown", "", []model.SkillVersionSnapshot{version("two", "b")}},
		{"missing historical digest", "b", "one", "unknown", "", []model.SkillVersionSnapshot{version("one", "a"), version("two", "")}},
		{"damaged snapshot", "b", "one", "unknown", "", []model.SkillVersionSnapshot{version("one", "a"), version("broken", "b")}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := classifyGitHubUpdate(tc.digest, tc.defaultID, tc.versions, good)
			require.Equal(t, tc.state, got.State)
			require.Equal(t, tc.matching, got.MatchingVersion)
		})
	}
}

func TestGitHubUpdateSettingsAndPolicy(t *testing.T) {
	ctx := t.Context()
	library := testSQLiteLibrary(t)
	settings, err := library.UpdateSettings(ctx)
	require.NoError(t, err)
	require.False(t, settings.Enabled)
	require.EqualValues(t, 24, settings.IntervalHours)
	require.ErrorIs(t, library.SetUpdateSettings(ctx, model.GitHubUpdateSettingsSnapshot{IntervalHours: 3}), ErrInvalid)
	require.NoError(t, library.SetUpdateSettings(ctx, model.GitHubUpdateSettingsSnapshot{
		Enabled:       true,
		IntervalHours: 168,
		AutoSave:      true,
	}))
	settings, err = library.UpdateSettings(ctx)
	require.NoError(t, err)
	require.True(t, settings.Enabled)
	require.EqualValues(t, 168, settings.IntervalHours)
	require.True(t, settings.AutoSave)

	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	version, _, err := library.saveDirectory(ctx, dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
		Ref:        "release",
	}, VersionInput{})
	require.NoError(t, err)
	status, err := library.UpdateStatus(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "follow", status.Entry.Policy)
	require.Equal(t, "release", status.Entry.SourceRef)
	require.Equal(t, "unchecked", status.State)
	require.ErrorIs(t, library.SetUpdateEntry(ctx, version.SkillId, "invalid", "main"), ErrInvalid)
	require.NoError(t, library.SetUpdateEntry(ctx, version.SkillId, "notify", "main"))
	status, err = library.UpdateStatus(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "notify", status.Entry.Policy)
	require.Equal(t, "main", status.Entry.SourceRef)
	require.NoError(t, library.SetUpdateEntry(ctx, version.SkillId, "notify", strings.Repeat("A", 40)))
	status, err = library.UpdateStatus(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, strings.Repeat("a", 40), status.Entry.SourceRef)
}

func TestSaveUpdateReusesContentAcrossCommits(t *testing.T) {
	ctx := t.Context()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	first, created, err := library.saveDirectory(ctx, dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
		Commit:     strings.Repeat("a", 40),
	}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)
	reused, created, err := library.saveDirectory(ctx, dir, first.SkillId, Source{
		Kind:               "github",
		Commit:             strings.Repeat("b", 40),
		DeduplicateContent: true,
	}, VersionInput{})
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, first.ID, reused.ID)
	require.NoError(t, os.WriteFile(library.snapshotPath(string(first.ID)), []byte("corrupt"), 0600))
	reused, created, err = library.saveDirectory(ctx, dir, first.SkillId, Source{
		Kind:               "github",
		Commit:             strings.Repeat("b", 40),
		DeduplicateContent: true,
	}, VersionInput{})
	require.NoError(t, err)
	require.False(t, created)
	require.Equal(t, first.ID, reused.ID)
	require.True(t, library.usableSnapshot(reused))
}

func TestGitHubUpdatePolicyBackupRestore(t *testing.T) {
	ctx := t.Context()
	source := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	version, _, err := source.saveDirectory(ctx, dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
	}, VersionInput{})
	require.NoError(t, err)
	require.NoError(t, source.SetUpdateEntry(ctx, version.SkillId, "save", "release"))
	backup, err := source.ExportBackup(ctx, true)
	require.NoError(t, err)
	target := testSQLiteLibrary(t)
	preview, err := target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, nil)
	require.NoError(t, err)
	status, err := target.UpdateStatus(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "save", status.Entry.Policy)
	require.Equal(t, "release", status.Entry.SourceRef)
	require.NoError(t, target.SetUpdateEntry(ctx, version.SkillId, "off", "main"))
	preview, err = target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, []BackupChoice{{
		SkillID:  version.SkillId,
		Action:   "merge",
		TargetID: version.SkillId,
	}})
	require.NoError(t, err)
	status, err = target.UpdateStatus(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "off", status.Entry.Policy)
	require.Equal(t, "main", status.Entry.SourceRef)
	preview, err = target.PreviewBackupImport(ctx, backup)
	require.NoError(t, err)
	_, err = target.CommitBackupImport(ctx, preview.UploadID, []BackupChoice{{
		SkillID: version.SkillId,
		Action:  "add",
	}})
	require.NoError(t, err)
	rows, _, err := target.Skills(ctx, repo.SkillFilter{}, 100, "")
	require.NoError(t, err)
	require.Len(t, rows, 2)
	for _, row := range rows {
		if string(row.Skill.ID) == version.SkillId {
			continue
		}
		status, err = target.UpdateStatus(ctx, string(row.Skill.ID))
		require.NoError(t, err)
		require.Equal(t, "save", status.Entry.Policy)
		require.Equal(t, "release", status.Entry.SourceRef)
	}
}

func TestGitHubTrackedRefAndResolvedSaveError(t *testing.T) {
	ctx := t.Context()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	manifest := filepath.Join(dir, "SKILL.md")
	require.NoError(t, os.WriteFile(manifest, []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	first, _, err := library.saveDirectory(ctx, dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
		Ref:        "release",
	}, VersionInput{})
	require.NoError(t, err)
	entry, err := library.store.GitHubUpdateEntry(ctx, first.SkillId)
	require.NoError(t, err, "tracking settings are stored at import, before the first status read")
	require.Equal(t, "release", entry.SourceRef)

	require.NoError(t, os.WriteFile(filepath.Join(dir, "extra"), []byte("new"), 0600))
	second, _, err := library.saveDirectory(ctx, dir, first.SkillId, Source{
		Kind:   "github",
		Ref:    "other",
		Commit: strings.Repeat("a", 40),
	}, VersionInput{MakeDefault: true})
	require.NoError(t, err)
	entry.RepositoryUrl = "https://github.com/example/repo"
	entry.CheckedRef = "release"
	entry.ContentDigest = first.ContentDigest
	entry.SaveError = "previous save failed"
	require.NoError(t, library.store.PutGitHubUpdateEntry(ctx, entry))
	status, err := library.UpdateStatus(ctx, first.SkillId)
	require.NoError(t, err)
	require.Equal(t, "release", status.Entry.SourceRef)
	require.Equal(t, "saved", status.State)
	require.Equal(t, string(first.ID), status.MatchingVersion)
	require.NotEqual(t, first.ID, second.ID)
	require.Empty(t, status.Entry.SaveError)
	entry, err = library.store.GitHubUpdateEntry(ctx, first.SkillId)
	require.NoError(t, err)
	require.Empty(t, entry.SaveError, "a manually saved candidate resolves the persisted error")
}

func TestLegacyBackupFreezesGitHubTrackedRef(t *testing.T) {
	ctx := t.Context()
	source := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	version, _, err := source.saveDirectory(ctx, dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
		Ref:        "release",
	}, VersionInput{})
	require.NoError(t, err)
	data, err := source.ExportBackup(ctx, true)
	require.NoError(t, err)
	backup, err := parseBackup(data)
	require.NoError(t, err)
	backup.GitHubUpdatePolicies = nil // Backups predating update settings.
	target := testSQLiteLibrary(t)
	_, err = target.applyBackup(ctx, backup, nil)
	require.NoError(t, err)
	entry, err := target.store.GitHubUpdateEntry(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "follow", entry.Policy)
	require.Equal(t, "release", entry.SourceRef)
}

func TestHasUpdateFilter(t *testing.T) {
	ctx := t.Context()
	library := testSQLiteLibrary(t)

	importSkill := func(name, repoURL, digest, checkErr string) string {
		dir := t.TempDir()
		require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: "+name+"\ndescription: Sample\n---\n"), 0600))
		version, _, err := library.saveDirectory(ctx, dir, "", Source{
			Kind:       "github",
			Repository: repoURL,
			Ref:        "main",
		}, VersionInput{})
		require.NoError(t, err)

		entry, err := library.store.GitHubUpdateEntry(ctx, version.SkillId)
		require.NoError(t, err)
		entry.RepositoryUrl = repoURL
		entry.CheckedRef = "main"
		entry.CommitSha = strings.Repeat("b", 40)
		entry.ContentDigest = digest
		if digest == "" {
			entry.ContentDigest = version.ContentDigest
		}
		entry.CheckError = checkErr
		require.NoError(t, library.store.PutGitHubUpdateEntry(ctx, entry))
		return version.SkillId
	}

	availableID := importSkill("available-skill", "https://github.com/example/available", "new-digest", "")
	_ = importSkill("current-skill", "https://github.com/example/current", "", "")
	_ = importSkill("error-skill", "https://github.com/example/error", "err-digest", "network error")

	candidates, err := library.store.GitHubUpdateCandidateIDs(ctx)
	require.NoError(t, err)
	require.Equal(t, []string{availableID}, candidates)

	filter := repo.SkillFilter{
		HasUpdate: true,
	}

	count, err := library.CountSkills(ctx, filter)
	require.NoError(t, err)
	require.Equal(t, int64(1), count)

	items, next, err := library.Skills(ctx, filter, 30, "")
	require.NoError(t, err)
	require.Empty(t, next)
	require.Len(t, items, 1)
	require.Equal(t, availableID, string(items[0].Skill.ID))

	items, total, next, err := library.SkillsWithCount(ctx, filter, 30, "")
	require.NoError(t, err)
	require.Equal(t, int64(1), total)
	require.Empty(t, next)
	require.Len(t, items, 1)
	require.Equal(t, availableID, string(items[0].Skill.ID))

	ids, pending, err := library.manualUpdateIDs(ctx, filter)
	require.NoError(t, err)
	require.Len(t, ids, 3)
	require.Equal(t, int32(1), pending)
	require.Equal(t, availableID, ids[0])

	filter.Keyword = "current-skill"
	ids, pending, err = library.manualUpdateIDs(ctx, filter)
	require.NoError(t, err)
	require.Len(t, ids, 3)
	require.Zero(t, pending)

	// Two Skills are due, but only one has an available update.
	require.NoError(t, library.SetUpdateSettings(ctx, model.GitHubUpdateSettingsSnapshot{
		Enabled:       true,
		IntervalHours: 24,
	}))
	for _, id := range ids {
		if id == availableID {
			continue
		}

		entry, err := library.store.GitHubUpdateEntry(ctx, id)
		require.NoError(t, err)
		if entry.CheckError != "" {
			entry.AttemptedAt = time.Now().Unix()
			require.NoError(t, library.store.PutGitHubUpdateEntry(ctx, entry))
		}
	}

	library.updateSlots = make(chan struct{})
	worker, cancel := context.WithCancel(ctx)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		library.runAutoUpdateCheck(worker)
	}()
	require.Eventually(t, func() bool {
		status := library.AutoUpdateCheckStatus()
		return status.Total == 2 && status.PendingTotal == 1
	}, time.Second, 10*time.Millisecond)
	cancel()
	<-done
	require.Zero(t, library.AutoUpdateCheckStatus().Total)
	require.Equal(t, uint32(1), library.AutoUpdateCheckStatus().Revision)

	t.Run("pending set changes between pages", func(t *testing.T) {
		secondID := importSkill("another-skill", "https://github.com/example/another", "another-digest", "")
		pendingFilter := repo.SkillFilter{HasUpdate: true}
		first, token, err := library.Skills(ctx, pendingFilter, 1, "")
		require.NoError(t, err)
		require.Len(t, first, 1)
		require.NotEmpty(t, token)

		entry, err := library.store.GitHubUpdateEntry(ctx, string(first[0].Skill.ID))
		require.NoError(t, err)
		entry.CheckError = "network error"
		require.NoError(t, library.store.PutGitHubUpdateEntry(ctx, entry))

		rest, next, err := library.Skills(ctx, pendingFilter, 1, token)
		require.NoError(t, err)
		require.Empty(t, next)
		require.Len(t, rest, 1)
		require.ElementsMatch(t, []string{availableID, secondID}, []string{string(first[0].Skill.ID), string(rest[0].Skill.ID)})

		_, _, err = library.Skills(ctx, repo.SkillFilter{}, 1, token)
		require.ErrorIs(t, err, repo.ErrPageToken)
	})
}

func TestSingleUpdateCheckContinuesAfterRequestCancellation(t *testing.T) {
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	version, _, err := library.saveDirectory(t.Context(), dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
	}, VersionInput{})
	require.NoError(t, err)
	entry, err := library.store.GitHubUpdateEntry(t.Context(), version.SkillId)
	require.NoError(t, err)
	entry.SourceRef = "-invalid"
	require.NoError(t, library.store.PutGitHubUpdateEntry(t.Context(), entry))

	library.updateSlots <- struct{}{}
	library.updateSlots <- struct{}{}
	ctx, cancel := context.WithCancel(t.Context())
	require.NoError(t, library.StartUpdateCheck(ctx, version.SkillId))
	cancel()
	running, _ := library.UpdateTask(version.SkillId)
	require.True(t, running)
	require.NoError(t, library.StartUpdateCheck(t.Context(), version.SkillId))
	<-library.updateSlots
	require.Eventually(t, func() bool {
		running, _ := library.UpdateTask(version.SkillId)
		return !running
	}, 5*time.Second, 10*time.Millisecond)
	_, taskError := library.UpdateTask(version.SkillId)
	require.Contains(t, taskError, "无效")
	<-library.updateSlots
}

func TestUpdateCheckTimeoutIncludesQueue(t *testing.T) {
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	version, _, err := library.saveDirectory(t.Context(), dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/example/repo",
	}, VersionInput{})
	require.NoError(t, err)
	entry, err := library.store.GitHubUpdateEntry(t.Context(), version.SkillId)
	require.NoError(t, err)
	entry.CheckedAt = 1234567890
	require.NoError(t, library.store.PutGitHubUpdateEntry(t.Context(), entry))

	library.updateSlots <- struct{}{}
	library.updateSlots <- struct{}{}
	_, err = library.runTimedUpdateCheck(t.Context(), version.SkillId, false, 50*time.Millisecond)
	require.ErrorIs(t, err, context.DeadlineExceeded)
	status, err := library.UpdateStatus(t.Context(), version.SkillId)
	require.NoError(t, err)
	require.Equal(t, int64(1234567890), status.Entry.CheckedAt)
	require.Equal(t, "检查超时，请稍后重试", status.Entry.CheckError)
	<-library.updateSlots
	<-library.updateSlots
}

func TestUpdateTaskTracksSharedCheck(t *testing.T) {
	library := NewLibrary(LibraryDeps{})
	library.updateSlots <- struct{}{}
	library.updateSlots <- struct{}{}
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() {
		_, err := library.runUpdateCheck(ctx, "skill", true)
		done <- err
	}()
	require.Eventually(t, func() bool {
		running, _ := library.UpdateTask("skill")
		return running
	}, time.Second, 10*time.Millisecond)
	cancel()
	require.ErrorIs(t, <-done, context.Canceled)
	running, _ := library.UpdateTask("skill")
	require.False(t, running)
}
