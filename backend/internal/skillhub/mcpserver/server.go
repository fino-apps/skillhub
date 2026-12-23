// Package mcpserver exposes the skill library through MCP tools.
package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Library is the portion of the application service exposed to MCP clients.
type Library interface {
	ListSkills(context.Context, *pb.ListSkillsRequest) (*pb.ListSkillsResponse, error)
	ListFacets(context.Context, *pb.ListFacetsRequest) (*pb.ListFacetsResponse, error)
	GetSkill(context.Context, *pb.GetSkillRequest) (*pb.GetSkillResponse, error)
	ListVersions(context.Context, *pb.ListVersionsRequest) (*pb.ListVersionsResponse, error)
	GetVersionContent(context.Context, *pb.GetVersionContentRequest) (*pb.GetVersionContentResponse, error)
	GetVersionFile(context.Context, *pb.GetVersionFileRequest) (*pb.GetVersionFileResponse, error)
	SearchDiscovery(context.Context, *pb.SearchDiscoveryRequest) (*pb.SearchDiscoveryResponse, error)
}

type MetadataWriter interface {
	OrganizeFromMCP(context.Context, []service.MetadataChange) error
}

type RecommendationWriter interface {
	Get(ctx context.Context, id, projectPath string) (service.ProjectRecommendationRecord, error)
	Submit(context.Context, service.ProjectRecommendationInput) (service.SubmitRecommendationResult, error)
}

type getRecommendationInput struct {
	ProjectPath string `json:"projectPath" jsonschema:"Absolute path to the target project directory"`
}

type metadataChange struct {
	SkillID    string   `json:"skillId"`
	Revision   string   `json:"revision"`
	Category   *string  `json:"category,omitempty"`
	Purpose    *string  `json:"purpose,omitempty"`
	AddTags    []string `json:"addTags,omitempty"`
	RemoveTags []string `json:"removeTags,omitempty"`
}

type organizeInput struct {
	Changes []metadataChange `json:"changes"`
}

type searchInput struct {
	Keywords   []string `json:"keywords,omitempty" jsonschema:"Search keywords (OR-matched against name, description, purpose or tags)"`
	Categories []string `json:"categories,omitempty" jsonschema:"Filter by category; pass \"\" to match uncategorized skills (AND with tags)"`
	Tags       []string `json:"tags,omitempty" jsonschema:"Filter by tags; pass \"\" to match untagged skills (AND with categories)"`
	PageSize   int32    `json:"pageSize,omitempty" jsonschema:"Number of results, between 1 and 100 (use 100 when browsing)"`
	PageToken  string   `json:"pageToken,omitempty" jsonschema:"Token returned by a previous search (only supported with 0 or 1 keyword)"`
}

type skillInput struct {
	SkillID string `json:"skillId" jsonschema:"Skill ID"`
}

type versionsInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID"`
	PageSize  int32  `json:"pageSize,omitempty" jsonschema:"Number of results, between 1 and 100"`
	PageToken string `json:"pageToken,omitempty" jsonschema:"Token returned by a previous request"`
}

type versionInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID"`
	VersionID string `json:"versionId" jsonschema:"Version ID"`
}

type fileInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID"`
	VersionID string `json:"versionId" jsonschema:"Version ID"`
	Path      string `json:"path" jsonschema:"Relative path in the skill version"`
}

type discoverySearchInput struct {
	Query string `json:"query" jsonschema:"Search query for skills.sh (2-200 characters)"`
	Limit int    `json:"limit,omitempty" jsonschema:"Maximum number of results, between 1 and 20"`
}

const maxSummaryDescriptionRunes = 120

type localSkillRecommendationInput struct {
	SkillID   string `json:"skillId" jsonschema:"Skill ID from search_skills"`
	SkillName string `json:"skillName,omitempty" jsonschema:"Optional skill name fallback if skillId has a typo"`
	Priority  string `json:"priority" jsonschema:"Priority level: high, medium, or low"`
	Reason    string `json:"reason" jsonschema:"Why this skill fits the project"`
}

type discoverySkillRecommendationInput struct {
	ExternalID string `json:"externalId" jsonschema:"Skill id returned by search_discovery_skills"`
	Name       string `json:"name" jsonschema:"Skill name"`
	Source     string `json:"source" jsonschema:"Skill source repository or owner"`
	Reason     string `json:"reason" jsonschema:"Why this external skill fits the project"`
}

