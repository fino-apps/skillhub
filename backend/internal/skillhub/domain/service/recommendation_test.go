package service

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
)

type memoryRecommendationStore struct {
	items map[model.ProjectRecommendationID]*model.ProjectRecommendation
}

func newMemoryRecommendationStore() *memoryRecommendationStore {
	return &memoryRecommendationStore{
		items: make(map[model.ProjectRecommendationID]*model.ProjectRecommendation),
	}
}

func (s *memoryRecommendationStore) List(_ context.Context) ([]*model.ProjectRecommendation, error) {
	list := make([]*model.ProjectRecommendation, 0, len(s.items))
	for _, item := range s.items {
		list = append(list, item)
	}
	sort.Slice(list, func(i, j int) bool {
		ti := timestampToTime(list[i].UpdateTime())
		tj := timestampToTime(list[j].UpdateTime())
		if !ti.Equal(tj) {
			return ti.After(tj)
		}
		return list[i].ID() > list[j].ID()
	})
	return list, nil
}

func (s *memoryRecommendationStore) GetByID(_ context.Context, id model.ProjectRecommendationID) (*model.ProjectRecommendation, error) {
	item, ok := s.items[id]
	if !ok {
		return nil, repo.ErrNotFound
	}
	snap := item.Snapshot()
	return model.RebuildProjectRecommendation(snap), nil
}

func (s *memoryRecommendationStore) GetByProjectPath(_ context.Context, projectPath string) (*model.ProjectRecommendation, error) {
	for _, item := range s.items {
		if item.ProjectPath() == projectPath {
			snap := item.Snapshot()
			return model.RebuildProjectRecommendation(snap), nil
		}
	}
	return nil, repo.ErrNotFound
}

func (s *memoryRecommendationStore) Upsert(_ context.Context, entity *model.ProjectRecommendation, maxRecords int) (*model.ProjectRecommendation, error) {
	snap := entity.Snapshot()
	for id, existing := range s.items {
		if existing.ProjectPath() == snap.ProjectPath {
			snap.ID = id
			snap.CreateTime = existing.CreateTime()
			break
		}
	}
	rebuilt := model.RebuildProjectRecommendation(snap)
	s.items[rebuilt.ID()] = rebuilt

	if maxRecords > 0 && len(s.items) > maxRecords {
		list, _ := s.List(context.Background())
		for _, extra := range list[maxRecords:] {
			delete(s.items, extra.ID())
		}
	}
	return rebuilt, nil
}

func (s *memoryRecommendationStore) Update(_ context.Context, entity *model.ProjectRecommendation) error {
	if _, ok := s.items[entity.ID()]; !ok {
		return repo.ErrNotFound
	}
	snap := entity.Snapshot()
	s.items[entity.ID()] = model.RebuildProjectRecommendation(snap)
	return nil
}

func (s *memoryRecommendationStore) Delete(_ context.Context, id model.ProjectRecommendationID) error {
	if _, ok := s.items[id]; !ok {
		return repo.ErrNotFound
	}
	delete(s.items, id)
	return nil
}

type fakeSkillChecker struct {
	existing map[string]bool
}

func (f fakeSkillChecker) Skill(_ context.Context, id string) (model.SkillSnapshot, error) {
	if !f.existing[id] {
		return model.SkillSnapshot{}, repo.ErrNotFound
	}
	return model.SkillSnapshot{}, nil
}

