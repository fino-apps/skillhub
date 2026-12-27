package repo

import (
	"context"
	"errors"
	"slices"
	"strings"

	domain "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	port "github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/mapper"
	model "github.com/fino-apps/skillhub/backend/internal/skillhub/infra/repo/model/sqlite"
	"github.com/fino-io/core/go/fino/core"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/pagination"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Library struct {
	provider db.Provider
	cursor   *pagination.CursorCodec
}

type LibraryDeps struct {
	DB             db.Provider
	PageTokenCodec *pagination.CursorCodec
}

func NewLibrary(deps LibraryDeps) *Library {
	return &Library{
		provider: deps.DB,
		cursor:   deps.PageTokenCodec,
	}
}

func (r *Library) session(ctx context.Context) *gorm.DB {
	return r.provider.NewSession(ctx)
}

// GitHub repositories are normalized when collected; retain a stable identity
// independently of the optional, editable display name.
const normalizedRepositorySQL = `lower(rtrim(trim(repository_url), '/'))`
const sourceKeySQL = `CASE
	WHEN TRIM(repository_url) <> '' THEN 'repo:' || CASE WHEN substr(` + normalizedRepositorySQL + `, -4) = '.git'
		THEN substr(` + normalizedRepositorySQL + `, 1, length(` + normalizedRepositorySQL + `) - 4) ELSE ` + normalizedRepositorySQL + ` END
	WHEN TRIM(upstream_name) <> '' THEN 'name:' || trim(upstream_name)
	WHEN TRIM(upstream_url) <> '' THEN 'url:' || trim(upstream_url)
	ELSE 'none:' END`

func normalizeSearchKeyword(value string) string {
	replacer := strings.NewReplacer("-", " ", "_", " ")
	return strings.Join(strings.Fields(strings.ToLower(replacer.Replace(value))), " ")
}

func normalizedSearchSQL(column string) string {
	expr := "replace(replace(replace(replace(replace(lower(" + column + "), '-', ' '), '_', ' '), char(9), ' '), char(10), ' '), char(13), ' ')"
	// Collapse runs of spaces (four passes handle up to 16 consecutive spaces).
	return "replace(replace(replace(replace(" + expr + ", '  ', ' '), '  ', ' '), '  ', ' '), '  ', ' ')"
}

func (r *Library) skillQuery(ctx context.Context, filter port.SkillFilter) *gorm.DB {
	query := r.session(ctx).Model(&model.Skill{})

	if filter.Keyword != "" {
		value := normalizeSearchKeyword(filter.Keyword)
		if value == "" {
			value = strings.ToLower(filter.Keyword)
		}
		query = query.Where(
			"instr("+normalizedSearchSQL("name")+", ?) > 0 OR instr("+normalizedSearchSQL("description")+", ?) > 0 OR "+
				"instr("+normalizedSearchSQL("purpose")+", ?) > 0 OR id IN "+
				"(SELECT skill_id FROM skill_tag WHERE instr("+normalizedSearchSQL("tag")+", ?) > 0)",
			value, value, value, value,
		)
	}

	if len(filter.Categories) > 0 {
		query = query.Where("lower(category) IN ?", lowercaseValues(filter.Categories))
	}

	if len(filter.SourceKeys) > 0 {
		query = query.Where(sourceKeySQL+" IN ?", filter.SourceKeys)
	}

	if len(filter.Tags) > 0 {
		lowerTags := lowercaseValues(filter.Tags)
		if slices.Contains(lowerTags, "") {
			query = query.Where("(id IN (SELECT skill_id FROM skill_tag WHERE lower(tag) IN ?) OR id NOT IN (SELECT skill_id FROM skill_tag))", lowerTags)
		} else {
			query = query.Where("id IN (SELECT skill_id FROM skill_tag WHERE lower(tag) IN ?)", lowerTags)
		}
	}

	if filter.OnlyIDs {
		query = query.Where("id IN ?", filter.IDs)
	}

	return query
}

func lowercaseValues(values []string) []string {
	lowered := make([]string, 0, len(values))
	for _, value := range values {
		lowered = append(lowered, strings.ToLower(value))
	}
	return lowered
}

func (r *Library) CountSkills(ctx context.Context, filter port.SkillFilter) (int64, error) {
	var count int64
	err := r.skillQuery(ctx, filter).Count(&count).Error
	return count, err
}

