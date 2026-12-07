package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/pagination"
	"github.com/stretchr/testify/require"
)

func testSQLiteLibrary(t *testing.T) *Library {
	t.Helper()
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "library.db"),
	})
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, provider.Close())
	})
	require.NoError(t, provider.NewSession(ctx).AutoMigrate(&sqlite.Skill{}, &sqlite.SkillTag{}, &sqlite.SkillVersion{}, &sqlite.SkillSourceAlias{}, &sqlite.WorkspaceLink{}, &sqlite.GitHubUpdateSettings{}, &sqlite.GitHubUpdateEntry{}, &sqlite.McpAccessSettings{}))
	codec, err := pagination.NewCursorCodec([]byte("0123456789abcdef0123456789abcdef"))
	require.NoError(t, err)
	store := repo.NewLibrary(repo.LibraryDeps{
		DB:             provider,
		PageTokenCodec: codec,
	})
	return NewLibrary(LibraryDeps{
		Store:       store,
		SnapshotDir: t.TempDir(),
		UploadDir:   t.TempDir(),
	})
}

func TestImportMetadataAppliesOnlyToNewSkill(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)

	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: Sample\n---\n"), 0600))
	source := Source{
		Kind:       "github",
		Repository: "https://github.com/openai/skills",
		InitialMetadata: Metadata{
			Category: "github.com/openai",
			Tags:     []string{"docs"},
		},
	}
	version, created, err := library.saveDirectory(ctx, dir, "", source, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)

	source.InitialMetadata = Metadata{
		Category: "Other",
		Tags:     []string{"other"},
	}
	_, created, err = library.saveDirectory(ctx, dir, "", source, VersionInput{})
	require.NoError(t, err)
	require.False(t, created)

	details, err := library.Detail(ctx, version.SkillId)
	require.NoError(t, err)
	require.Equal(t, "github.com/openai", details.Skill.Category)
	require.Equal(t, source.Repository, details.Skill.UpstreamUrl)
	require.Equal(t, []string{"docs"}, details.Tags)
}

func TestArchiveImportSavesMetadataOnCreation(t *testing.T) {
	for _, tc := range []struct {
		kind            string
		directoryUpload bool
	}{
		{kind: "zip"},
		{
			kind:            "directory_upload",
			directoryUpload: true,
		},
	} {
		t.Run(tc.kind, func(t *testing.T) {
			testArchiveImport(t, tc.kind, tc.directoryUpload)
		})
	}
}

func testArchiveImport(t *testing.T, kind string, directoryUpload bool) {
	t.Helper()
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))
	archive, _, err := Archive(dir)
	require.NoError(t, err)
	upload, err := library.StageArchive(archive)
	require.NoError(t, err)
	require.Len(t, upload.Items, 1)
	paths := []string{upload.Items[0].Path}

	metadata := Metadata{
		Category:     " Docs ",
		Purpose:      " Summarize ",
		Notes:        "Notes",
		UpstreamName: " Team library ",
		UpstreamURL:  "https://example.com/skill",
		Tags:         []string{"docs", "docs"},
	}
	result, err := library.ImportArchive(ctx, upload.ID, "", paths, ArchiveImportOptions{
		DirectoryUpload: directoryUpload,
		Metadata:        metadata,
	})
	require.NoError(t, err)
	require.Empty(t, result.Failures)
	require.Equal(t, 1, result.Added)

	retry, err := library.ImportArchive(ctx, upload.ID, "", paths, ArchiveImportOptions{
		DirectoryUpload: !directoryUpload,
		Metadata: Metadata{
			Category:     "Other",
			UpstreamName: "Other source",
		},
	})
	require.NoError(t, err)
	require.Equal(t, 1, retry.Existing)

	skills, _, err := library.Skills(ctx, domainrepo.SkillFilter{}, 10, "")
	require.NoError(t, err)
	require.Len(t, skills, 1)
	require.Equal(t, kind, skills[0].Skill.ImportKind)
	require.Equal(t, "Docs", skills[0].Skill.Category)
	require.Equal(t, "Summarize", skills[0].Skill.Purpose)
	require.Equal(t, metadata.Notes, skills[0].Skill.Notes)
	require.Equal(t, "Team library", skills[0].Skill.UpstreamName)
	require.Equal(t, metadata.UpstreamURL, skills[0].Skill.UpstreamUrl)
	require.Equal(t, []string{"docs"}, skills[0].Tags)
}