func TestRecommendationServiceLifecycle(t *testing.T) {
	ctx := context.Background()
	validSkillID := "018f7ca2-6813-7000-8000-000000000010"
	missingSkillID := "018f7ca2-6813-7000-8000-000000000099"

	store := newMemoryRecommendationStore()
	svc := NewRecommendationService(store, fakeSkillChecker{
		existing: map[string]bool{validSkillID: true},
	})

	res, err := svc.Submit(ctx, ProjectRecommendationInput{
		ProjectPath:  "/tmp/demo-app///",
		SourceClient: "codex",
		ProjectTags:  []string{"Go", "go", "React"},
		Summary:      "Initial plan",
		LocalSkills: []LocalSkillRecommendation{
			{SkillID: validSkillID, Priority: "high", Reason: "Match Go"},
			{SkillID: validSkillID, Priority: "low", Reason: "Duplicate"},
			{SkillID: missingSkillID, Priority: "medium", Reason: "Ghost"},
			{SkillID: "not-a-uuid", Priority: "low", Reason: "Malformed"},
		},
		DiscoverySkills: []DiscoverySkillRecommendation{
			{ExternalID: "playwright-cli", Name: "playwright", Source: "microsoft/playwright", Reason: "E2E"},
		},
		CustomProposals: []CustomSkillProposal{
			{SuggestedName: "demo-api", Purpose: "API rules", KeyRules: []string{"Rule 1"}, Reason: "Custom"},
		},
	})
	if err != nil {
		t.Fatalf("submit failed: %v", err)
	}
	if res.AcceptedLocalCount != 1 || len(res.InvalidSkillIDs) != 2 || res.AcceptedDiscoveryCount != 1 || res.AcceptedCustomCount != 1 {
		t.Fatalf("unexpected submit result: %#v", res)
	}

	got, err := svc.Get(ctx, "", "/tmp/demo-app/")
	if err != nil {
		t.Fatalf("get by path failed: %v", err)
	}
	if got.ID != res.RecommendationID || got.ProjectPath != "/tmp/demo-app" || got.ProjectName != "demo-app" {
		t.Fatalf("unexpected record: %#v", got)
	}
	if len(got.ProjectTags) != 2 {
		t.Fatalf("expected deduped tags, got %#v", got.ProjectTags)
	}

	// Overwrite same project path preserves recommendation ID.
	time.Sleep(2 * time.Millisecond)
	res2, err := svc.Submit(ctx, ProjectRecommendationInput{
		ProjectPath: "/tmp/demo-app",
		ProjectName: "Demo App",
		Summary:     "Updated plan",
		LocalSkills: []LocalSkillRecommendation{
			{SkillID: validSkillID, Priority: "", Reason: "Updated reason"},
		},
	})
	if err != nil {
		t.Fatalf("overwrite submit failed: %v", err)
	}
	if res2.RecommendationID != res.RecommendationID {
		t.Fatalf("expected same recommendation ID on overwrite, got %s vs %s", res2.RecommendationID, res.RecommendationID)
	}

	// Dismiss and restore local item.
	if err := svc.DismissItem(ctx, res.RecommendationID, "local", validSkillID, true); err != nil {
		t.Fatalf("dismiss failed: %v", err)
	}
	updated, err := svc.Get(ctx, res.RecommendationID, "")
	if err != nil {
		t.Fatalf("get after dismiss failed: %v", err)
	}
	if !updated.LocalSkills[0].Dismissed {
		t.Fatalf("expected local skill to be dismissed")
	}

	// Delete recommendation.
	if err := svc.Delete(ctx, res.RecommendationID); err != nil {
		t.Fatalf("delete failed: %v", err)
	}
	if _, err := svc.Get(ctx, res.RecommendationID, ""); !errors.Is(err, repo.ErrNotFound) {
		t.Fatalf("expected ErrNotFound after delete, got %v", err)
	}
}

func TestRecommendationServiceValidationAndLimit(t *testing.T) {
	ctx := context.Background()
	store := newMemoryRecommendationStore()
	svc := NewRecommendationService(store, fakeSkillChecker{existing: map[string]bool{}})

	if _, err := svc.Submit(ctx, ProjectRecommendationInput{ProjectPath: "relative/path"}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("expected ErrInvalid for relative path, got %v", err)
	}

	for i := 0; i < MaxProjectRecommendations+5; i++ {
		_, err := svc.Submit(ctx, ProjectRecommendationInput{
			ProjectPath: fmt.Sprintf("/tmp/project-%03d", i),
			Summary:     "plan",
		})
		if err != nil {
			t.Fatalf("submit %d failed: %v", i, err)
		}
	}

	all, err := svc.List(ctx)
	if err != nil {
		t.Fatalf("list failed: %v", err)
	}
	if len(all) != MaxProjectRecommendations {
		t.Fatalf("expected %d records after eviction, got %d", MaxProjectRecommendations, len(all))
	}
}