type customSkillProposalInput struct {
	SuggestedName string   `json:"suggestedName" jsonschema:"Suggested skill directory name"`
	Purpose       string   `json:"purpose" jsonschema:"What the custom skill does and when it triggers"`
	KeyRules      []string `json:"keyRules,omitempty" jsonschema:"Core rules or steps to include"`
	Reason        string   `json:"reason" jsonschema:"Why existing or general skills do not cover this"`
}

type existingSkillAssessmentInput struct {
	Name               string `json:"name" jsonschema:"Installed skill directory name"`
	Directory          string `json:"directory" jsonschema:"Skill directory relative to project root, such as .agents/skills or .claude/skills"`
	Verdict            string `json:"verdict" jsonschema:"Assessment verdict: keep, remove, or replace"`
	Reason             string `json:"reason" jsonschema:"Why this existing skill should be kept, removed, or replaced"`
	ReplacementSkillID string `json:"replacementSkillId,omitempty" jsonschema:"Optional local skillhub skill ID when verdict is replace"`
	ReplacementName    string `json:"replacementName,omitempty" jsonschema:"Optional replacement skill name when verdict is replace"`
}

type submitRecommendationInput struct {
	ProjectPath     string                              `json:"projectPath" jsonschema:"Absolute path to the target project directory"`
	ProjectName     string                              `json:"projectName,omitempty" jsonschema:"Display name for the project"`
	SourceClient    string                              `json:"sourceClient,omitempty" jsonschema:"Client name such as codex, claude, gemini or antigravity"`
	ProjectTags     []string                            `json:"projectTags,omitempty" jsonschema:"Detected technology stack or domain tags"`
	Summary         string                              `json:"summary,omitempty" jsonschema:"Short summary of the recommendation plan"`
	ExistingSkills  []existingSkillAssessmentInput      `json:"existingSkills,omitempty" jsonschema:"Audit of skills already installed in the project with keep, remove, or replace verdicts"`
	LocalSkills     []localSkillRecommendationInput     `json:"localSkills,omitempty" jsonschema:"Recommended skills from the local skillhub library"`
	DiscoverySkills []discoverySkillRecommendationInput `json:"discoverySkills,omitempty" jsonschema:"Recommended skills found via search_discovery_skills on skills.sh"`
	CustomProposals []customSkillProposalInput          `json:"customProposals,omitempty" jsonschema:"Optional proposals for new project-specific custom skills. Leave empty if existing or general skills already cover the project or if the rules belong in AGENTS.md; do not duplicate skills already present in the project."`
}

type skillSummary struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Purpose  string   `json:"purpose,omitempty"`
	Category string   `json:"category,omitempty"`
	Tags     []string `json:"tags,omitempty"`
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