func TestDirectorySourcesShareLibraryFilter(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))

	ids := make(map[string]string)
	for _, kind := range []string{"folder", "directory_upload", "github"} {
		version, created, err := library.saveDirectory(ctx, dir, "", Source{Kind: kind}, VersionInput{})
		require.NoError(t, err)
		require.True(t, created)
		ids[kind] = version.SkillId
	}

	facets, err := library.Facets(ctx)
	require.NoError(t, err)
	require.Equal(t, []domainrepo.SourceOption{{
		Key:   "none:",
		Label: "未标注",
	}}, facets.SourceOptions)

	_, err = library.ReplaceMetadata(ctx, ids["directory_upload"], Metadata{UpstreamName: "github"})
	require.NoError(t, err)
	facets, err = library.Facets(ctx)
	require.NoError(t, err)
	require.ElementsMatch(t, []domainrepo.SourceOption{{
		Key:   "none:",
		Label: "未标注",
	}, {
		Key:   "name:github",
		Label: "github",
	}}, facets.SourceOptions)

	_, err = library.ReplaceMetadata(ctx, ids["directory_upload"], Metadata{})
	require.NoError(t, err)
	facets, err = library.Facets(ctx)
	require.NoError(t, err)
	require.Equal(t, []domainrepo.SourceOption{{
		Key:   "none:",
		Label: "未标注",
	}}, facets.SourceOptions)
}

func TestSourceOptionsUseRepositoryIdentity(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))
	inputs := []Source{
		{
			Kind:            "github",
			Repository:      "https://github.com/one/skills",
			InitialMetadata: Metadata{UpstreamName: "团队"},
		},
		{
			Kind:            "github",
			Repository:      "https://github.com/two/skills",
			InitialMetadata: Metadata{UpstreamName: "团队"},
		},
		{Kind: "folder"},
		{
			Kind:            "zip",
			InitialMetadata: Metadata{UpstreamURL: "https://example.com/source"},
		},
	}
	ids := make([]string, 0, len(inputs))
	for _, source := range inputs {
		version, created, err := library.saveDirectory(ctx, dir, "", source, VersionInput{})
		require.NoError(t, err)
		require.True(t, created)
		ids = append(ids, version.SkillId)
	}
	facets, err := library.Facets(ctx)
	require.NoError(t, err)
	require.ElementsMatch(t, []domainrepo.SourceOption{
		{
			Key:   "repo:https://github.com/one/skills",
			Label: "团队 (one/skills)",
		},
		{
			Key:   "repo:https://github.com/two/skills",
			Label: "团队 (two/skills)",
		},
		{
			Key:   "none:",
			Label: "未标注",
		},
		{
			Key:   "url:https://example.com/source",
			Label: "example.com/source",
		},
	}, facets.SourceOptions)
	for i, key := range []string{"repo:https://github.com/one/skills", "repo:https://github.com/two/skills", "none:", "url:https://example.com/source"} {
		skills, _, err := library.Skills(ctx, domainrepo.SkillFilter{SourceKeys: []string{key}}, 10, "")
		require.NoError(t, err)
		require.Len(t, skills, 1)
		require.Equal(t, ids[i], string(skills[0].Skill.ID))
	}
	_, err = library.ReplaceMetadata(ctx, ids[0], Metadata{UpstreamName: "新名称"})
	require.NoError(t, err)
	skills, _, err := library.Skills(ctx, domainrepo.SkillFilter{SourceKeys: []string{"repo:https://github.com/one/skills"}}, 10, "")
	require.NoError(t, err)
	require.Len(t, skills, 1)
	require.Equal(t, ids[0], string(skills[0].Skill.ID))
	second, created, err := library.saveDirectory(ctx, dir, "", Source{
		Kind:       "github",
		Repository: "https://github.com/one/skills",
		Path:       "other",
	}, VersionInput{})
	require.NoError(t, err)
	require.True(t, created)
	filter := domainrepo.SkillFilter{SourceKeys: []string{"repo:https://github.com/one/skills"}}
	count, err := library.CountSkills(ctx, filter)
	require.NoError(t, err)
	require.EqualValues(t, 2, count)
	firstPage, token, err := library.Skills(ctx, filter, 1, "")
	require.NoError(t, err)
	require.NotEmpty(t, token)
	secondPage, next, err := library.Skills(ctx, filter, 1, token)
	require.NoError(t, err)
	require.Empty(t, next)
	require.ElementsMatch(t, []string{ids[0], second.SkillId}, []string{string(firstPage[0].Skill.ID), string(secondPage[0].Skill.ID)})
	_, _, err = library.Skills(ctx, domainrepo.SkillFilter{SourceKeys: []string{"none:"}}, 1, token)
	require.ErrorIs(t, err, domainrepo.ErrPageToken)
}

