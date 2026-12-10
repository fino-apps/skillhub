package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-io/core/go/fino/core"
	"github.com/google/uuid"
)

const (
	MaxProjectRecommendations   = 100
	maxProjectPathRunes         = 1024
	maxProjectNameRunes         = 200
	maxSourceClientRunes        = 64
	maxSummaryRunes             = 1000
	maxReasonRunes              = 500
	maxPurposeRunes             = 300
	maxKeyRuleRunes             = 200
	maxKeyRulesPerProposal      = 10
	maxProjectTags              = 20
	maxLocalRecommendations     = 30
	maxDiscoveryRecommendations = 20
	maxCustomProposals          = 10
	maxExistingAssessments      = 100
	maxExistingDirRunes         = 256
)

type LocalSkillRecommendation struct {
	SkillID   string `json:"skillId"`
	SkillName string `json:"skillName,omitempty"`
	Priority  string `json:"priority"`
	Reason    string `json:"reason"`
	Dismissed bool   `json:"dismissed,omitempty"`
}

type DiscoverySkillRecommendation struct {
	Provider   string `json:"provider"`
	ExternalID string `json:"externalId"`
	Name       string `json:"name"`
	Source     string `json:"source"`
	Reason     string `json:"reason"`
	Dismissed  bool   `json:"dismissed,omitempty"`
}

type CustomSkillProposal struct {
	SuggestedName string   `json:"suggestedName"`
	Purpose       string   `json:"purpose"`
	KeyRules      []string `json:"keyRules,omitempty"`
	Reason        string   `json:"reason"`
	Dismissed     bool     `json:"dismissed,omitempty"`
}

type ExistingSkillAssessment struct {
	Name               string `json:"name"`
	Directory          string `json:"directory"`
	Verdict            string `json:"verdict"`
	Reason             string `json:"reason"`
	ReplacementSkillID string `json:"replacementSkillId,omitempty"`
	ReplacementName    string `json:"replacementName,omitempty"`
	Dismissed          bool   `json:"dismissed,omitempty"`
}

type ProjectRecommendationInput struct {
	ProjectPath     string
	ProjectName     string
	SourceClient    string
	ProjectTags     []string
	Summary         string
	LocalSkills     []LocalSkillRecommendation
	DiscoverySkills []DiscoverySkillRecommendation
	CustomProposals []CustomSkillProposal
	ExistingSkills  []ExistingSkillAssessment
}

type ProjectRecommendationRecord struct {
	ID              string
	ProjectPath     string
	ProjectName     string
	SourceClient    string
	ProjectTags     []string
	Summary         string
	LocalSkills     []LocalSkillRecommendation
	DiscoverySkills []DiscoverySkillRecommendation
	CustomProposals []CustomSkillProposal
	ExistingSkills  []ExistingSkillAssessment
	CreateTime      time.Time
	UpdateTime      time.Time
}

type SubmitRecommendationResult struct {
	RecommendationID        string
	AcceptedLocalCount      int
	InvalidSkillIDs         []string
	AcceptedDiscoveryCount  int
	AcceptedCustomCount     int
	AcceptedExistingCount   int
	PreservedDismissedCount int
}

type RecommendationStore interface {
	List(ctx context.Context) ([]*model.ProjectRecommendation, error)
	GetByID(ctx context.Context, id model.ProjectRecommendationID) (*model.ProjectRecommendation, error)
	GetByProjectPath(ctx context.Context, projectPath string) (*model.ProjectRecommendation, error)
	Upsert(ctx context.Context, entity *model.ProjectRecommendation, maxRecords int) (*model.ProjectRecommendation, error)
	Update(ctx context.Context, entity *model.ProjectRecommendation) error
	Delete(ctx context.Context, id model.ProjectRecommendationID) error
}

type SkillExistenceChecker interface {
	Skill(ctx context.Context, id string) (model.SkillSnapshot, error)
}

type SkillByNameFinder interface {
	Skills(ctx context.Context, filter repo.SkillFilter, size int, token string) ([]model.SkillSnapshot, string, error)
}

type RecommendationService struct {
	store  RecommendationStore
	skills SkillExistenceChecker
}

func NewRecommendationService(store RecommendationStore, skills SkillExistenceChecker) *RecommendationService {
	return &RecommendationService{
		store:  store,
		skills: skills,
	}
}

