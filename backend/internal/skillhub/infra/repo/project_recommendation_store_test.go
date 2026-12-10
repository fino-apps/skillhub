package repo

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	domainrepo "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/dao"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
)

func TestProjectRecommendationStoreUpsertEvictAndDelete(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "recommendations.db"),
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = provider.Close() })
	if err := dao.AutoMigrateProjectRecommendation(provider); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	store := NewProjectRecommendationStore(provider)
	baseTime := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)

	first, err := model.NewProjectRecommendation(model.CreateProjectRecommendationInput{
		ProjectPath:         "/tmp/app-a",
		ProjectName:         "app-a",
		SourceClient:        "codex",
		ProjectTagsJson:     `["Go"]`,
		Summary:             "v1",
		LocalItemsJson:      `[]`,
		DiscoveryItemsJson:  `[]`,
		CustomProposalsJson: `[]`,
		ExistingSkillsJson:  `[{"name":"legacy","directory":".agents/skills","verdict":"remove","reason":"unused"}]`,
		CreateTime:          core.FromTime(baseTime),
		UpdateTime:          core.FromTime(baseTime),
	})
	if err != nil {
		t.Fatal(err)
	}

	saved, err := store.Upsert(ctx, first, 3)
	if err != nil {
		t.Fatalf("first upsert: %v", err)
	}

	// Overwrite same path preserves ID and CreateTime.
	updatedInput, err := model.NewProjectRecommendation(model.CreateProjectRecommendationInput{
		ProjectPath:         "/tmp/app-a",
		ProjectName:         "app-a-renamed",
		SourceClient:        "claude",
		ProjectTagsJson:     `["Go","React"]`,
		Summary:             "v2",
		LocalItemsJson:      `[]`,
		DiscoveryItemsJson:  `[]`,
		CustomProposalsJson: `[]`,
		ExistingSkillsJson:  `[{"name":"fino","directory":".agents/skills","verdict":"keep","reason":"core"}]`,
		CreateTime:          core.FromTime(baseTime.Add(time.Minute)),
		UpdateTime:          core.FromTime(baseTime.Add(time.Minute)),
	})
	if err != nil {
		t.Fatal(err)
	}

	overwritten, err := store.Upsert(ctx, updatedInput, 3)
	if err != nil {
		t.Fatalf("overwrite upsert: %v", err)
	}
	if overwritten.ID() != saved.ID() || overwritten.Summary() != "v2" || overwritten.ExistingSkillsJson() != updatedInput.ExistingSkillsJson() {
		t.Fatalf("unexpected overwrite result: %+v", overwritten.Snapshot())
	}

	if err := overwritten.ApplyUpdate(model.UpdateProjectRecommendationInput{
		ExistingSkillsJson: `[{"name":"fino","directory":".agents/skills","verdict":"keep","reason":"core","dismissed":true}]`,
		UpdateTime:         core.FromTime(baseTime.Add(90 * time.Second)),
		UpdateMask:         []string{"existingSkillsJson", "updateTime"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.Update(ctx, overwritten); err != nil {
		t.Fatalf("update: %v", err)
	}
	reloaded, err := store.GetByID(ctx, overwritten.ID())
	if err != nil {
		t.Fatalf("get after update: %v", err)
	}
	if reloaded.ExistingSkillsJson() != overwritten.ExistingSkillsJson() {
		t.Fatalf("expected persisted existing_skills_json %q, got %q", overwritten.ExistingSkillsJson(), reloaded.ExistingSkillsJson())
	}

	// Insert 3 more projects with maxRecords=3 to verify oldest eviction.
	for i := 1; i <= 3; i++ {
		ts := core.FromTime(baseTime.Add(time.Duration(i+1) * time.Minute))
		item, err := model.NewProjectRecommendation(model.CreateProjectRecommendationInput{
			ProjectPath:         fmt.Sprintf("/tmp/app-%d", i),
			ProjectName:         fmt.Sprintf("app-%d", i),
			ProjectTagsJson:     `[]`,
			LocalItemsJson:      `[]`,
			DiscoveryItemsJson:  `[]`,
			CustomProposalsJson: `[]`,
			CreateTime:          ts,
			UpdateTime:          ts,
		})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.Upsert(ctx, item, 3); err != nil {
			t.Fatalf("upsert %d: %v", i, err)
		}
	}

	list, err := store.List(ctx)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(list) != 3 {
		t.Fatalf("expected 3 records after eviction, got %d", len(list))
	}
	if _, err := store.GetByProjectPath(ctx, "/tmp/app-a"); !errors.Is(err, domainrepo.ErrNotFound) {
		t.Fatalf("expected oldest project to be evicted, got %v", err)
	}

	if err := store.Delete(ctx, list[0].ID()); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if err := store.Delete(ctx, list[0].ID()); !errors.Is(err, domainrepo.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on second delete, got %v", err)
	}
}

func TestProjectRecommendationAutoMigrateLegacyTable(t *testing.T) {
	ctx := context.Background()
	provider, err := db.NewWithConfig(&db.Config{
		Driver: db.SqliteDriver,
		DSN:    filepath.Join(t.TempDir(), "legacy_recommendations.db"),
	})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	t.Cleanup(func() { _ = provider.Close() })

	gdb := provider.NewSession(ctx)
	if err := gdb.Exec(`
		CREATE TABLE project_recommendation (
			id char(36) PRIMARY KEY,
			project_path text NOT NULL,
			project_name text NOT NULL,
			source_client text NOT NULL,
			project_tags_json text NOT NULL,
			summary text NOT NULL,
			local_items_json text NOT NULL,
			discovery_items_json text NOT NULL,
			custom_proposals_json text NOT NULL,
			create_time datetime NOT NULL,
			update_time datetime NOT NULL
		);
		CREATE UNIQUE INDEX idx_project_recommendation_project_path ON project_recommendation(project_path);
		INSERT INTO project_recommendation (
			id, project_path, project_name, source_client, project_tags_json,
			summary, local_items_json, discovery_items_json, custom_proposals_json,
			create_time, update_time
		) VALUES (
			'018f7ca2-6813-7000-8000-000000000001', '/tmp/legacy-app', 'legacy-app', 'codex', '["Go"]',
			'legacy summary', '[]', '[]', '[]',
			'2026-12-01 10:00:00', '2026-12-01 10:00:00'
		);
	`).Error; err != nil {
		t.Fatalf("seed legacy table: %v", err)
	}

	if err := dao.AutoMigrateProjectRecommendation(provider); err != nil {
		t.Fatalf("auto migrate legacy table: %v", err)
	}

	store := NewProjectRecommendationStore(provider)
	list, err := store.List(ctx)
	if err != nil {
		t.Fatalf("list after migrate: %v", err)
	}
	if len(list) != 1 || list[0].ProjectPath() != "/tmp/legacy-app" || list[0].ExistingSkillsJson() != "" {
		t.Fatalf("unexpected migrated row: %+v", list)
	}
}