func TestRecommendationServicePreservesDismissedOnResubmit(t *testing.T) {
	ctx := context.Background()
	skillA := "018f7ca2-6813-7000-8000-000000000010"
	skillB := "018f7ca2-6813-7000-8000-000000000011"
	skillC := "018f7ca2-6813-7000-8000-000000000012"

	store := newMemoryRecommendationStore()
	svc := NewRecommendationService(store, fakeSkillChecker{
		existing: map[string]bool{
			skillA: true,
			skillB: true,
			skillC: true,
		},
	})

	initial, err := svc.Submit(ctx, ProjectRecommendationInput{
		ProjectPath: "/tmp/demo-smart-upsert",
		Summary:     "first pass",
		LocalSkills: []LocalSkillRecommendation{
			{SkillID: skillA, Priority: "high", Reason: "needed"},
			{SkillID: skillB, Priority: "medium", Reason: "optional"},
		},
		DiscoverySkills: []DiscoverySkillRecommendation{
			{ExternalID: "ext-1", Name: "ext-one", Source: "owner/repo", Reason: "helpful"},
		},
		CustomProposals: []CustomSkillProposal{
			{SuggestedName: "custom-1", Purpose: "deploy", Reason: "internal"},
		},
	})
	if err != nil {
		t.Fatalf("initial submit failed: %v", err)
	}

	if err := svc.DismissItem(ctx, initial.RecommendationID, "local", skillA, true); err != nil {
		t.Fatalf("dismiss local failed: %v", err)
	}
	if err := svc.DismissItem(ctx, initial.RecommendationID, "discovery", "ext-1", true); err != nil {
		t.Fatalf("dismiss discovery failed: %v", err)
	}
	if err := svc.DismissItem(ctx, initial.RecommendationID, "custom", "custom-1", true); err != nil {
		t.Fatalf("dismiss custom failed: %v", err)
	}

	// Re-submit: skillA is re-recommended, skillB is kept active, skillC is newly added,
	// while ext-1 and custom-1 are omitted by the agent after reading existing state.
	res, err := svc.Submit(ctx, ProjectRecommendationInput{
		ProjectPath: "/tmp/demo-smart-upsert",
		Summary:     "second pass",
		LocalSkills: []LocalSkillRecommendation{
			{SkillID: skillA, Priority: "low", Reason: "re-suggested"},
			{SkillID: skillB, Priority: "high", Reason: "still needed"},
			{SkillID: skillC, Priority: "medium", Reason: "new gap"},
		},
	})
	if err != nil {
		t.Fatalf("second submit failed: %v", err)
	}
	if res.PreservedDismissedCount != 3 {
		t.Fatalf("expected 3 preserved dismissed items, got %d", res.PreservedDismissedCount)
	}

	got, err := svc.Get(ctx, res.RecommendationID, "")
	if err != nil {
		t.Fatalf("get after resubmit failed: %v", err)
	}
	if len(got.LocalSkills) != 3 || !got.LocalSkills[0].Dismissed || got.LocalSkills[1].Dismissed || got.LocalSkills[2].Dismissed {
		t.Fatalf("unexpected local skills dismissed state: %#v", got.LocalSkills)
	}
	if len(got.DiscoverySkills) != 1 || !got.DiscoverySkills[0].Dismissed || got.DiscoverySkills[0].ExternalID != "ext-1" {
		t.Fatalf("expected omitted dismissed discovery skill to be carried over, got %#v", got.DiscoverySkills)
	}
	if len(got.CustomProposals) != 1 || !got.CustomProposals[0].Dismissed || got.CustomProposals[0].SuggestedName != "custom-1" {
		t.Fatalf("expected omitted dismissed custom proposal to be carried over, got %#v", got.CustomProposals)
	}
}