func NormalizeProjectPath(raw string) (string, error) {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" || len([]rune(cleaned)) > maxProjectPathRunes || !filepath.IsAbs(cleaned) {
		return "", fmt.Errorf("%w: projectPath must be an absolute path", ErrInvalid)
	}

	cleaned = filepath.Clean(cleaned)
	if len(cleaned) > 1 {
		cleaned = strings.TrimRight(cleaned, string(filepath.Separator))
	}
	if cleaned == "" {
		cleaned = string(filepath.Separator)
	}
	return cleaned, nil
}

func (s *RecommendationService) Submit(ctx context.Context, in ProjectRecommendationInput) (SubmitRecommendationResult, error) {
	if s == nil || s.store == nil || s.skills == nil {
		return SubmitRecommendationResult{}, ErrInvalid
	}

	projectPath, err := NormalizeProjectPath(in.ProjectPath)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	projectName := strings.TrimSpace(in.ProjectName)
	if projectName == "" {
		projectName = filepath.Base(projectPath)
	}
	if len([]rune(projectName)) > maxProjectNameRunes {
		return SubmitRecommendationResult{}, fmt.Errorf("%w: projectName too long", ErrInvalid)
	}

	sourceClient := strings.TrimSpace(in.SourceClient)
	if len([]rune(sourceClient)) > maxSourceClientRunes {
		return SubmitRecommendationResult{}, fmt.Errorf("%w: sourceClient too long", ErrInvalid)
	}

	summary := strings.TrimSpace(in.Summary)
	if len([]rune(summary)) > maxSummaryRunes {
		return SubmitRecommendationResult{}, fmt.Errorf("%w: summary too long", ErrInvalid)
	}

	tags, err := sanitizeTags(in.ProjectTags, maxProjectTags)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	localItems, invalidIDs, err := s.validateLocalSkills(ctx, in.LocalSkills)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	discoveryItems, err := validateDiscoverySkills(in.DiscoverySkills)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	customProposals, err := validateCustomProposals(in.CustomProposals)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	existingSkills, err := validateExistingSkills(in.ExistingSkills)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	preservedDismissedCount := 0
	existing, getErr := s.store.GetByProjectPath(ctx, projectPath)
	if getErr != nil && !errors.Is(getErr, repo.ErrNotFound) {
		return SubmitRecommendationResult{}, getErr
	}
	if getErr == nil && existing != nil {
		localItems, discoveryItems, customProposals, existingSkills, preservedDismissedCount = mergeDismissedRecommendations(
			decodeRecommendation(existing),
			localItems,
			discoveryItems,
			customProposals,
			existingSkills,
		)
	}

	tagsJSON, err := marshalJSONSlice(tags)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}
	localJSON, err := marshalJSONSlice(localItems)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}
	discoveryJSON, err := marshalJSONSlice(discoveryItems)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}
	customJSON, err := marshalJSONSlice(customProposals)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}
	existingJSON, err := marshalJSONSlice(existingSkills)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	entity, err := model.NewProjectRecommendation(model.CreateProjectRecommendationInput{
		ProjectPath:         projectPath,
		ProjectName:         projectName,
		SourceClient:        sourceClient,
		ProjectTagsJson:     tagsJSON,
		Summary:             summary,
		LocalItemsJson:      localJSON,
		DiscoveryItemsJson:  discoveryJSON,
		CustomProposalsJson: customJSON,
		ExistingSkillsJson:  existingJSON,
	})
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	saved, err := s.store.Upsert(ctx, entity, MaxProjectRecommendations)
	if err != nil {
		return SubmitRecommendationResult{}, err
	}

	return SubmitRecommendationResult{
		RecommendationID:        string(saved.ID()),
		AcceptedLocalCount:      len(localItems),
		InvalidSkillIDs:         invalidIDs,
		AcceptedDiscoveryCount:  len(discoveryItems),
		AcceptedCustomCount:     len(customProposals),
		AcceptedExistingCount:   len(existingSkills),
		PreservedDismissedCount: preservedDismissedCount,
	}, nil
}

func (s *RecommendationService) List(ctx context.Context) ([]ProjectRecommendationRecord, error) {
	if s == nil || s.store == nil {
		return nil, ErrInvalid
	}

	entities, err := s.store.List(ctx)
	if err != nil {
		return nil, err
	}

	records := make([]ProjectRecommendationRecord, 0, len(entities))
	for _, entity := range entities {
		records = append(records, decodeRecommendation(entity))
	}
	return records, nil
}