func (r *Library) Skills(ctx context.Context, filter port.SkillFilter, size int, token string) ([]domain.SkillSnapshot, string, error) {
	query := r.skillQuery(ctx, filter)
	// Bind the cursor to the requested filters, not the changing update results.
	if filter.HasUpdate {
		filter.OnlyIDs = false
		filter.IDs = nil
	}

	rows, next, err := page[model.Skill](r.cursor, query, "skills", filter, size, token, func(x model.Skill) string {
		return string(x.ID)
	})

	result := make([]domain.SkillSnapshot, 0, len(rows))
	for _, row := range rows {
		result = append(result, domain.SkillSnapshot(row))
	}
	return result, next, err
}

func (r *Library) Versions(ctx context.Context, skill string, size int, token string) ([]domain.SkillVersionSnapshot, string, error) {
	query := r.session(ctx).Where("skill_id = ?", skill)
	rows, next, err := page[model.SkillVersion](r.cursor, query, "versions", skill, size, token, func(x model.SkillVersion) string {
		return string(x.ID)
	})
	return versionSnapshots(rows), next, err
}

func page[T any](codec *pagination.CursorCodec, query *gorm.DB, scope string, filters any, size int, token string, id func(T) string) ([]T, string, error) {
	after, size, binding, err := pagination.ResolveKeyset(codec, token, size, scope, filters)
	if err != nil {
		return nil, "", port.ErrPageToken
	}

	if after != "" {
		query = query.Where("id < ?", after)
	}

	var rows []T
	if err := query.Order("id DESC").Limit(size + 1).Find(&rows).Error; err != nil {
		return nil, "", err
	}

	if len(rows) <= size {
		return rows, "", nil
	}

	next, err := codec.EncodeKeyset(id(rows[size-1]), binding)
	return rows[:size], next, err
}

var _ port.Library = (*Library)(nil)

type libraryTx struct {
	db *gorm.DB
}

func (r *Library) Transaction(ctx context.Context, run func(port.LibraryTx) error) error {
	return r.session(ctx).Transaction(func(tx *gorm.DB) error { return run(libraryTx{tx}) })
}

func (r *Library) Skill(ctx context.Context, id string) (domain.SkillSnapshot, error) {
	return (libraryTx{r.session(ctx)}).Skill(id)
}

func (r *Library) Version(ctx context.Context, skill, id string) (domain.SkillVersionSnapshot, error) {
	return (libraryTx{r.session(ctx)}).Version(skill, id)
}

func (r *Library) Tags(ctx context.Context, ids []string) (map[string][]string, error) {
	var tags []model.SkillTag
	err := r.session(ctx).Where("skill_id IN ?", ids).Order("tag").Find(&tags).Error

	result := make(map[string][]string)
	for _, tag := range tags {
		result[tag.SkillId] = append(result[tag.SkillId], tag.Tag)
	}
	return result, err
}

func (r *Library) DefaultVersions(ctx context.Context, ids []string) ([]domain.SkillVersionSnapshot, error) {
	if len(ids) == 0 {
		return nil, nil
	}

	var rows []model.SkillVersion
	err := r.session(ctx).Where("id IN ?", ids).Find(&rows).Error
	return versionSnapshots(rows), err
}

func versionSnapshots(rows []model.SkillVersion) []domain.SkillVersionSnapshot {
	result := make([]domain.SkillVersionSnapshot, 0, len(rows))
	for _, row := range rows {
		result = append(result, domain.SkillVersionSnapshot(row))
	}
	return result
}

func (r *Library) Facets(ctx context.Context) (port.Facets, error) {
	db := r.session(ctx)
	var result port.Facets

	for _, field := range []struct {
		model  any
		column string
		output *[]string
	}{
		{&model.Skill{}, "category", &result.Categories},
		{&model.SkillTag{}, "tag", &result.Tags},
	} {
		if err := db.Model(field.model).Where(field.column+" <> ''").Distinct().Order(field.column).Pluck(field.column, field.output).Error; err != nil {
			return result, err
		}
	}
	var sourceRows []struct {
		Key           string
		RepositoryURL string
		UpstreamName  string
		UpstreamURL   string
	}
	if err := db.Model(&model.Skill{}).
		Distinct().
		Select(sourceKeySQL + " AS key, repository_url, upstream_name, upstream_url").
		Scan(&sourceRows).Error; err != nil {
		return result, err
	}

	options := make(map[string]port.SourceOption)
	repositoryNames := make(map[string]map[string]bool)
	for _, row := range sourceRows {
		label := strings.TrimSpace(row.UpstreamName)
		if row.RepositoryURL != "" {
			repository := strings.TrimPrefix(strings.TrimPrefix(row.Key, "repo:"), "https://github.com/")
			if label != "" {
				if repositoryNames[row.Key] == nil {
					repositoryNames[row.Key] = make(map[string]bool)
				}
				repositoryNames[row.Key][label] = true
			}
			label = repository
		} else if label == "" {
			label = strings.TrimSpace(row.UpstreamURL)
			label = strings.TrimPrefix(strings.TrimPrefix(label, "https://"), "http://")
			if label == "" {
				label = "未标注"
			}
		}
		options[row.Key] = port.SourceOption{
			Key:   row.Key,
			Label: label,
		}
	}
	for key, names := range repositoryNames {
		if len(names) == 1 {
			for name := range names {
				option := options[key]
				if name != option.Label {
					option.Label = name + " (" + option.Label + ")"
				}
				options[key] = option
			}
		}
	}
	for _, option := range options {
		result.SourceOptions = append(result.SourceOptions, option)
	}
	slices.SortFunc(result.SourceOptions, func(a, b port.SourceOption) int {
		if c := strings.Compare(a.Label, b.Label); c != 0 {
			return c
		}
		return strings.Compare(a.Key, b.Key)
	})
	return result, nil
}

