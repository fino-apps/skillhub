package service

import (
	"context"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

type blockedScheduledUpdateStore struct {
	repo.Library
	queries atomic.Int32
	started chan struct{}
}

func (s *blockedScheduledUpdateStore) Skills(ctx context.Context, _ repo.SkillFilter, _ int, _ string) ([]model.SkillSnapshot, string, error) {
	if s.queries.Add(1) == 1 {
		close(s.started)
		<-ctx.Done()
		return nil, "", ctx.Err()
	}
	return nil, "", nil
}

func TestManualUpdateCheckRunsWhileScheduledCheckIsBlocked(t *testing.T) {
	store := &blockedScheduledUpdateStore{started: make(chan struct{})}
	library := NewLibrary(LibraryDeps{Store: store})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		library.RunGitHubUpdateChecks(ctx)
	}()
	defer func() {
		cancel()
		<-done
	}()

	select {
	case <-store.started:
	case <-time.After(time.Second):
		t.Fatal("scheduled check did not start")
	}

	require.NoError(t, library.CheckUpdates(ctx, ""))
	require.Eventually(t, func() bool {
		return library.ManualUpdateCheckStatus().State == "completed"
	}, time.Second, 10*time.Millisecond)
	require.Equal(t, ManualUpdateCheck{
		State: "completed",
		Ready: true,
	}, library.ManualUpdateCheckStatus())
}