func TestLibraryMultiSelectFilters(t *testing.T) {
	ctx := context.Background()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\n---\n"), 0600))
	inputs := []Source{
		{
			Kind:       "github",
			Repository: "https://github.com/one/skills",
			InitialMetadata: Metadata{
				Category: "Docs",
				Tags:     []string{"writing"},
			},
		},
		{
			Kind:       "github",
			Repository: "https://github.com/two/skills",
			InitialMetadata: Metadata{
				Category: "Code",
				Tags:     []string{"coding"},
			},
		},
		{
			Kind:            "zip",
			InitialMetadata: Metadata{Tags: []string{"other"}},
		},
		{
			Kind:            "github",
			Repository:      "https://github.com/three/skills",
			InitialMetadata: Metadata{Category: "~"},
		},
	}
	ids := make([]string, 0, len(inputs))
	for _, source := range inputs {
		version, created, err := library.saveDirectory(ctx, dir, "", source, VersionInput{})
		require.NoError(t, err)
		require.True(t, created)
		ids = append(ids, version.SkillId)
	}
	for _, tc := range []struct {
		name   string
		filter domainrepo.SkillFilter
		want   []string
	}{
		{"keyword", domainrepo.SkillFilter{Keyword: "writing"}, ids[:1]},
		{"no matches", domainrepo.SkillFilter{Keyword: "missing"}, nil},
		{"sources", domainrepo.SkillFilter{SourceKeys: []string{"repo:https://github.com/one/skills", "repo:https://github.com/two/skills"}}, ids[:2]},
		{"categories including uncategorized", domainrepo.SkillFilter{Categories: []string{"Docs", ""}}, []string{ids[0], ids[2]}},
		{"tilde category", domainrepo.SkillFilter{Categories: []string{"~"}}, ids[3:]},
		{"any tags", domainrepo.SkillFilter{Tags: []string{"writing", "coding"}}, ids[:2]},
		{"no tags", domainrepo.SkillFilter{Tags: []string{""}}, ids[3:]},
		{"tags including untagged", domainrepo.SkillFilter{Tags: []string{"writing", ""}}, []string{ids[0], ids[3]}},
		{"combined", domainrepo.SkillFilter{
			Categories: []string{"Docs", "Code"},
			Tags:       []string{"writing", "other"},
		}, ids[:1]},
	} {
		t.Run(tc.name, func(t *testing.T) {
			count, err := library.CountSkills(ctx, tc.filter)
			require.NoError(t, err)
			require.EqualValues(t, len(tc.want), count)
			rows, _, err := library.Skills(ctx, tc.filter, 10, "")
			require.NoError(t, err)
			var got []string
			for _, row := range rows {
				got = append(got, string(row.Skill.ID))
			}
			require.ElementsMatch(t, tc.want, got)
		})
	}
}