func notFound(err error) error {
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return port.ErrNotFound
	}
	return err
}

func (tx libraryTx) Skill(id string) (domain.SkillSnapshot, error) {
	var row model.Skill
	err := tx.db.Take(&row, "id = ?", id).Error
	return domain.SkillSnapshot(row), notFound(err)
}

func (tx libraryTx) SkillBySource(key string) (domain.SkillSnapshot, error) {
	var row model.Skill
	err := tx.db.Take(&row, "source_key = ?", key).Error
	if errors.Is(err, gorm.ErrRecordNotFound) && key != "" {
		aliases := tx.db.Model(&model.SkillSourceAlias{}).Select("skill_id").Where("source_key = ?", key)
		err = tx.db.Take(&row, "id IN (?)", aliases).Error
	}
	return domain.SkillSnapshot(row), notFound(err)
}

func (tx libraryTx) SkillNameConflict(name, excludeID string) (bool, error) {
	var count int64
	err := tx.db.Model(&model.Skill{}).
		Where("lower(name) = lower(?) AND id <> ?", name, excludeID).
		Count(&count).Error
	return count > 0, err
}

func (tx libraryTx) Version(skill, id string) (domain.SkillVersionSnapshot, error) {
	db := tx.db
	if skill != "" {
		db = db.Where("skill_id = ?", skill)
	}

	var row model.SkillVersion
	err := db.Take(&row, "id = ?", id).Error
	return domain.SkillVersionSnapshot(row), notFound(err)
}

func (tx libraryTx) MatchingVersion(skill, commit, digest string) (domain.SkillVersionSnapshot, error) {
	db := tx.db.Where("skill_id = ?", skill)
	if commit == "" {
		db = db.Where("content_digest = ?", digest)
	} else {
		db = db.Where("commit_sha = ? AND (content_digest = ? OR content_digest = '')", commit, digest)
	}

	var row model.SkillVersion
	err := db.Take(&row).Error
	return domain.SkillVersionSnapshot(row), notFound(err)
}

func (tx libraryTx) SkillVersions(skill string) ([]domain.SkillVersionSnapshot, error) {
	var rows []model.SkillVersion
	err := tx.db.Where("skill_id = ?", skill).Order("id").Find(&rows).Error
	return versionSnapshots(rows), err
}

func (tx libraryTx) SkillTags(skill string) ([]string, error) {
	var tags []string
	err := tx.db.Model(&model.SkillTag{}).Where("skill_id = ?", skill).Order("tag").Pluck("tag", &tags).Error
	return tags, err
}

func (tx libraryTx) MoveVersion(version domain.SkillVersionSnapshot) error {
	return tx.db.Model(&model.SkillVersion{}).Where("id = ?", version.ID).Updates(map[string]any{
		"skill_id":            version.SkillId,
		"upstream_commit":     version.UpstreamCommit,
		"upstream_repository": version.UpstreamRepository,
		"upstream_path":       version.UpstreamPath,
	}).Error
}

func (tx libraryTx) CreateSourceAlias(alias port.SourceAlias) error {
	id, err := uuid.NewV7()
	if err != nil {
		return err
	}

	return tx.db.Create(&model.SkillSourceAlias{
		ID:        domain.SkillSourceAliasID(id.String()),
		SkillId:   alias.SkillID,
		SourceKey: alias.SourceKey,
	}).Error
}

func (tx libraryTx) MoveSourceAliases(source, target string) error {
	return tx.db.Model(&model.SkillSourceAlias{}).Where("skill_id = ?", source).Update("skill_id", target).Error
}