func TestPartialCheckout(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Skipf("local Git server unavailable: %v", err)
	}
	address := listener.Addr().String()
	_, port, err := net.SplitHostPort(address)
	require.NoError(t, err)
	require.NoError(t, listener.Close())

	base := t.TempDir()
	repo := filepath.Join(base, "repo")
	require.NoError(t, os.Mkdir(repo, 0700))
	git := func(args ...string) string {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = repo
		out, err := cmd.CombinedOutput()
		require.NoError(t, err, string(out))
		return strings.TrimSpace(string(out))
	}
	git("init", "-q")
	git("config", "user.name", "Test")
	git("config", "user.email", "test@example.com")
	git("config", "uploadpack.allowFilter", "true")
	for path, content := range map[string]string{
		"SKILL.md":                   "---\nname: root\n---\n",
		"skills/a/SKILL.md":          "---\nname: a\n---\n",
		"skills/a/asset.txt":         "asset",
		"skills/b/SKILL.md":          "---\nname: b\n---\n",
		".claude/skills/a/SKILL.md":  "---\nname: a\n---\n",
		".claude/skills/a/asset.txt": "asset",
		"\"quoted/SKILL.md":          "---\nname: quoted\n---\n",
		"empty/readme.txt":           "no skill",
		"unrelated/large.txt":        strings.Repeat("unrelated", 10000),
	} {
		file := filepath.Join(repo, path)
		require.NoError(t, os.MkdirAll(filepath.Dir(file), 0700))
		require.NoError(t, os.WriteFile(file, []byte(content), 0600))
	}
	git("add", ".")
	git("commit", "-qm", "first")
	commit := git("rev-parse", "HEAD")
	require.NoError(t, os.WriteFile(filepath.Join(repo, "skills/a/asset.txt"), []byte("changed"), 0600))
	git("commit", "-qam", "second")

	daemon := exec.Command("git", "daemon", "--reuseaddr", "--export-all", "--base-path="+base, "--listen=127.0.0.1", "--port="+port, base)
	require.NoError(t, daemon.Start())
	t.Cleanup(func() {
		_ = daemon.Process.Kill()
		_ = daemon.Wait()
	})
	require.Eventually(t, func() bool {
		conn, err := net.DialTimeout("tcp", address, 100*time.Millisecond)
		if err != nil {
			return false
		}
		_ = conn.Close()
		return true
	}, 5*time.Second, 20*time.Millisecond)
	remote := "git://" + address + "/repo"

	root, gotCommit, cleanup, err := checkoutRepository(context.Background(), remote, commit, []string{"empty"}, true)
	require.NoError(t, err)
	defer cleanup()
	require.Equal(t, commit, gotCommit)
	preview, err := previewGitHubDirectory(root, "", gotCommit, false, true)
	require.NoError(t, err)
	require.Len(t, preview.Items, 5)
	_, err = os.Stat(filepath.Join(root, "skills/a/asset.txt"))
	require.True(t, os.IsNotExist(err))
	empty, err := previewGitHubDirectory(root, "empty", gotCommit, false, false)
	require.NoError(t, err)
	require.Empty(t, empty.Items)
	require.NoError(t, checkoutPaths(context.Background(), root, commit, []string{"skills/a"}))
	reused, err := os.ReadFile(filepath.Join(root, "skills/a/asset.txt"))
	require.NoError(t, err)
	require.Equal(t, "asset", string(reused))
	require.Error(t, checkoutPaths(context.Background(), root, strings.Repeat("0", 40), []string{"skills/b"}))
	require.NoError(t, checkoutPaths(context.Background(), root, commit, []string{"skills/b"}))
	_, err = os.Stat(filepath.Join(root, "skills/b/SKILL.md"))
	require.NoError(t, err)
	_, err = os.Stat(filepath.Join(root, "skills/a/asset.txt"))
	require.True(t, os.IsNotExist(err))

	selected, gotCommit, cleanupSelected, err := checkoutRepository(context.Background(), remote, commit, []string{"skills/a"}, false)
	require.NoError(t, err)
	defer cleanupSelected()
	require.Equal(t, commit, gotCommit)
	asset, err := os.ReadFile(filepath.Join(selected, "skills/a/asset.txt"))
	require.NoError(t, err)
	require.Equal(t, "asset", string(asset))
	_, err = os.Stat(filepath.Join(selected, "skills/b/SKILL.md"))
	require.True(t, os.IsNotExist(err))
	_, err = os.Stat(filepath.Join(selected, "unrelated/large.txt"))
	require.True(t, os.IsNotExist(err))

	quoted, _, cleanupQuoted, err := checkoutRepository(context.Background(), remote, commit, []string{`"quoted`}, false)
	require.NoError(t, err)
	defer cleanupQuoted()
	_, err = ReadManifest(filepath.Join(quoted, `"quoted`))
	require.NoError(t, err)

	t.Setenv("GIT_CONFIG_COUNT", "1")
	t.Setenv("GIT_CONFIG_KEY_0", "url.git://"+address+"/.insteadOf")
	t.Setenv("GIT_CONFIG_VALUE_0", "https://github.com/example/")
	library := testSQLiteLibrary(t)
	defer library.Close()
	const repository = "https://github.com/example/repo"
	nested, err := library.PreviewGitHub(context.Background(), Source{
		Repository: repository,
		Ref:        commit,
	}, false, true)
	require.NoError(t, err)
	trees := make(map[string]string)
	for _, item := range nested.Items {
		trees[item.Path] = item.TreeID
	}
	require.NotEmpty(t, trees["skills/a"])
	require.Equal(t, trees["skills/a"], trees[".claude/skills/a"])
	require.NotEqual(t, trees["skills/a"], trees["skills/b"])
	result, err := library.PreviewGitHub(context.Background(), Source{
		Repository: repository,
		Path:       "skills/a",
		Ref:        commit,
	}, false, false)
	require.NoError(t, err)
	require.Equal(t, commit, result.Commit)
	key := cacheKey(repository, commit)
	entry := library.gitCache.entries[key]
	require.NotNil(t, entry)
	imported, err := library.ImportDirectories(context.Background(), repository, "", commit, []string{"skills/a"}, Metadata{})
	require.NoError(t, err)
	require.Equal(t, 1, imported.Added)
	require.Same(t, entry, library.gitCache.entries[key])

	skillID, err := library.FindGitHubSkill(context.Background(), repository, "skills/a")
	require.NoError(t, err)
	detail, err := library.Detail(context.Background(), skillID)
	require.NoError(t, err)
	firstVersion := string(detail.Default.ID)
	check, err := library.CheckGitHubUpdate(context.Background(), skillID, "")
	require.NoError(t, err)
	require.Equal(t, "available", check.State)
	require.NotEqual(t, commit, check.Commit)
	require.NoError(t, library.CheckUpdates(context.Background(), skillID))
	status, err := library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "available", status.State)
	updated, err := library.CreateVersion(context.Background(), skillID, "", "", check.Commit, VersionInput{
		MakeDefault:    true,
		ExpectedDigest: check.Digest,
	})
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(repo, "unrelated/large.txt"), []byte("other directory"), 0600))
	git("commit", "-qam", "unrelated change")
	require.NoError(t, library.CheckUpdates(context.Background(), skillID))
	status, err = library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "current", status.State, "a repository-only change must not be reported")
	require.NoError(t, library.SetDefault(context.Background(), skillID, firstVersion))
	status, err = library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "saved", status.State, "status is recomputed even if the commit has not changed")
	require.Equal(t, string(updated.ID), status.MatchingVersion)
	require.NoError(t, library.SetUpdateEntry(context.Background(), skillID, "save", ""))
	require.NoError(t, os.WriteFile(filepath.Join(repo, "skills/a/asset.txt"), []byte("third version"), 0600))
	git("commit", "-qam", "skill change")
	// A manually requested full check must not honor the auto-save policy.
	require.NoError(t, library.CheckUpdates(context.Background(), ""))
	workerCtx, stopWorker := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		library.RunGitHubUpdateChecks(workerCtx)
		close(done)
	}()
	require.Eventually(t, func() bool {
		current, err := library.UpdateStatus(context.Background(), skillID)
		check := library.ManualUpdateCheckStatus()
		return err == nil && current.State == "available" && check.State == "completed" &&
			check.Total == 1 && check.Checked == 1 && check.Available == 1
	}, 5*time.Second, 50*time.Millisecond)
	stopWorker()
	<-done
	stored, err := library.store.GitHubUpdateEntry(context.Background(), skillID)
	require.NoError(t, err)
	stored.SaveError = "snapshot write failed"
	require.NoError(t, library.store.PutGitHubUpdateEntry(context.Background(), stored))
	require.NoError(t, library.CheckUpdates(context.Background(), skillID))
	status, err = library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "snapshot write failed", status.Entry.SaveError, "a manual check must not hide an unresolved save error")

	// A slow automatic save must not block checking another Skill.
	otherImport, err := library.ImportDirectories(context.Background(), repository, "", commit, []string{"skills/b"}, Metadata{})
	require.NoError(t, err)
	require.Equal(t, 1, otherImport.Added)
	otherID, err := library.FindGitHubSkill(context.Background(), repository, "skills/b")
	require.NoError(t, err)
	blockedCommit := git("rev-parse", "HEAD")

	// Pause the fetch that prepares an automatic save. Reads and policy changes
	// must still complete, and a changed policy must cancel that save.
	realGit, err := exec.LookPath("git")
	require.NoError(t, err)
	wrapperDir := t.TempDir()
	ready := filepath.Join(wrapperDir, "ready")
	release := filepath.Join(wrapperDir, "release")
	wrapper := `#!/bin/sh
case " $* " in
  *" fetch "*)
    case " $* " in
      *" $SKILLHUB_TEST_BLOCK_REF "*)
        touch "$SKILLHUB_TEST_READY"
        while [ ! -f "$SKILLHUB_TEST_RELEASE" ]; do sleep 0.02; done ;;
    esac ;;
esac
exec "$SKILLHUB_TEST_GIT" "$@"
`
	require.NoError(t, os.WriteFile(filepath.Join(wrapperDir, "git"), []byte(wrapper), 0700))
	t.Cleanup(func() {
		_ = os.WriteFile(release, nil, 0600)
	})
	oldPath := os.Getenv("PATH")
	t.Setenv("PATH", wrapperDir+string(os.PathListSeparator)+oldPath)
	t.Setenv("SKILLHUB_TEST_GIT", realGit)
	t.Setenv("SKILLHUB_TEST_BLOCK_REF", blockedCommit)
	t.Setenv("SKILLHUB_TEST_READY", ready)
	t.Setenv("SKILLHUB_TEST_RELEASE", release)
	stored, err = library.store.GitHubUpdateEntry(context.Background(), skillID)
	require.NoError(t, err)
	stored.AttemptedAt = 0
	require.NoError(t, library.store.PutGitHubUpdateEntry(context.Background(), stored))
	checkDone := make(chan error, 1)
	go func() {
		_, err := library.runUpdateCheck(context.Background(), skillID, true)
		checkDone <- err
	}()
	require.Eventually(t, func() bool {
		_, err := os.Stat(ready)
		return err == nil
	}, 5*time.Second, 20*time.Millisecond)
	otherCtx, cancelOther := context.WithTimeout(context.Background(), 4*time.Second)
	require.NoError(t, library.CheckUpdates(otherCtx, otherID), "another Skill should be checked independently")
	cancelOther()
	waitCtx, cancelWait := context.WithTimeout(context.Background(), 50*time.Millisecond)
	require.ErrorIs(t, library.CheckUpdates(waitCtx, skillID), context.DeadlineExceeded)
	cancelWait()
	readDone := make(chan error, 1)
	go func() {
		_, err := library.UpdateStatus(context.Background(), skillID)
		readDone <- err
	}()
	select {
	case err := <-readDone:
		require.NoError(t, err)
	case <-time.After(time.Second):
		t.Fatal("status read blocked while the candidate was fetched")
	}
	require.NoError(t, library.SetUpdateEntry(context.Background(), skillID, "notify", ""))
	require.NoError(t, os.WriteFile(release, nil, 0600))
	require.ErrorIs(t, <-checkDone, ErrConflict)
	t.Setenv("PATH", oldPath)
	status, err = library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "available", status.State)
	require.NoError(t, library.SetUpdateEntry(context.Background(), skillID, "save", ""))
	stored, err = library.store.GitHubUpdateEntry(context.Background(), skillID)
	require.NoError(t, err)
	stored.AttemptedAt = 0
	require.NoError(t, library.store.PutGitHubUpdateEntry(context.Background(), stored))
	_, err = library.checkUpdate(context.Background(), skillID, true)
	require.NoError(t, err)
	status, err = library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "saved", status.State)
	require.Empty(t, status.Entry.SaveError, "a successful automatic save clears the previous failure")
	detail, err = library.Detail(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, firstVersion, string(detail.Default.ID), "automatic saving must retain the default")

	moved := repo + ".offline"
	require.NoError(t, os.Rename(repo, moved))
	t.Cleanup(func() {
		_ = os.Rename(moved, repo)
	})
	require.Error(t, library.CheckUpdates(context.Background(), skillID))
	failed, err := library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, "saved", failed.State, "the last valid result survives a failed check")
	require.NotEmpty(t, failed.Entry.CheckError)
	require.NotZero(t, failed.Entry.CheckedAt)
	_, err = library.checkUpdate(context.Background(), skillID, true)
	require.NoError(t, err)
	stillFailed, err := library.UpdateStatus(context.Background(), skillID)
	require.NoError(t, err)
	require.Equal(t, failed.Entry.AttemptedAt, stillFailed.Entry.AttemptedAt, "automatic retries must be delayed")
	require.NoError(t, os.Rename(moved, repo))

	require.NoError(t, os.RemoveAll(entry.dir))
	imported, err = library.ImportDirectories(context.Background(), repository, "", commit, []string{"skills/a"}, Metadata{})
	require.NoError(t, err)
	require.Equal(t, 1, imported.Existing)
	require.NotContains(t, library.gitCache.entries, key)
}
