package mcpserver

import (
	"context"
	"errors"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/safecount"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	maxSummaryDescriptionRunes  = 120
	maxKeywordInputItems        = 100
	maxDistinctKeywords         = 30
	maxKeywordLength            = 240
	maxFilterItems              = 100
	maxMultiKeywordResults      = 100
	defaultMultiKeywordPageSize = 50
	maxFilePathLength           = 2048
	minDiscoveryQueryRunes      = 2
	maxDiscoveryQueryRunes      = 200
	defaultDiscoveryLimit       = 10
	maxDiscoveryLimit           = 20
)

type searchInput struct {
	Keywords   []string `json:"keywords,omitempty" jsonschema:"Search keywords (OR-matched against name, description, purpose or tags)"`
	Categories []string `json:"categories,omitempty" jsonschema:"Filter by category; pass \"\" to match uncategorized skills (AND with tags)"`
	Tags       []string `json:"tags,omitempty" jsonschema:"Filter by tags; pass \"\" to match untagged skills (AND with categories)"`
	PageSize   int32    `json:"pageSize,omitempty" jsonschema:"Number of results, between 1 and 100 (use 100 when browsing)"`
	PageToken  string   `json:"pageToken,omitempty" jsonschema:"Token returned by a previous search (only supported with 0 or 1 keyword)"`
}

type skillSummary struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Purpose  string   `json:"purpose,omitempty"`
	Category string   `json:"category,omitempty"`
	Tags     []string `json:"tags,omitempty"`
}

type searchResponse struct {
	Skills        []skillSummary `json:"skills"`
	TotalCount    int32          `json:"totalCount"`
	NextPageToken string         `json:"nextPageToken"`
	Truncated     bool           `json:"truncated,omitempty"`
}

type facetsResponse struct {
	Categories []string `json:"categories"`
	Tags       []string `json:"tags"`
}

type skillInput struct {
	SkillID string `json:"skillId" jsonschema:"Skill ID"`
}

type skillDetail struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Description      string   `json:"description,omitempty"`
	Purpose          string   `json:"purpose,omitempty"`
	Category         string   `json:"category,omitempty"`
	Tags             []string `json:"tags,omitempty"`
	DefaultVersionID string   `json:"defaultVersionId,omitempty"`
	Revision         string   `json:"revision,omitempty"`
}

type versionsInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID"`
	PageSize  int32  `json:"pageSize,omitempty" jsonschema:"Number of results, between 1 and 100"`
	PageToken string `json:"pageToken,omitempty" jsonschema:"Token returned by a previous request"`
}

type versionSummary struct {
	ID                 string `json:"id"`
	Name               string `json:"name,omitempty"`
	Notes              string `json:"notes,omitempty"`
	SourceRef          string `json:"sourceRef,omitempty"`
	CommitSHA          string `json:"commitSha,omitempty"`
	ContentDigest      string `json:"contentDigest,omitempty"`
	Available          bool   `json:"available"`
	UpstreamCommit     string `json:"upstreamCommit,omitempty"`
	UpstreamRepository string `json:"upstreamRepository,omitempty"`
	UpstreamPath       string `json:"upstreamPath,omitempty"`
	CreateTime         string `json:"createTime,omitempty"`
}

type versionsResponse struct {
	Versions      []versionSummary `json:"versions"`
	NextPageToken string           `json:"nextPageToken"`
}

type versionFilesInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID"`
	VersionID string `json:"versionId,omitempty" jsonschema:"Version ID (optional; defaults to the skill's defaultVersionId)"`
}

type versionFilesResponse struct {
	VersionID   string   `json:"versionId"`
	Description string   `json:"description,omitempty"`
	Files       []string `json:"files"`
}

type fileInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID"`
	VersionID string `json:"versionId,omitempty" jsonschema:"Version ID (optional; defaults to the skill's defaultVersionId)"`
	Path      string `json:"path" jsonschema:"Relative path in the skill version (for example SKILL.md)"`
}

type fileResponse struct {
	VersionID string `json:"versionId"`
	Text      string `json:"text"`
	Size      int32  `json:"size"`
	Binary    bool   `json:"binary"`
	TooLarge  bool   `json:"tooLarge"`
}

type discoverySearchInput struct {
	Query string `json:"query" jsonschema:"Search query for skills.sh (2-200 characters)"`
	Limit int    `json:"limit,omitempty" jsonschema:"Maximum number of results, between 1 and 20"`
}

type discoverySkillSummary struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Source   string `json:"source"`
	Installs int64  `json:"installs"`
}

type discoverySearchResponse struct {
	Skills []discoverySkillSummary `json:"skills"`
}