func (s *RecommendationService) Get(ctx context.Context, id, projectPath string) (ProjectRecommendationRecord, error) {
	if s == nil || s.store == nil {
		return ProjectRecommendationRecord{}, ErrInvalid
	}

	id = strings.TrimSpace(id)
	projectPath = strings.TrimSpace(projectPath)
	if id == "" && projectPath == "" {
		return ProjectRecommendationRecord{}, fmt.Errorf("%w: recommendationId or projectPath is required", ErrInvalid)
	}

	var (
		entity *model.ProjectRecommendation
		err    error
	)
	if id != "" {
		if _, parseErr := uuid.Parse(id); parseErr != nil {
			return ProjectRecommendationRecord{}, fmt.Errorf("%w: invalid recommendationId", ErrInvalid)
		}
		entity, err = s.store.GetByID(ctx, model.ProjectRecommendationID(id))
	} else {
		normalized, normErr := NormalizeProjectPath(projectPath)
		if normErr != nil {
			return ProjectRecommendationRecord{}, normErr
		}
		entity, err = s.store.GetByProjectPath(ctx, normalized)
	}
	if err != nil {
		return ProjectRecommendationRecord{}, err
	}

	record := decodeRecommendation(entity)
	s.hydrateLocalSkillNames(ctx, &record)
	return record, nil
}

func (s *RecommendationService) DismissItem(ctx context.Context, id, kind, itemKey string, dismissed bool) error {
	if s == nil || s.store == nil {
		return ErrInvalid
	}

	id = strings.TrimSpace(id)
	if _, err := uuid.Parse(id); err != nil {
		return fmt.Errorf("%w: invalid recommendationId", ErrInvalid)
	}

	kind = strings.TrimSpace(kind)
	itemKey = strings.TrimSpace(itemKey)
	if itemKey == "" {
		return fmt.Errorf("%w: itemKey is required", ErrInvalid)
	}

	entity, err := s.store.GetByID(ctx, model.ProjectRecommendationID(id))
	if err != nil {
		return err
	}

	record := decodeRecommendation(entity)
	matched := false
	updateInput := model.UpdateProjectRecommendationInput{
		UpdateTime: core.Now(),
		UpdateMask: []string{"updateTime"},
	}

	switch kind {
	case "local":
		encoded, found, err := dismissSliceItem(
			record.LocalSkills,
			itemKey,
			func(item LocalSkillRecommendation) string { return item.SkillID },
			func(item *LocalSkillRecommendation) { item.Dismissed = dismissed },
		)
		if err != nil {
			return err
		}
		if found {
			matched = true
			updateInput.LocalItemsJson = encoded
			updateInput.UpdateMask = append(updateInput.UpdateMask, "localItemsJson")
		}
	case "discovery":
		encoded, found, err := dismissSliceItem(
			record.DiscoverySkills,
			itemKey,
			func(item DiscoverySkillRecommendation) string { return item.ExternalID },
			func(item *DiscoverySkillRecommendation) { item.Dismissed = dismissed },
		)
		if err != nil {
			return err
		}
		if found {
			matched = true
			updateInput.DiscoveryItemsJson = encoded
			updateInput.UpdateMask = append(updateInput.UpdateMask, "discoveryItemsJson")
		}
	case "custom":
		encoded, found, err := dismissSliceItem(
			record.CustomProposals,
			itemKey,
			func(item CustomSkillProposal) string { return item.SuggestedName },
			func(item *CustomSkillProposal) { item.Dismissed = dismissed },
		)
		if err != nil {
			return err
		}
		if found {
			matched = true
			updateInput.CustomProposalsJson = encoded
			updateInput.UpdateMask = append(updateInput.UpdateMask, "customProposalsJson")
		}
	case "existing":
		encoded, found, err := dismissSliceItem(
			record.ExistingSkills,
			itemKey,
			func(item ExistingSkillAssessment) string { return ExistingSkillKey(item.Directory, item.Name) },
			func(item *ExistingSkillAssessment) { item.Dismissed = dismissed },
		)
		if err != nil {
			return err
		}
		if found {
			matched = true
			updateInput.ExistingSkillsJson = encoded
			updateInput.UpdateMask = append(updateInput.UpdateMask, "existingSkillsJson")
		}
	default:
		return fmt.Errorf("%w: unsupported item kind %q", ErrInvalid, kind)
	}

	if !matched {
		return repo.ErrNotFound
	}
	if err := entity.ApplyUpdate(updateInput); err != nil {
		return err
	}
	return s.store.Update(ctx, entity)
}

