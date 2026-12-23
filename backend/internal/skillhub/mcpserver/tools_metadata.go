package mcpserver

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	maxMetadataBatchChanges = 100
	metadataRevisionLength  = 64
)

type metadataChange struct {
	SkillID    string   `json:"skillId" jsonschema:"Skill ID to update"`
	Revision   string   `json:"revision" jsonschema:"Current 64-char hex revision from get_skill (optimistic concurrency token)"`
	Category   *string  `json:"category,omitempty" jsonschema:"Category name; pass \"\" to clear category, or omit to keep unchanged"`
	Purpose    *string  `json:"purpose,omitempty" jsonschema:"Concise one-line purpose summary; pass \"\" to clear, or omit to keep unchanged"`
	AddTags    []string `json:"addTags,omitempty" jsonschema:"Tags to add incrementally (existing tags are preserved)"`
	RemoveTags []string `json:"removeTags,omitempty" jsonschema:"Tags to remove"`
}

type organizeInput struct {
	Changes []metadataChange `json:"changes" jsonschema:"Batch of skill metadata updates (1 to 100 distinct skills per call)"`
}

type organizedSkillSummary struct {
	ID       string   `json:"id"`
	Name     string   `json:"name,omitempty"`
	Purpose  string   `json:"purpose,omitempty"`
	Category string   `json:"category,omitempty"`
	Tags     []string `json:"tags,omitempty"`
	Revision string   `json:"revision,omitempty"`
}

type organizeResponse struct {
	UpdatedCount int                     `json:"updatedCount"`
	Skills       []organizedSkillSummary `json:"skills,omitempty"`
}

func registerMetadataTools(server *mcp.Server, library Library, writer MetadataWriter) {
	mcp.AddTool(
		server,
		&mcp.Tool{
			Name:        "organize_skill_metadata",
			Description: "Update skill category, purpose and tags after the user requests it, and return the updated skill summaries with their new revisions. Requires a current revision from get_skill and explicit skillhub write access.",
		},
		func(ctx context.Context, _ *mcp.CallToolRequest, in organizeInput) (*mcp.CallToolResult, any, error) {
			return handleOrganizeMetadata(ctx, library, writer, in)
		},
	)
}

func handleOrganizeMetadata(ctx context.Context, library Library, writer MetadataWriter, in organizeInput) (*mcp.CallToolResult, any, error) {
	changes, err := validateMetadataChanges(in.Changes)
	if err != nil {
		return nil, nil, err
	}

	if err := writer.OrganizeFromMCP(ctx, changes); err != nil {
		if errors.Is(err, service.ErrMcpWriteDisabled) {
			return nil, nil, errors.New("元数据写权限未开启")
		}
		if errors.Is(err, service.ErrConflict) {
			return nil, nil, errors.New("技能已变化或快照不可用，请重新读取")
		}
		if errors.Is(err, service.ErrInvalid) {
			return nil, nil, errors.New("元数据变更参数无效，请检查分类、用途与标签格式")
		}
		return libraryErrorResult()
	}

	return jsonResult(organizeResponse{
		UpdatedCount: len(changes),
		Skills:       collectOrganizedSkills(ctx, library, changes),
	})
}

func validateMetadataChanges(raw []metadataChange) ([]service.MetadataChange, error) {
	if len(raw) == 0 || len(raw) > maxMetadataBatchChanges {
		return nil, errors.New("changes 数量需在 1 至 100 之间")
	}

	seen := make(map[string]struct{}, len(raw))
	changes := make([]service.MetadataChange, 0, len(raw))
	for _, item := range raw {
		skillID, err := parseUUID(item.SkillID, "skillId")
		if err != nil {
			return nil, err
		}

		if _, dup := seen[skillID]; dup {
			return nil, fmt.Errorf("changes 中包含重复的 skillId: %s", skillID)
		}

		revision := strings.ToLower(strings.TrimSpace(item.Revision))
		if len(revision) != metadataRevisionLength {
			return nil, fmt.Errorf("skill %s 的 revision 必须是 get_skill 返回的 64 位十六进制字符串", skillID)
		}
		if _, err := hex.DecodeString(revision); err != nil {
			return nil, fmt.Errorf("skill %s 的 revision 必须是有效的十六进制字符串", skillID)
		}

		if item.Category == nil && item.Purpose == nil && len(item.AddTags) == 0 && len(item.RemoveTags) == 0 {
			return nil, fmt.Errorf("skill %s 至少需要指定 category、purpose、addTags 或 removeTags 之一", skillID)
		}

		seen[skillID] = struct{}{}
		changes = append(changes, service.MetadataChange{
			SkillID:    skillID,
			Revision:   revision,
			Category:   item.Category,
			Purpose:    item.Purpose,
			AddTags:    item.AddTags,
			RemoveTags: item.RemoveTags,
		})
	}
	return changes, nil
}

func collectOrganizedSkills(ctx context.Context, library Library, changes []service.MetadataChange) []organizedSkillSummary {
	if library == nil {
		return nil
	}

	summaries := make([]organizedSkillSummary, 0, len(changes))
	for _, change := range changes {
		response, err := library.GetSkill(ctx, &pb.GetSkillRequest{SkillId: change.SkillID})
		if err != nil || response.GetSkill() == nil {
			summaries = append(summaries, organizedSkillSummary{ID: change.SkillID})
			continue
		}

		skill := response.GetSkill()
		summaries = append(summaries, organizedSkillSummary{
			ID:       skill.GetId(),
			Name:     skill.GetName(),
			Purpose:  strings.TrimSpace(skill.GetPurpose()),
			Category: skill.GetCategory(),
			Tags:     skill.GetTags(),
			Revision: skill.GetRevision(),
		})
	}
	return summaries
}