func registerLibraryTools(server *mcp.Server, library Library) {
	mcp.AddTool(
		server,
		readOnlyTool(
			"search_skills",
			"Search the skillhub library and return compact skill summaries (use get_skill for full description and version details). Pass keywords to OR-match multiple terms, or leave keywords, categories and tags empty to browse with pagination. Include \"\" in categories or tags to match uncategorized or untagged skills; to find skills missing either, run two calls in parallel.",
		),
		func(ctx context.Context, _ *mcp.CallToolRequest, in searchInput) (*mcp.CallToolResult, any, error) {
			return handleSearchSkills(ctx, library, in)
		},
	)

	mcp.AddTool(
		server,
		readOnlyTool(
			"list_skill_facets",
			"List existing categories and tags in the skillhub library to reuse consistent naming when searching or organizing metadata.",
		),
		func(ctx context.Context, _ *mcp.CallToolRequest, _ struct{}) (*mcp.CallToolResult, any, error) {
			return handleListFacets(ctx, library)
		},
	)

	mcp.AddTool(
		server,
		readOnlyTool("get_skill", "Read a skill's metadata and default version."),
		func(ctx context.Context, _ *mcp.CallToolRequest, in skillInput) (*mcp.CallToolResult, any, error) {
			return handleGetSkill(ctx, library, in)
		},
	)

	mcp.AddTool(
		server,
		readOnlyTool("list_skill_versions", "List saved versions of a skill."),
		func(ctx context.Context, _ *mcp.CallToolRequest, in versionsInput) (*mcp.CallToolResult, any, error) {
			return handleListVersions(ctx, library, in)
		},
	)

	mcp.AddTool(
		server,
		readOnlyTool("list_skill_files", "List files in a saved skill version (defaults to defaultVersionId when versionId is omitted)."),
		func(ctx context.Context, _ *mcp.CallToolRequest, in versionFilesInput) (*mcp.CallToolResult, any, error) {
			return handleListFiles(ctx, library, in)
		},
	)

	mcp.AddTool(
		server,
		readOnlyTool("read_skill_file", "Read a text file from a saved skill version (defaults to defaultVersionId when versionId is omitted)."),
		func(ctx context.Context, _ *mcp.CallToolRequest, in fileInput) (*mcp.CallToolResult, any, error) {
			return handleReadFile(ctx, library, in)
		},
	)

	mcp.AddTool(
		server,
		readOnlyTool("search_discovery_skills", "Search public skills on skills.sh to recommend skills not yet in the local library."),
		func(ctx context.Context, _ *mcp.CallToolRequest, in discoverySearchInput) (*mcp.CallToolResult, any, error) {
			return handleSearchDiscovery(ctx, library, in)
		},
	)
}

func handleSearchSkills(ctx context.Context, library Library, in searchInput) (*mcp.CallToolResult, any, error) {
	keywords, err := normalizeKeywords(in.Keywords)
	if err != nil {
		return nil, nil, err
	}

	if err := validatePage(in.PageSize, in.PageToken); err != nil {
		return nil, nil, err
	}

	if len(keywords) > 1 && in.PageToken != "" {
		return nil, nil, errors.New("多关键词检索不支持 pageToken 分页，请拆批或使用单关键词")
	}

	if len(in.Categories) > maxFilterItems || len(in.Tags) > maxFilterItems {
		return nil, nil, errors.New("categories 与 tags 过滤项各自最多支持 100 个")
	}

	if len(keywords) <= 1 {
		keyword := ""
		if len(keywords) == 1 {
			keyword = keywords[0]
		}

		response, err := library.ListSkills(ctx, &pb.ListSkillsRequest{
			Keyword:    keyword,
			Categories: in.Categories,
			Tags:       in.Tags,
			PageSize:   in.PageSize,
			PageToken:  in.PageToken,
		})
		if err != nil {
			return libraryErrorResult()
		}

		skills := make([]skillSummary, 0, len(response.GetSkills()))
		for _, skill := range response.GetSkills() {
			if skill != nil {
				skills = append(skills, viewSkillSummary(skill))
			}
		}

		return jsonResult(searchResponse{
			Skills:        skills,
			TotalCount:    response.GetTotalCount(),
			NextPageToken: response.GetNextPageToken(),
		})
	}

	pageSize := in.PageSize
	if pageSize == 0 {
		pageSize = defaultMultiKeywordPageSize
	}

	seen := make(map[string]struct{})
	skills := make([]skillSummary, 0)
	truncated := false

	for _, keyword := range keywords {
		response, err := library.ListSkills(ctx, &pb.ListSkillsRequest{
			Keyword:    keyword,
			Categories: in.Categories,
			Tags:       in.Tags,
			PageSize:   pageSize,
		})
		if err != nil {
			return libraryErrorResult()
		}

		for _, skill := range response.GetSkills() {
			if skill == nil {
				continue
			}
			if _, dup := seen[skill.GetId()]; dup {
				continue
			}
			if len(skills) >= maxMultiKeywordResults {
				truncated = true
				break
			}
			seen[skill.GetId()] = struct{}{}
			skills = append(skills, viewSkillSummary(skill))
		}

		if truncated {
			break
		}
	}

	return jsonResult(searchResponse{
		Skills:        skills,
		TotalCount:    safecount.Int32(int64(len(skills))),
		NextPageToken: "",
		Truncated:     truncated,
	})
}

