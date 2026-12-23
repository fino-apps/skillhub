// Package mcpserver exposes the skill library through MCP tools.
package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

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

// MetadataWriter persists gated metadata updates requested over MCP.
type MetadataWriter interface {
	OrganizeFromMCP(context.Context, []service.MetadataChange) error
}

// RecommendationWriter reads and stores draft skill recommendation plans for a project.
type RecommendationWriter interface {
	Get(ctx context.Context, id, projectPath string) (service.ProjectRecommendationRecord, error)
	Submit(context.Context, service.ProjectRecommendationInput) (service.SubmitRecommendationResult, error)
}

// New builds a server without starting a transport or any background worker.
func New(library Library, writer MetadataWriter, recommendations RecommendationWriter) *mcp.Server {
	server := mcp.NewServer(&mcp.Implementation{
		Name:    "skillhub",
		Version: "1.0.0",
	}, nil)

	registerLibraryTools(server, library)

	if writer != nil {
		registerMetadataTools(server, library, writer)
	}

	if recommendations != nil {
		registerRecommendationTools(server, recommendations)
	}

	return server
}

func readOnlyTool(name, description string) *mcp.Tool {
	return &mcp.Tool{
		Name:        name,
		Description: description,
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true},
	}
}

func jsonResult(value any) (*mcp.CallToolResult, any, error) {
	data, err := json.Marshal(value)
	if err != nil {
		return nil, nil, errors.New("无法生成技能库响应")
	}

	return &mcp.CallToolResult{
		Content: []mcp.Content{
			&mcp.TextContent{Text: string(data)},
		},
	}, nil, nil
}

var errLibraryOperation = errors.New("技能库操作失败，请检查输入或技能是否存在")

func libraryErrorResult() (*mcp.CallToolResult, any, error) {
	return nil, nil, errLibraryOperation
}

func parseUUID(raw, field string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	parsed, err := uuid.Parse(trimmed)
	if err != nil || len(trimmed) != 36 {
		return "", fmt.Errorf("%s 必须是有效的 UUID", field)
	}
	return parsed.String(), nil
}

func validatePage(size int32, token string) error {
	if size < 0 || size > 100 || len(token) > 512 {
		return errors.New("pageSize 需在 0 至 100 之间，且 pageToken 长度不超过 512")
	}
	return nil
}

func nonNullStrings(values []string) []string {
	if len(values) == 0 {
		return []string{}
	}
	return values
}