func (s *RecommendationService) Delete(ctx context.Context, id string) error {
	if s == nil || s.store == nil {
		return ErrInvalid
	}

	id = strings.TrimSpace(id)
	if _, err := uuid.Parse(id); err != nil {
		return fmt.Errorf("%w: invalid recommendationId", ErrInvalid)
	}
	return s.store.Delete(ctx, model.ProjectRecommendationID(id))
}

func (s *RecommendationService) validateLocalSkills(ctx context.Context, items []LocalSkillRecommendation) ([]LocalSkillRecommendation, []string, error) {
	if len(items) > maxLocalRecommendations {
		return nil, nil, fmt.Errorf("%w: too many localSkills", ErrInvalid)
	}

	accepted := make([]LocalSkillRecommendation, 0, len(items))
	invalidIDs := make([]string, 0)
	seen := make(map[string]struct{}, len(items))

	for _, item := range items {
		skillID := strings.TrimSpace(item.SkillID)
		if skillID == "" {
			continue
		}
		if _, dup := seen[skillID]; dup {
			continue
		}
		seen[skillID] = struct{}{}

		priority, err := normalizePriority(item.Priority)
		if err != nil {
			return nil, nil, err
		}

		reason := strings.TrimSpace(item.Reason)
		if len([]rune(reason)) > maxReasonRunes {
			return nil, nil, fmt.Errorf("%w: local skill reason too long", ErrInvalid)
		}

		snapshot, resolved, err := s.resolveLocalSkill(ctx, skillID, item.SkillName)
		if err != nil {
			return nil, nil, err
		}
		if !resolved {
			invalidIDs = append(invalidIDs, skillID)
			continue
		}

		resolvedID := strings.TrimSpace(string(snapshot.ID))
		if resolvedID == "" {
			resolvedID = skillID
		}
		accepted = append(accepted, LocalSkillRecommendation{
			SkillID:   resolvedID,
			SkillName: strings.TrimSpace(snapshot.Name),
			Priority:  priority,
			Reason:    reason,
		})
	}
	return accepted, invalidIDs, nil
}

func (s *RecommendationService) resolveLocalSkill(ctx context.Context, skillID, skillName string) (model.SkillSnapshot, bool, error) {
	if _, err := uuid.Parse(skillID); err == nil {
		snapshot, err := s.skills.Skill(ctx, skillID)
		if err == nil {
			return snapshot, true, nil
		}
		if !errors.Is(err, repo.ErrNotFound) {
			return model.SkillSnapshot{}, false, err
		}
	}

	name := strings.TrimSpace(skillName)
	finder, ok := s.skills.(SkillByNameFinder)
	if !ok || name == "" {
		return model.SkillSnapshot{}, false, nil
	}

	candidates, _, err := finder.Skills(ctx, repo.SkillFilter{Keyword: name}, 20, "")
	if err != nil {
		return model.SkillSnapshot{}, false, err
	}

	var matched model.SkillSnapshot
	matchCount := 0
	for _, candidate := range candidates {
		if strings.EqualFold(strings.TrimSpace(candidate.Name), name) {
			matched = candidate
			matchCount++
		}
	}
	if matchCount != 1 {
		return model.SkillSnapshot{}, false, nil
	}
	return matched, true, nil
}