func handleListFacets(ctx context.Context, library Library) (*mcp.CallToolResult, any, error) {
	response, err := library.ListFacets(ctx, &pb.ListFacetsRequest{})
	if err != nil {
		return libraryErrorResult()
	}

	return jsonResult(facetsResponse{
		Categories: nonNullStrings(response.GetCategories()),
		Tags:       nonNullStrings(response.GetTags()),
	})
}

func handleGetSkill(ctx context.Context, library Library, in skillInput) (*mcp.CallToolResult, any, error) {
	skillID, err := parseUUID(in.SkillID, "skillId")
	if err != nil {
		return nil, nil, err
	}

	response, err := library.GetSkill(ctx, &pb.GetSkillRequest{SkillId: skillID})
	if err != nil || response.GetSkill() == nil {
		return libraryErrorResult()
	}

	return jsonResult(viewSkillDetail(response.GetSkill()))
}

func handleListVersions(ctx context.Context, library Library, in versionsInput) (*mcp.CallToolResult, any, error) {
	skillID, err := parseUUID(in.SkillID, "skillId")
	if err != nil {
		return nil, nil, err
	}

	if err := validatePage(in.PageSize, in.PageToken); err != nil {
		return nil, nil, err
	}

	response, err := library.ListVersions(ctx, &pb.ListVersionsRequest{
		SkillId:   skillID,
		PageSize:  in.PageSize,
		PageToken: in.PageToken,
	})
	if err != nil {
		return libraryErrorResult()
	}

	versions := make([]versionSummary, 0, len(response.GetVersions()))
	for _, version := range response.GetVersions() {
		if version != nil {
			versions = append(versions, viewVersionSummary(version))
		}
	}

	return jsonResult(versionsResponse{
		Versions:      versions,
		NextPageToken: response.GetNextPageToken(),
	})
}

func handleListFiles(ctx context.Context, library Library, in versionFilesInput) (*mcp.CallToolResult, any, error) {
	skillID, err := parseUUID(in.SkillID, "skillId")
	if err != nil {
		return nil, nil, err
	}

	targetVersionID, err := resolveVersionID(ctx, library, skillID, in.VersionID)
	if err != nil {
		return nil, nil, err
	}

	response, err := library.GetVersionContent(ctx, &pb.GetVersionContentRequest{
		SkillId:   skillID,
		VersionId: targetVersionID,
	})
	if err != nil {
		return libraryErrorResult()
	}

	return jsonResult(versionFilesResponse{
		VersionID:   targetVersionID,
		Description: response.GetDescription(),
		Files:       nonNullStrings(response.GetFiles()),
	})
}

func handleReadFile(ctx context.Context, library Library, in fileInput) (*mcp.CallToolResult, any, error) {
	skillID, err := parseUUID(in.SkillID, "skillId")
	if err != nil {
		return nil, nil, err
	}

	if strings.TrimSpace(in.Path) == "" || len(in.Path) > maxFilePathLength {
		return nil, nil, errors.New("path 不能为空且长度不超过 2048 字符")
	}

	targetVersionID, err := resolveVersionID(ctx, library, skillID, in.VersionID)
	if err != nil {
		return nil, nil, err
	}

	response, err := library.GetVersionFile(ctx, &pb.GetVersionFileRequest{
		SkillId:   skillID,
		VersionId: targetVersionID,
		Path:      in.Path,
	})
	if err != nil {
		return libraryErrorResult()
	}

	return jsonResult(fileResponse{
		VersionID: targetVersionID,
		Text:      response.GetText(),
		Size:      response.GetSize(),
		Binary:    response.GetBinary(),
		TooLarge:  response.GetTooLarge(),
	})
}

