package mcpserver

import (
	"context"
	"errors"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type getRecommendationInput struct {
	ProjectPath string `json:"projectPath" jsonschema:"Absolute path to the target project directory"`
}

type getRecommendationResponse struct {
	Found          bool                                 `json:"found"`
	Recommendation *service.ProjectRecommendationRecord `json:"recommendation,omitempty"`
}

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

type submitRecommendationResponse struct {
	RecommendationID        string   `json:"recommendationId"`
	AcceptedExistingCount   int      `json:"acceptedExistingCount"`
	AcceptedLocalCount      int      `json:"acceptedLocalCount"`
	InvalidSkillIDs         []string `json:"invalidSkillIds"`
	AcceptedDiscoveryCount  int      `json:"acceptedDiscoveryCount"`
	AcceptedCustomCount     int      `json:"acceptedCustomCount"`
	PreservedDismissedCount int      `json:"preservedDismissedCount"`
}

func registerRecommendationTools(server *mcp.Server, recommendations RecommendationWriter) {
	mcp.AddTool(
		server,
		readOnlyTool(
			"get_project_recommendations",
			"Read existing skillhub skill recommendations for a project, including dismissed items so re-runs can stay consistent and avoid re-suggesting ignored items.",
		),
		func(ctx context.Context, _ *mcp.CallToolRequest, in getRecommendationInput) (*mcp.CallToolResult, any, error) {
			return handleGetRecommendations(ctx, recommendations, in)
		},
	)

	mcp.AddTool(
		server,
		&mcp.Tool{
			Name:        "submit_project_recommendations",
			Description: "Submit an existing-skill audit and draft skill recommendation plan for a project so the user can organize installed skills and install new ones in skillhub. Does not modify project files or library metadata. Re-submitting for the same projectPath updates the existing draft while preserving dismissed items; invalid skillIds are ignored and returned in invalidSkillIds.",
		},
		func(ctx context.Context, _ *mcp.CallToolRequest, in submitRecommendationInput) (*mcp.CallToolResult, any, error) {
			return handleSubmitRecommendations(ctx, recommendations, in)
		},
	)

	server.AddPrompt(
		&mcp.Prompt{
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
		},
		handleRecommendPrompt,
	)
}

func handleGetRecommendations(ctx context.Context, recommendations RecommendationWriter, in getRecommendationInput) (*mcp.CallToolResult, any, error) {
	record, err := recommendations.Get(ctx, "", in.ProjectPath)
	if err != nil {
		if errors.Is(err, repo.ErrNotFound) {
			return jsonResult(getRecommendationResponse{Found: false})
		}
		if errors.Is(err, service.ErrInvalid) {
			return nil, nil, err
		}
		return libraryErrorResult()
	}

	return jsonResult(getRecommendationResponse{
		Found:          true,
		Recommendation: &record,
	})
}

func handleSubmitRecommendations(ctx context.Context, recommendations RecommendationWriter, in submitRecommendationInput) (*mcp.CallToolResult, any, error) {
	res, err := recommendations.Submit(ctx, toProjectRecommendationInput(in))
	if err != nil {
		if errors.Is(err, service.ErrInvalid) {
			return nil, nil, err
		}
		return libraryErrorResult()
	}

	return jsonResult(submitRecommendationResponse{
		RecommendationID:        res.RecommendationID,
		AcceptedExistingCount:   res.AcceptedExistingCount,
		AcceptedLocalCount:      res.AcceptedLocalCount,
		InvalidSkillIDs:         nonNullStrings(res.InvalidSkillIDs),
		AcceptedDiscoveryCount:  res.AcceptedDiscoveryCount,
		AcceptedCustomCount:     res.AcceptedCustomCount,
		PreservedDismissedCount: res.PreservedDismissedCount,
	})
}

func handleRecommendPrompt(_ context.Context, req *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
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