func (tx libraryTx) BackupData() (port.LibraryData, error) {
	var data port.LibraryData
	var skills []model.Skill
	var tags []model.SkillTag
	var versions []model.SkillVersion
	var aliases []model.SkillSourceAlias
	var updateEntries []model.GitHubUpdateEntry
	if err := tx.db.Order("id").Find(&skills).Error; err != nil {
		return data, err
	}

	if err := tx.db.Order("id").Find(&tags).Error; err != nil {
		return data, err
	}

	if err := tx.db.Order("id").Find(&versions).Error; err != nil {
		return data, err
	}

	if err := tx.db.Order("source_key").Find(&aliases).Error; err != nil {
		return data, err
	}

	if err := tx.db.Order("id").Find(&updateEntries).Error; err != nil {
		return data, err
	}

	for _, entry := range updateEntries {
		data.GitHubUpdatePolicies = append(data.GitHubUpdatePolicies, port.GitHubUpdatePolicy{
			SkillID:   string(entry.ID),
			Policy:    entry.Policy,
			SourceRef: entry.SourceRef,
		})
	}
	for _, skill := range skills {
		data.Skills = append(data.Skills, domain.SkillSnapshot(skill))
	}
	for _, tag := range tags {
		data.Tags = append(data.Tags, domain.SkillTagSnapshot(tag))
	}
	data.Versions = versionSnapshots(versions)
	for _, alias := range aliases {
		data.Aliases = append(data.Aliases, port.SourceAlias{
			SkillID:   alias.SkillId,
			SourceKey: alias.SourceKey,
		})
	}
	return data, nil
}

func (tx libraryTx) CreateGitHubUpdatePolicy(policy port.GitHubUpdatePolicy) error {
	entry := model.GitHubUpdateEntry{
		ID:        domain.GitHubUpdateEntryID(policy.SkillID),
		Policy:    policy.Policy,
		SourceRef: policy.SourceRef,
	}
	return tx.db.Create(&entry).Error
}

func (tx libraryTx) CreateTag(tag domain.SkillTagSnapshot) error {
	row := model.SkillTag(tag)
	return tx.db.Create(&row).Error
}

func (tx libraryTx) CreateSkill(skill domain.SkillSnapshot) error {
	row := model.Skill(skill)
	return tx.db.Create(&row).Error
}

func (tx libraryTx) CreateVersion(version domain.SkillVersionSnapshot) error {
	row := model.SkillVersion(version)
	return tx.db.Create(&row).Error
}

func (tx libraryTx) UpdateSkill(skill domain.SkillSnapshot, fields ...string) error {
	return tx.db.Model(&model.Skill{}).Where("id = ?", skill.ID).Updates(mapper.SkillFields(skill, fields)).Error
}

func (tx libraryTx) ChangeTags(skill string, clear bool, add, remove []string) error {
	query := tx.db.Where("skill_id = ?", skill)
	switch {
	case clear:
		if err := query.Delete(&model.SkillTag{}).Error; err != nil {
			return err
		}
	case len(remove) > 0:
		if err := query.Where("tag IN ?", remove).Delete(&model.SkillTag{}).Error; err != nil {
			return err
		}
	}

	for _, tag := range add {
		id, err := uuid.NewV7()
		if err != nil {
			return err
		}

		now := core.Now()
		row := model.SkillTag{
			ID:         domain.SkillTagID(id.String()),
			SkillId:    skill,
			Tag:        tag,
			CreateTime: now,
			UpdateTime: now,
		}
		if err := tx.db.Clauses(clause.OnConflict{DoNothing: true}).Create(&row).Error; err != nil {
			return err
		}
	}
	return nil
}

func (tx libraryTx) DeleteVersion(version domain.SkillVersionSnapshot) error {
	row := model.SkillVersion(version)
	return tx.db.Delete(&row).Error
}

func (tx libraryTx) DeleteSkill(skill domain.SkillSnapshot) ([]string, error) {
	id := string(skill.ID)
	var versions []string
	if err := tx.db.Model(&model.SkillVersion{}).Where("skill_id = ?", id).Pluck("id", &versions).Error; err != nil {
		return nil, err
	}

	if err := tx.db.Where("skill_id = ?", id).Delete(&model.SkillVersion{}).Error; err != nil {
		return nil, err
	}

	if err := tx.db.Where("skill_id = ?", id).Delete(&model.SkillTag{}).Error; err != nil {
		return nil, err
	}

	if err := tx.db.Where("skill_id = ?", id).Delete(&model.SkillSourceAlias{}).Error; err != nil {
		return nil, err
	}

	if err := tx.db.Where("id = ?", id).Delete(&model.GitHubUpdateEntry{}).Error; err != nil {
		return nil, err
	}

	row := model.Skill(skill)
	return versions, tx.db.Delete(&row).Error
}
