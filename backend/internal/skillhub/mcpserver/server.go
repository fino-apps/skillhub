// Package mcpserver exposes the skill library through read-only MCP tools.
package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Library is the portion of the application service exposed to MCP clients.
type Library interface {
	ListSkills(context.Context, *pb.ListSkillsRequest) (*pb.ListSkillsResponse, error)
	GetSkill(context.Context, *pb.GetSkillRequest) (*pb.GetSkillResponse, error)
	ListVersions(context.Context, *pb.ListVersionsRequest) (*pb.ListVersionsResponse, error)
	GetVersionContent(context.Context, *pb.GetVersionContentRequest) (*pb.GetVersionContentResponse, error)
	GetVersionFile(context.Context, *pb.GetVersionFileRequest) (*pb.GetVersionFileResponse, error)
}

type searchInput struct {
	Keyword    string   `json:"keyword,omitempty" jsonschema:"Search name, description, purpose or tags"`
	Categories []string `json:"categories,omitempty" jsonschema:"Filter by category"`
	Tags       []string `json:"tags,omitempty" jsonschema:"Filter by tags"`
	PageSize   int32    `json:"pageSize,omitempty" jsonschema:"Number of results, between 1 and 100"`
	PageToken  string   `json:"pageToken,omitempty" jsonschema:"Token returned by a previous search"`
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

type skillView struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	Description      string   `json:"description,omitempty"`
	Purpose          string   `json:"purpose,omitempty"`
	Category         string   `json:"category,omitempty"`
	Tags             []string `json:"tags,omitempty"`
	DefaultVersionID string   `json:"defaultVersionId,omitempty"`
}

func viewSkill(skill *pb.SkillView) skillView {
	view := skillView{ID: skill.GetId(), Name: skill.GetName(), Description: skill.GetDescription(), Purpose: skill.GetPurpose(), Category: skill.GetCategory(), Tags: skill.GetTags()}
	if skill.GetDefaultVersion() != nil {
		view.DefaultVersionID = skill.GetDefaultVersion().GetId()
	}
	return view
}

func result(value any, err error) (*mcp.CallToolResult, any, error) {
	if err != nil {
		return nil, nil, errors.New("技能库操作失败，请检查输入或技能是否存在")
	}
	data, err := json.Marshal(value)
	if err != nil {
		return nil, nil, errors.New("无法生成技能库响应")
	}
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(data)}}}, nil, nil
}

func validPage(size int32, token string) bool {
	return size >= 0 && size <= 100 && len(token) <= 512
}

func validID(id string) bool {
	_, err := uuid.Parse(id)
	return err == nil && len(id) == 36
}

// New builds a server without starting a transport or any background worker.
func New(library Library) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{Name: "skillhub", Version: "1.0.0"}, nil)
	tool := func(name, description string) *mcp.Tool {
		return &mcp.Tool{Name: name, Description: description, Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true}}
	}

	mcp.AddTool(server, tool("search_skills", "Search the SkillHub library."), func(ctx context.Context, _ *mcp.CallToolRequest, in searchInput) (*mcp.CallToolResult, any, error) {
		if len(in.Keyword) > 240 || !validPage(in.PageSize, in.PageToken) || len(in.Categories) > 100 || len(in.Tags) > 100 {
			return result(nil, errors.New("invalid input"))
		}
		response, err := library.ListSkills(ctx, &pb.ListSkillsRequest{Keyword: in.Keyword, Categories: in.Categories, Tags: in.Tags, PageSize: in.PageSize, PageToken: in.PageToken})
		if err != nil {
			return result(nil, err)
		}
		skills := make([]skillView, 0, len(response.GetSkills()))
		for _, skill := range response.GetSkills() {
			if skill != nil {
				skills = append(skills, viewSkill(skill))
			}
		}
		return result(map[string]any{"skills": skills, "totalCount": response.GetTotalCount(), "nextPageToken": response.GetNextPageToken()}, nil)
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
		return result(viewSkill(response.GetSkill()), nil)
	})
	mcp.AddTool(server, tool("list_skill_versions", "List saved versions of a skill."), func(ctx context.Context, _ *mcp.CallToolRequest, in versionsInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) || !validPage(in.PageSize, in.PageToken) {
			return result(nil, errors.New("invalid input"))
		}
		response, err := library.ListVersions(ctx, &pb.ListVersionsRequest{SkillId: in.SkillID, PageSize: in.PageSize, PageToken: in.PageToken})
		if err != nil {
			return result(nil, err)
		}
		return result(map[string]any{"versions": response.GetVersions(), "nextPageToken": response.GetNextPageToken()}, nil)
	})
	mcp.AddTool(server, tool("list_skill_files", "List files in a saved skill version."), func(ctx context.Context, _ *mcp.CallToolRequest, in versionInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) || !validID(in.VersionID) {
			return result(nil, errors.New("invalid ID"))
		}
		response, err := library.GetVersionContent(ctx, &pb.GetVersionContentRequest{SkillId: in.SkillID, VersionId: in.VersionID})
		if err != nil {
			return result(nil, err)
		}
		return result(map[string]any{"description": response.GetDescription(), "files": response.GetFiles()}, nil)
	})
	mcp.AddTool(server, tool("read_skill_file", "Read a text file from a saved skill version."), func(ctx context.Context, _ *mcp.CallToolRequest, in fileInput) (*mcp.CallToolResult, any, error) {
		if !validID(in.SkillID) || !validID(in.VersionID) || strings.TrimSpace(in.Path) == "" || len(in.Path) > 2048 {
			return result(nil, errors.New("invalid input"))
		}
		response, err := library.GetVersionFile(ctx, &pb.GetVersionFileRequest{SkillId: in.SkillID, VersionId: in.VersionID, Path: in.Path})
		if err != nil {
			return result(nil, err)
		}
		return result(map[string]any{"text": response.GetText(), "size": response.GetSize(), "binary": response.GetBinary(), "tooLarge": response.GetTooLarge()}, nil)
	})
	return server
}