func validateDiscoverySkills(items []DiscoverySkillRecommendation) ([]DiscoverySkillRecommendation, error) {
	if len(items) > maxDiscoveryRecommendations {
		return nil, fmt.Errorf("%w: too many discoverySkills", ErrInvalid)
	}

	accepted := make([]DiscoverySkillRecommendation, 0, len(items))
	seen := make(map[string]struct{}, len(items))

	for _, item := range items {
		provider := strings.TrimSpace(item.Provider)
		if provider == "" {
			provider = "skills.sh"
		}
		if provider != "skills.sh" {
			return nil, fmt.Errorf("%w: unsupported discovery provider %q", ErrInvalid, provider)
		}

		externalID := strings.TrimSpace(item.ExternalID)
		name := strings.TrimSpace(item.Name)
		source := strings.TrimSpace(item.Source)
		if externalID == "" || name == "" || source == "" {
			return nil, fmt.Errorf("%w: discovery skill requires externalId, name and source", ErrInvalid)
		}
		if len([]rune(externalID)) > 200 || len([]rune(name)) > 200 || len([]rune(source)) > 300 {
			return nil, fmt.Errorf("%w: discovery skill field too long", ErrInvalid)
		}

		reason := strings.TrimSpace(item.Reason)
		if len([]rune(reason)) > maxReasonRunes {
			return nil, fmt.Errorf("%w: discovery skill reason too long", ErrInvalid)
		}

		if _, dup := seen[externalID]; dup {
			continue
		}
		seen[externalID] = struct{}{}

		accepted = append(accepted, DiscoverySkillRecommendation{
			Provider:   provider,
			ExternalID: externalID,
			Name:       name,
			Source:     source,
			Reason:     reason,
		})
	}
	return accepted, nil
}

func validateCustomProposals(items []CustomSkillProposal) ([]CustomSkillProposal, error) {
	if len(items) > maxCustomProposals {
		return nil, fmt.Errorf("%w: too many customProposals", ErrInvalid)
	}

	accepted := make([]CustomSkillProposal, 0, len(items))
	seen := make(map[string]struct{}, len(items))

	for _, item := range items {
		name := strings.TrimSpace(item.SuggestedName)
		if name == "" || len([]rune(name)) > 200 {
			return nil, fmt.Errorf("%w: invalid suggestedName", ErrInvalid)
		}

		purpose := strings.TrimSpace(item.Purpose)
		if len([]rune(purpose)) > maxPurposeRunes {
			return nil, fmt.Errorf("%w: custom proposal purpose too long", ErrInvalid)
		}

		reason := strings.TrimSpace(item.Reason)
		if len([]rune(reason)) > maxReasonRunes {
			return nil, fmt.Errorf("%w: custom proposal reason too long", ErrInvalid)
		}

		if len(item.KeyRules) > maxKeyRulesPerProposal {
			return nil, fmt.Errorf("%w: too many keyRules", ErrInvalid)
		}
		rules := make([]string, 0, len(item.KeyRules))
		for _, rule := range item.KeyRules {
			rule = strings.TrimSpace(rule)
			if rule == "" {
				continue
			}
			if len([]rune(rule)) > maxKeyRuleRunes {
				return nil, fmt.Errorf("%w: keyRule too long", ErrInvalid)
			}
			rules = append(rules, rule)
		}

		if _, dup := seen[name]; dup {
			continue
		}
		seen[name] = struct{}{}

		accepted = append(accepted, CustomSkillProposal{
			SuggestedName: name,
			Purpose:       purpose,
			KeyRules:      rules,
			Reason:        reason,
		})
	}
	return accepted, nil
}

