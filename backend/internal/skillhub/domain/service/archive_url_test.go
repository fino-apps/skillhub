package service

import (
	"archive/zip"
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/stretchr/testify/require"
)

func buildTestSkillZip(t *testing.T, name, desc string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	f, err := zw.Create(name + "/SKILL.md")
	require.NoError(t, err)
	_, err = f.Write([]byte("---\nname: " + name + "\ndescription: " + desc + "\n---\n# " + name + "\n"))
	require.NoError(t, err)
	require.NoError(t, zw.Close())
	return buf.Bytes()
}

func TestValidateArchiveURL(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		ok   bool
	}{
		{"valid https", "https://example.com/skills/demo.zip", true},
		{"reject http", "http://example.com/skills/demo.zip", false},
		{"reject loopback ip", "https://127.0.0.1/demo.zip", false},
		{"reject private 10", "https://10.0.0.1/demo.zip", false},
		{"reject private 192", "https://192.168.1.10/demo.zip", false},
		{"reject link local", "https://169.254.169.254/latest/meta-data", false},
		{"reject userinfo", "https://user:pass@example.com/demo.zip", false},
		{"reject fragment", "https://example.com/demo.zip#frag", false},
		{"reject empty", "", false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := ValidateArchiveURL(tc.raw)
			if tc.ok {
				require.NoError(t, err)
			} else {
				require.Error(t, err)
			}
		})
	}
}

func TestArchiveURLPreviewAndUpdateCheck(t *testing.T) {
	zipData := buildTestSkillZip(t, "remote-zip-skill", "first version")
	etag := `"v1"`
	lastMod := "Mon, 01 Jan 2026 00:00:00 GMT"

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("If-None-Match") == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("ETag", etag)
		w.Header().Set("Last-Modified", lastMod)
		w.Header().Set("Content-Type", "application/zip")
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusOK)
			return
		}
		_, _ = w.Write(zipData)
	}))
	defer server.Close()

	lib := testSQLiteLibrary(t)
	ctx := context.Background()

	preview, err := lib.previewArchiveURL(ctx, server.URL+"/skill.zip", true)
	require.NoError(t, err)
	require.Equal(t, etag, preview.ETag)
	require.Equal(t, lastMod, preview.LastModified)
	require.Len(t, preview.Upload.Items, 1)
	require.Equal(t, "remote-zip-skill", preview.Upload.Items[0].Name)

	result, err := lib.CommitArchiveURL(ctx, preview.Upload.ID, preview.ArchiveURL, "", []string{preview.Upload.Items[0].Path}, ArchiveURLImportOptions{
		ETag:         preview.ETag,
		LastModified: preview.LastModified,
	})
	require.NoError(t, err)
	require.Equal(t, 1, result.Added)

	skills, _, err := lib.Skills(ctx, repo.SkillFilter{}, 10, "")
	require.NoError(t, err)
	require.Len(t, skills, 1)
	skillID := string(skills[0].Skill.ID)
	require.Equal(t, "zip_url", skills[0].Skill.ImportKind)
	require.Equal(t, server.URL+"/skill.zip", skills[0].Skill.ArchiveUrl)
	require.Equal(t, etag, skills[0].Skill.ArchiveEtag)

	// Same ETag -> 304 current.
	check, err := lib.checkArchiveURLUpdate(ctx, skillID, true)
	require.NoError(t, err)
	require.Equal(t, "current", check.State)

	// Updated ETag and content -> available.
	etag = `"v2"`
	zipData = buildTestSkillZip(t, "remote-zip-skill", "second version")
	check, err = lib.checkArchiveURLUpdate(ctx, skillID, true)
	require.NoError(t, err)
	require.Equal(t, "available", check.State)
	require.Equal(t, `"v2"`, check.ETag)
	require.NotNil(t, check.Upload)
	require.Len(t, check.Upload.Items, 1)

	// Commit update to existing skill -> must persist new ETag so next check returns 304 current.
	_, err = lib.CommitArchiveURL(ctx, check.Upload.ID, server.URL+"/skill.zip", skillID, []string{check.Upload.Items[0].Path}, ArchiveURLImportOptions{
		MakeDefault:  true,
		ETag:         check.ETag,
		LastModified: check.LastModified,
	})
	require.NoError(t, err)

	updated, err := lib.Skill(ctx, skillID)
	require.NoError(t, err)
	require.Equal(t, `"v2"`, updated.ArchiveEtag)

	check, err = lib.checkArchiveURLUpdate(ctx, skillID, true)
	require.NoError(t, err)
	require.Equal(t, "current", check.State)
	require.Equal(t, "远端未变化（HTTP 304）", check.Message)
}

func TestMatchArchiveCandidate(t *testing.T) {
	items := []Candidate{
		{Path: "skill-a", Manifest: Manifest{Name: "skill-a"}},
		{Path: "skill-b", Manifest: Manifest{Name: "skill-b"}},
	}

	got, err := matchArchiveCandidate(items, "skill-b", "other")
	require.NoError(t, err)
	require.Equal(t, "skill-b", got.Path)

	got, err = matchArchiveCandidate(items, "moved/skill-a", "skill-a")
	require.NoError(t, err)
	require.Equal(t, "skill-a", got.Path)

	_, err = matchArchiveCandidate(items, "unknown", "unknown")
	require.Error(t, err)
}
