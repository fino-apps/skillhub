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
	if overwritten.ID() != saved.ID() || overwritten.Summary() != "v2" {
		t.Fatalf("unexpected overwrite result: %+v", overwritten.Snapshot())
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