func ExistingSkillKey(directory, name string) string {
	dir := strings.Trim(strings.ReplaceAll(strings.TrimSpace(directory), `\`, "/"), "/")
	skill := strings.TrimSpace(name)
	if dir == "" {
		return skill
	}
	if skill == "" {
		return dir
	}
	return dir + "/" + skill
}

func normalizeExistingDirectory(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len([]rune(trimmed)) > maxExistingDirRunes {
		return "", fmt.Errorf("%w: invalid existing skill directory", ErrInvalid)
	}

	slashed := strings.ReplaceAll(trimmed, `\`, "/")
	if strings.HasPrefix(slashed, "/") || (len(slashed) >= 2 && slashed[1] == ':') {
		return "", fmt.Errorf("%w: existing skill directory must be relative", ErrInvalid)
	}

	cleaned := path.Clean(strings.TrimRight(slashed, "/"))
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", fmt.Errorf("%w: existing skill directory escapes project root", ErrInvalid)
	}
	return cleaned, nil
}

func normalizeVerdict(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "keep":
		return "keep", nil
	case "remove":
		return "remove", nil
	case "replace":
		return "replace", nil
	default:
		return "", fmt.Errorf("%w: unsupported existing skill verdict %q", ErrInvalid, raw)
	}
}

func validateExistingSkills(items []ExistingSkillAssessment) ([]ExistingSkillAssessment, error) {
	if len(items) > maxExistingAssessments {
		return nil, fmt.Errorf("%w: too many existingSkills", ErrInvalid)
	}

	accepted := make([]ExistingSkillAssessment, 0, len(items))
	seen := make(map[string]struct{}, len(items))

	for _, item := range items {
		name := strings.TrimSpace(item.Name)
		if name == "" || len([]rune(name)) > 200 || name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
			return nil, fmt.Errorf("%w: invalid existing skill name", ErrInvalid)
		}

		dir, err := normalizeExistingDirectory(item.Directory)
		if err != nil {
			return nil, err
		}

		verdict, err := normalizeVerdict(item.Verdict)
		if err != nil {
			return nil, err
		}

		reason := strings.TrimSpace(item.Reason)
		if len([]rune(reason)) > maxReasonRunes {
			return nil, fmt.Errorf("%w: existing skill reason too long", ErrInvalid)
		}

		replacementID := ""
		replacementName := ""
		if verdict == "replace" {
			replacementID = strings.TrimSpace(item.ReplacementSkillID)
			replacementName = strings.TrimSpace(item.ReplacementName)
			if len([]rune(replacementID)) > 200 || len([]rune(replacementName)) > 200 {
				return nil, fmt.Errorf("%w: replacement skill field too long", ErrInvalid)
			}
		}

		key := ExistingSkillKey(dir, name)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}

		accepted = append(accepted, ExistingSkillAssessment{
			Name:               name,
			Directory:          dir,
			Verdict:            verdict,
			Reason:             reason,
			ReplacementSkillID: replacementID,
			ReplacementName:    replacementName,
		})
	}
	return accepted, nil
}

func dismissSliceItem[T any](
	items []T,
	itemKey string,
	keyFn func(T) string,
	setDismissed func(*T),
) (string, bool, error) {
	matched := false
	for i := range items {
		if keyFn(items[i]) == itemKey {
			setDismissed(&items[i])
			matched = true
		}
	}
	if !matched {
		return "", false, nil
	}
	encoded, err := marshalJSONSlice(items)
	if err != nil {
		return "", false, err
	}
	return encoded, true, nil
}

func sanitizeTags(raw []string, limit int) ([]string, error) {
	if len(raw) > limit {
		return nil, fmt.Errorf("%w: too many projectTags", ErrInvalid)
	}

	tags := make([]string, 0, len(raw))
	seen := make(map[string]struct{}, len(raw))
	for _, tag := range raw {
		tag = strings.TrimSpace(tag)
		if tag == "" {
			continue
		}
		if len([]rune(tag)) > 64 {
			return nil, fmt.Errorf("%w: projectTag too long", ErrInvalid)
		}
		key := strings.ToLower(tag)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		tags = append(tags, tag)
	}
	return tags, nil
}

func normalizePriority(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "medium":
		return "medium", nil
	case "high":
		return "high", nil
	case "low":
		return "low", nil
	default:
		return "", fmt.Errorf("%w: unsupported priority %q", ErrInvalid, raw)
	}
}

func marshalJSONSlice[T any](items []T) (string, error) {
	if items == nil {
		items = []T{}
	}
	data, err := json.Marshal(items)
	if err != nil {
		return "", err
	}
	return string(data), nil
}

func decodeRecommendation(entity *model.ProjectRecommendation) ProjectRecommendationRecord {
	var (
		tags      []string
		local     []LocalSkillRecommendation
		discovery []DiscoverySkillRecommendation
		custom    []CustomSkillProposal
		existing  []ExistingSkillAssessment
	)
	_ = json.Unmarshal([]byte(entity.ProjectTagsJson()), &tags)
	_ = json.Unmarshal([]byte(entity.LocalItemsJson()), &local)
	_ = json.Unmarshal([]byte(entity.DiscoveryItemsJson()), &discovery)
	_ = json.Unmarshal([]byte(entity.CustomProposalsJson()), &custom)
	_ = json.Unmarshal([]byte(entity.ExistingSkillsJson()), &existing)

	return ProjectRecommendationRecord{
		ID:              string(entity.ID()),
		ProjectPath:     entity.ProjectPath(),
		ProjectName:     entity.ProjectName(),
		SourceClient:    entity.SourceClient(),
		ProjectTags:     tags,
		Summary:         entity.Summary(),
		LocalSkills:     local,
		DiscoverySkills: discovery,
		CustomProposals: custom,
		ExistingSkills:  existing,
		CreateTime:      timestampToTime(entity.CreateTime()),
		UpdateTime:      timestampToTime(entity.UpdateTime()),
	}
}

func timestampToTime(ts *core.Timestamp) time.Time {
	if ts == nil {
		return time.Time{}
	}
	return ts.ToTime().UTC()
}

func mergeDismissedRecommendations(
	prev ProjectRecommendationRecord,
	local []LocalSkillRecommendation,
	discovery []DiscoverySkillRecommendation,
	custom []CustomSkillProposal,
	existing []ExistingSkillAssessment,
) ([]LocalSkillRecommendation, []DiscoverySkillRecommendation, []CustomSkillProposal, []ExistingSkillAssessment, int) {
	mergedLocal, localPreserved := mergeDismissedItems(
		prev.LocalSkills,
		local,
		maxLocalRecommendations,
		func(item LocalSkillRecommendation) string { return item.SkillID },
		func(item LocalSkillRecommendation) bool { return item.Dismissed },
		func(item *LocalSkillRecommendation) { item.Dismissed = true },
	)
	mergedDiscovery, discoveryPreserved := mergeDismissedItems(
		prev.DiscoverySkills,
		discovery,
		maxDiscoveryRecommendations,
		func(item DiscoverySkillRecommendation) string { return item.ExternalID },
		func(item DiscoverySkillRecommendation) bool { return item.Dismissed },
		func(item *DiscoverySkillRecommendation) { item.Dismissed = true },
	)
	mergedCustom, customPreserved := mergeDismissedItems(
		prev.CustomProposals,
		custom,
		maxCustomProposals,
		func(item CustomSkillProposal) string { return item.SuggestedName },
		func(item CustomSkillProposal) bool { return item.Dismissed },
		func(item *CustomSkillProposal) { item.Dismissed = true },
	)
	mergedExisting, existingPreserved := mergeDismissedItems(
		prev.ExistingSkills,
		existing,
		maxExistingAssessments,
		func(item ExistingSkillAssessment) string { return ExistingSkillKey(item.Directory, item.Name) },
		func(item ExistingSkillAssessment) bool { return item.Dismissed },
		func(item *ExistingSkillAssessment) { item.Dismissed = true },
	)
	return mergedLocal, mergedDiscovery, mergedCustom, mergedExisting, localPreserved + discoveryPreserved + customPreserved + existingPreserved
}

func mergeDismissedItems[T any](
	prev []T,
	next []T,
	maxItems int,
	keyFn func(T) string,
	isDismissed func(T) bool,
	markDismissed func(*T),
) ([]T, int) {
	dismissedPrev := make(map[string]struct{})
	for _, item := range prev {
		if !isDismissed(item) {
			continue
		}
		if key := keyFn(item); key != "" {
			dismissedPrev[key] = struct{}{}
		}
	}
	if len(dismissedPrev) == 0 {
		return next, 0
	}

	seen := make(map[string]bool, len(next))
	preserved := 0
	merged := make([]T, 0, len(next)+len(dismissedPrev))
	for _, item := range next {
		key := keyFn(item)
		seen[key] = true
		if _, ok := dismissedPrev[key]; ok {
			markDismissed(&item)
			preserved++
		}
		merged = append(merged, item)
	}

	for _, item := range prev {
		if maxItems > 0 && len(merged) >= maxItems {
			break
		}
		if !isDismissed(item) {
			continue
		}
		key := keyFn(item)
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		merged = append(merged, item)
		preserved++
	}

	return merged, preserved
}

func (s *RecommendationService) hydrateLocalSkillNames(ctx context.Context, record *ProjectRecommendationRecord) {
	if s.skills == nil || record == nil {
		return
	}

	for i := range record.LocalSkills {
		if record.LocalSkills[i].SkillName != "" {
			continue
		}
		if snapshot, err := s.skills.Skill(ctx, record.LocalSkills[i].SkillID); err == nil {
			record.LocalSkills[i].SkillName = strings.TrimSpace(snapshot.Name)
		}
	}
}