func toProjectRecommendationInput(in submitRecommendationInput) service.ProjectRecommendationInput {
	localSkills := make([]service.LocalSkillRecommendation, 0, len(in.LocalSkills))
	for _, item := range in.LocalSkills {
		localSkills = append(localSkills, service.LocalSkillRecommendation{
			SkillID:   item.SkillID,
			SkillName: item.SkillName,
			Priority:  item.Priority,
			Reason:    item.Reason,
		})
	}

	discoverySkills := make([]service.DiscoverySkillRecommendation, 0, len(in.DiscoverySkills))
	for _, item := range in.DiscoverySkills {
		discoverySkills = append(discoverySkills, service.DiscoverySkillRecommendation{
			ExternalID: item.ExternalID,
			Name:       item.Name,
			Source:     item.Source,
			Reason:     item.Reason,
		})
	}

	customProposals := make([]service.CustomSkillProposal, 0, len(in.CustomProposals))
	for _, item := range in.CustomProposals {
		customProposals = append(customProposals, service.CustomSkillProposal{
			SuggestedName: item.SuggestedName,
			Purpose:       item.Purpose,
			KeyRules:      item.KeyRules,
			Reason:        item.Reason,
		})
	}

	existingSkills := make([]service.ExistingSkillAssessment, 0, len(in.ExistingSkills))
	for _, item := range in.ExistingSkills {
		existingSkills = append(existingSkills, service.ExistingSkillAssessment{
			Name:               item.Name,
			Directory:          item.Directory,
			Verdict:            item.Verdict,
			Reason:             item.Reason,
			ReplacementSkillID: item.ReplacementSkillID,
			ReplacementName:    item.ReplacementName,
		})
	}

	return service.ProjectRecommendationInput{
		ProjectPath:     in.ProjectPath,
		ProjectName:     in.ProjectName,
		SourceClient:    in.SourceClient,
		ProjectTags:     in.ProjectTags,
		Summary:         in.Summary,
		LocalSkills:     localSkills,
		DiscoverySkills: discoverySkills,
		CustomProposals: customProposals,
		ExistingSkills:  existingSkills,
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

func result(value any, err error) (*mcp.CallToolResult, any, error) {
	if err != nil {
		return nil, nil, errors.New("技能库操作失败，请检查输入或技能是否存在")
	}

	data, err := json.Marshal(value)
	if err != nil {
		return nil, nil, errors.New("无法生成技能库响应")
	}

	return &mcp.CallToolResult{
		Content: []mcp.Content{&mcp.TextContent{Text: string(data)}},
	}, nil, nil
}

func validPage(size int32, token string) bool {
	return size >= 0 && size <= 100 && len(token) <= 512
}

func normalizeKeywords(raw []string) ([]string, bool) {
	if len(raw) > 100 {
		return nil, false
	}

	seen := make(map[string]struct{}, len(raw))
	keywords := make([]string, 0, len(raw))
	for _, item := range raw {
		kw := strings.TrimSpace(item)
		if kw == "" {
			continue
		}
		if len(kw) > 240 {
			return nil, false
		}
		key := strings.ToLower(kw)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		keywords = append(keywords, kw)
		if len(keywords) > 30 {
			return nil, false
		}
	}
	return keywords, true
}

func handleSearchSkills(ctx context.Context, library Library, in searchInput) (*mcp.CallToolResult, any, error) {
	keywords, ok := normalizeKeywords(in.Keywords)
	if !ok {
		return nil, nil, errors.New("keywords 最多支持 30 个去重关键词，且单个长度不超过 240 字符")
	}
	if !validPage(in.PageSize, in.PageToken) {
		return nil, nil, errors.New("pageSize 需在 0 至 100 之间，且 pageToken 长度不超过 512")
	}
	if len(keywords) > 1 && in.PageToken != "" {
		return nil, nil, errors.New("多关键词检索不支持 pageToken 分页，请拆批或使用单关键词")
	}
	if len(in.Categories) > 100 || len(in.Tags) > 100 {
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
			return result(nil, err)
		}

		skills := make([]skillSummary, 0, len(response.GetSkills()))
		for _, skill := range response.GetSkills() {
			if skill != nil {
				skills = append(skills, viewSkillSummary(skill))
			}
		}
		return result(map[string]any{
			"skills":        skills,
			"totalCount":    response.GetTotalCount(),
			"nextPageToken": response.GetNextPageToken(),
		}, nil)
	}

	pageSize := in.PageSize
	if pageSize == 0 {
		pageSize = 50
	}

	seen := make(map[string]struct{})
	skills := make([]skillSummary, 0)
	for _, keyword := range keywords {
		response, err := library.ListSkills(ctx, &pb.ListSkillsRequest{
			Keyword:    keyword,
			Categories: in.Categories,
			Tags:       in.Tags,
			PageSize:   pageSize,
		})
		if err != nil {
			return result(nil, err)
		}
		for _, skill := range response.GetSkills() {
			if skill == nil {
				continue
			}
			if _, dup := seen[skill.GetId()]; dup {
				continue
			}
			seen[skill.GetId()] = struct{}{}
			skills = append(skills, viewSkillSummary(skill))
		}
	}

	return result(map[string]any{
		"skills":        skills,
		"totalCount":    len(skills),
		"nextPageToken": "",
	}, nil)
}

func validID(id string) bool {
	_, err := uuid.Parse(id)
	return err == nil && len(id) == 36
}

// New builds a server without starting a transport or any background worker.
func New(library Library, writer MetadataWriter, recommendations RecommendationWriter) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{
		Name:    "skillhub",
		Version: "1.0.0",
	}, nil)

	tool := func(name, description string) *mcp.Tool {
		return &mcp.Tool{
			Name:        name,
			Description: description,
			Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true},
		}
	}

	mcp.AddTool(server, tool("search_skills", "Search the skillhub library and return compact skill summaries (use get_skill for full description and version details). Pass keywords to OR-match multiple terms, or leave keywords, categories and tags empty to browse with pagination. Include \"\" in categories or tags to match uncategorized or untagged skills; to find skills missing either, run two calls in parallel."), func(ctx context.Context, _ *mcp.CallToolRequest, in searchInput) (*mcp.CallToolResult, any, error) {
		return handleSearchSkills(ctx, library, in)
	})

	mcp.AddTool(server, tool("list_skill_facets", "List existing categories and tags in the skillhub library to reuse consistent naming when searching or organizing metadata."), func(ctx context.Context, _ *mcp.CallToolRequest, _ struct{}) (*mcp.CallToolResult, any, error) {
		response, err := library.ListFacets(ctx, &pb.ListFacetsRequest{})
		if err != nil {
			return result(nil, err)
		}

		return result(map[string]any{
			"categories": response.GetCategories(),
			"tags":       response.GetTags(),
		}, nil)
	})

	mcp.AddTool(server, tool("get_skill", "Read a skill's metadata and default version."), func(ctx context.Context, _ *mcp.CallToolRequest, in skillInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) {
			return result(nil, errors.New("invalid ID"))
		}

		response, err := library.GetSkill(ctx, &pb.GetSkillRequest{SkillId: in.SkillID})
		if err != nil {
			return result(nil, err)
		}
		if response.GetSkill() == nil {
			return result(nil, errors.New("not found"))
		}

		return result(viewSkillDetail(response.GetSkill()), nil)
	})

	mcp.AddTool(server, tool("list_skill_versions", "List saved versions of a skill."), func(ctx context.Context, _ *mcp.CallToolRequest, in versionsInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) || !validPage(in.PageSize, in.PageToken) {
			return result(nil, errors.New("invalid input"))
		}

		response, err := library.ListVersions(ctx, &pb.ListVersionsRequest{
			SkillId:   in.SkillID,
			PageSize:  in.PageSize,
			PageToken: in.PageToken,
		})
		if err != nil {
			return result(nil, err)
		}

		return result(map[string]any{
			"versions":      response.GetVersions(),
			"nextPageToken": response.GetNextPageToken(),
		}, nil)
	})

	mcp.AddTool(server, tool("list_skill_files", "List files in a saved skill version."), func(ctx context.Context, _ *mcp.CallToolRequest, in versionInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) || !validID(in.VersionID) {
			return result(nil, errors.New("invalid ID"))
		}

		response, err := library.GetVersionContent(ctx, &pb.GetVersionContentRequest{
			SkillId:   in.SkillID,
			VersionId: in.VersionID,
		})
		if err != nil {
			return result(nil, err)
		}

		return result(map[string]any{
			"description": response.GetDescription(),
			"files":       response.GetFiles(),
		}, nil)
	})

	mcp.AddTool(server, tool("read_skill_file", "Read a text file from a saved skill version."), func(ctx context.Context, _ *mcp.CallToolRequest, in fileInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) || !validID(in.VersionID) || strings.TrimSpace(in.Path) == "" || len(in.Path) > 2048 {
			return result(nil, errors.New("invalid input"))
		}

		response, err := library.GetVersionFile(ctx, &pb.GetVersionFileRequest{
			SkillId:   in.SkillID,
			VersionId: in.VersionID,
			Path:      in.Path,
		})
		if err != nil {
			return result(nil, err)
		}

		return result(map[string]any{
			"text":     response.GetText(),
			"size":     response.GetSize(),
			"binary":   response.GetBinary(),
			"tooLarge": response.GetTooLarge(),
		}, nil)
	})

	if writer != nil {
		mcp.AddTool(server, &mcp.Tool{
			Name:        "organize_skill_metadata",
			Description: "Update skill category, purpose and tags after the user requests it. Requires a current revision from get_skill and explicit skillhub write access.",
		}, func(ctx context.Context, _ *mcp.CallToolRequest, in organizeInput) (*mcp.CallToolResult, any, error) {
			changes := make([]service.MetadataChange, 0, len(in.Changes))
			for _, change := range in.Changes {
				changes = append(changes, service.MetadataChange{
					SkillID:    change.SkillID,
					Revision:   change.Revision,
					Category:   change.Category,
					Purpose:    change.Purpose,
					AddTags:    change.AddTags,
					RemoveTags: change.RemoveTags,
				})
			}

			if err := writer.OrganizeFromMCP(ctx, changes); err != nil {
				if errors.Is(err, service.ErrMcpWriteDisabled) {
					return nil, nil, errors.New("元数据写权限未开启")
				}
				if errors.Is(err, service.ErrConflict) {
					return nil, nil, errors.New("技能已变化或快照不可用，请重新读取")
				}
				return result(nil, err)
			}

			return result(map[string]int{"updatedCount": len(changes)}, nil)
		})
	}

	mcp.AddTool(server, tool("search_discovery_skills", "Search public skills on skills.sh to recommend skills not yet in the local library."), func(ctx context.Context, _ *mcp.CallToolRequest, in discoverySearchInput) (*mcp.CallToolResult, any, error) {
		query := strings.TrimSpace(in.Query)
		if len([]rune(query)) < 2 || len([]rune(query)) > 200 {
			return nil, nil, errors.New("搜索词长度需在 2 至 200 个字符之间")
		}

		limit := in.Limit
		if limit <= 0 {
			limit = 10
		}
		if limit > 20 {
			limit = 20
		}

		response, err := library.SearchDiscovery(ctx, &pb.SearchDiscoveryRequest{Query: query})
		if err != nil {
			return nil, nil, errors.New("skills.sh 搜索暂不可用，可跳过外部推荐继续提交方案")
		}

		items := response.GetSkills()
		if len(items) > limit {
			items = items[:limit]
		}

		type discoveryView struct {
			ID       string `json:"id"`
			Name     string `json:"name"`
			Source   string `json:"source"`
			Installs int64  `json:"installs"`
		}
		skills := make([]discoveryView, 0, len(items))
		for _, item := range items {
			if item == nil {
				continue
			}
			skills = append(skills, discoveryView{
				ID:       item.GetId(),
				Name:     item.GetName(),
				Source:   item.GetSource(),
				Installs: item.GetInstalls(),
			})
		}

		return result(map[string]any{"skills": skills}, nil)
	})

	if recommendations != nil {
		mcp.AddTool(server, tool("get_project_recommendations", "Read existing skillhub skill recommendations for a project, including dismissed items so re-runs can stay consistent and avoid re-suggesting ignored items."), func(ctx context.Context, _ *mcp.CallToolRequest, in getRecommendationInput) (*mcp.CallToolResult, any, error) {
			record, err := recommendations.Get(ctx, "", in.ProjectPath)
			if err != nil {
				if errors.Is(err, repo.ErrNotFound) {
					return result(map[string]any{
						"found": false,
					}, nil)
				}
				if errors.Is(err, service.ErrInvalid) {
					return nil, nil, err
				}
				return result(nil, err)
			}

			return result(map[string]any{
				"found":          true,
				"recommendation": record,
			}, nil)
		})

		mcp.AddTool(server, &mcp.Tool{
			Name:        "submit_project_recommendations",
			Description: "Submit an existing-skill audit and draft skill recommendation plan for a project so the user can organize installed skills and install new ones in skillhub. Does not modify project files or library metadata. Re-submitting for the same projectPath updates the existing draft while preserving dismissed items; invalid skillIds are ignored and returned in invalidSkillIds.",
		}, func(ctx context.Context, _ *mcp.CallToolRequest, in submitRecommendationInput) (*mcp.CallToolResult, any, error) {
			res, err := recommendations.Submit(ctx, toProjectRecommendationInput(in))
			if err != nil {
				if errors.Is(err, service.ErrInvalid) {
					return nil, nil, err
				}
				return result(nil, err)
			}

			return result(map[string]any{
				"recommendationId":        res.RecommendationID,
				"acceptedExistingCount":   res.AcceptedExistingCount,
				"acceptedLocalCount":      res.AcceptedLocalCount,
				"invalidSkillIds":         res.InvalidSkillIDs,
				"acceptedDiscoveryCount":  res.AcceptedDiscoveryCount,
				"acceptedCustomCount":     res.AcceptedCustomCount,
				"preservedDismissedCount": res.PreservedDismissedCount,
			}, nil)
		})

		server.AddPrompt(&mcp.Prompt{
			Name:        "recommend_project_skills",
			Title:       "整理并推荐当前项目的 skillhub 技能",
			Description: "分析项目技术栈与工程规范，盘点已有技能的适用性，并从本地技能库和 skills.sh 筛选合适技能提交方案到 skillhub。",
			Arguments: []*mcp.PromptArgument{
				{
					Name:        "project_path",
					Description: "目标项目根目录绝对路径（可选，留空时由 Agent 自动填入当前工作区根目录）",
					Required:    false,
				},
			},
		}, func(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
			projectPath := ""
			if req != nil && req.Params != nil && req.Params.Arguments != nil {
				projectPath = req.Params.Arguments["project_path"]
			}

			return &mcp.GetPromptResult{
				Description: "分析当前项目并通过 skillhub MCP 提交技能推荐方案",
				Messages: []*mcp.PromptMessage{
					{
						Role: "user",
						Content: &mcp.TextContent{
							Text: service.BuildRecommendationPrompt(projectPath),
						},
					},
				},
			}, nil
		})
	}

	return server
}