func handleSearchDiscovery(ctx context.Context, library Library, in discoverySearchInput) (*mcp.CallToolResult, any, error) {
	query := strings.TrimSpace(in.Query)
	runeCount := len([]rune(query))
	if runeCount < minDiscoveryQueryRunes || runeCount > maxDiscoveryQueryRunes {
		return nil, nil, errors.New("搜索词长度需在 2 至 200 个字符之间")
	}

	limit := in.Limit
	if limit <= 0 {
		limit = defaultDiscoveryLimit
	}
	if limit > maxDiscoveryLimit {
		limit = maxDiscoveryLimit
	}

	response, err := library.SearchDiscovery(ctx, &pb.SearchDiscoveryRequest{Query: query})
	if err != nil {
		return nil, nil, errors.New("skills.sh 搜索暂不可用，可跳过外部推荐继续提交方案")
	}

	items := response.GetSkills()
	if len(items) > limit {
		items = items[:limit]
	}

	skills := make([]discoverySkillSummary, 0, len(items))
	for _, item := range items {
		if item == nil {
			continue
		}
		skills = append(skills, discoverySkillSummary{
			ID:       item.GetId(),
			Name:     item.GetName(),
			Source:   item.GetSource(),
			Installs: item.GetInstalls(),
		})
	}

	return jsonResult(discoverySearchResponse{Skills: skills})
}

func resolveVersionID(ctx context.Context, library Library, skillID, rawVersionID string) (string, error) {
	if strings.TrimSpace(rawVersionID) != "" {
		return parseUUID(rawVersionID, "versionId")
	}

	response, err := library.GetSkill(ctx, &pb.GetSkillRequest{SkillId: skillID})
	if err != nil {
		return "", errLibraryOperation
	}

	defaultID := response.GetSkill().GetDefaultVersion().GetId()
	if defaultID == "" {
		return "", errLibraryOperation
	}
	return defaultID, nil
}

func normalizeKeywords(raw []string) ([]string, error) {
	if len(raw) > maxKeywordInputItems {
		return nil, errors.New("keywords 输入项最多支持 100 个，去重后最多支持 30 个关键词")
	}

	seen := make(map[string]struct{}, len(raw))
	keywords := make([]string, 0, len(raw))
	for _, item := range raw {
		kw := strings.TrimSpace(item)
		if kw == "" {
			continue
		}
		if len(kw) > maxKeywordLength {
			return nil, errors.New("单个关键词长度不能超过 240 字符")
		}
		key := strings.ToLower(kw)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		keywords = append(keywords, kw)
		if len(keywords) > maxDistinctKeywords {
			return nil, errors.New("keywords 最多支持 30 个去重关键词")
		}
	}
	return keywords, nil
}

func summarizeDescription(raw string) string {
	collapsed := strings.Join(strings.Fields(raw), " ")
	runes := []rune(collapsed)
	if len(runes) <= maxSummaryDescriptionRunes {
		return collapsed
	}
	return string(runes[:maxSummaryDescriptionRunes]) + "…"
}

func viewSkillSummary(skill *pb.SkillView) skillSummary {
	purpose := strings.TrimSpace(skill.GetPurpose())
	if purpose == "" {
		purpose = summarizeDescription(skill.GetDescription())
	}

	return skillSummary{
		ID:       skill.GetId(),
		Name:     skill.GetName(),
		Purpose:  purpose,
		Category: skill.GetCategory(),
		Tags:     skill.GetTags(),
	}
}

func viewSkillDetail(skill *pb.SkillView) skillDetail {
	detail := skillDetail{
		ID:          skill.GetId(),
		Name:        skill.GetName(),
		Description: skill.GetDescription(),
		Purpose:     skill.GetPurpose(),
		Category:    skill.GetCategory(),
		Tags:        skill.GetTags(),
		Revision:    skill.GetRevision(),
	}
	if skill.GetDefaultVersion() != nil {
		detail.DefaultVersionID = skill.GetDefaultVersion().GetId()
	}
	return detail
}

func viewVersionSummary(version *pb.VersionView) versionSummary {
	summary := versionSummary{
		ID:                 version.GetId(),
		Name:               version.GetName(),
		Notes:              version.GetNotes(),
		SourceRef:          version.GetSourceRef(),
		CommitSHA:          version.GetCommitSha(),
		ContentDigest:      version.GetContentDigest(),
		Available:          version.GetAvailable(),
		UpstreamCommit:     version.GetUpstreamCommit(),
		UpstreamRepository: version.GetUpstreamRepository(),
		UpstreamPath:       version.GetUpstreamPath(),
	}
	if version.GetCreateTime() != nil {
		summary.CreateTime = version.GetCreateTime().Format()
	}
	return summary
}
