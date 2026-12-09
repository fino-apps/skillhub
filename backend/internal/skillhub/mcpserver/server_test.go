package mcpserver

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const skillID = "018f7ca2-6813-7000-8000-000000000001"
const versionID = "018f7ca2-6813-7000-8000-000000000002"

type fakeLibrary struct {
	pb.UnimplementedSkillhubServiceServer
	search *pb.ListSkillsRequest
	file   *pb.GetVersionFileRequest
}

func (f *fakeLibrary) ListSkills(_ context.Context, req *pb.ListSkillsRequest) (*pb.ListSkillsResponse, error) {
	f.search = req
	return &pb.ListSkillsResponse{Skills: []*pb.SkillView{{Id: skillID, Name: "example", LocalPath: "/private/secret", DefaultVersion: &pb.VersionView{Id: versionID}}}, NextPageToken: "next"}, nil
}
func (f *fakeLibrary) GetSkill(_ context.Context, _ *pb.GetSkillRequest) (*pb.GetSkillResponse, error) {
	return &pb.GetSkillResponse{Skill: &pb.SkillView{Id: skillID, Name: "example", Revision: "revision-value"}}, nil
}
func (f *fakeLibrary) GetVersionFile(_ context.Context, req *pb.GetVersionFileRequest) (*pb.GetVersionFileResponse, error) {
	f.file = req
	if req.Path == "missing" {
		return nil, errors.New("private path: /private/secret")
	}
	return &pb.GetVersionFileResponse{Text: "skill content", Size: 13}, nil
}
func (f *fakeLibrary) SearchDiscovery(_ context.Context, req *pb.SearchDiscoveryRequest) (*pb.SearchDiscoveryResponse, error) {
	if req.GetQuery() == "offline" {
		return nil, errors.New("upstream unavailable")
	}
	return &pb.SearchDiscoveryResponse{
		Skills: []*pb.DiscoverySkill{
			{Id: "playwright-cli", Name: "playwright", Source: "microsoft/playwright", Installs: 1200},
			{Id: "playwright-extra", Name: "playwright-extra", Source: "community/extra", Installs: 50},
		},
	}, nil
}

func TestMCPTools(t *testing.T) {
	ctx := context.Background()
	library := &fakeLibrary{}
	serverTransport, clientTransport := mcp.NewInMemoryTransports()
	server, err := New(library, nil, nil).Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = server.Close() }()
	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.Close() }()
	tools, err := client.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools.Tools) != 6 {
		t.Fatalf("got %d tools, want 6", len(tools.Tools))
	}
	for _, tool := range tools.Tools {
		if tool.Annotations == nil || !tool.Annotations.ReadOnlyHint {
			t.Fatalf("tool %s is not marked read only", tool.Name)
		}
	}
	detail, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "get_skill", Arguments: map[string]any{"skillId": skillID}})
	if err != nil || detail.IsError || !strings.Contains(detail.Content[0].(*mcp.TextContent).Text, `"revision":"revision-value"`) {
		t.Fatalf("skill revision: %#v %v", detail, err)
	}
	search, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "search_skills", Arguments: map[string]any{"keyword": "example", "pageSize": 10, "tags": []string{"go"}}})
	if err != nil || search.IsError {
		t.Fatalf("search: %#v %v", search, err)
	}
	text := search.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(text, versionID) || !strings.Contains(text, "next") || strings.Contains(text, "/private/secret") {
		t.Fatalf("unexpected result %s", text)
	}
	if library.search.GetKeyword() != "example" || library.search.GetPageSize() != 10 || library.search.GetTags()[0] != "go" {
		t.Fatalf("wrong search mapping: %#v", library.search)
	}
	file, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "read_skill_file", Arguments: map[string]any{"skillId": skillID, "versionId": versionID, "path": "SKILL.md"}})
	if err != nil || file.IsError || !strings.Contains(file.Content[0].(*mcp.TextContent).Text, "skill content") {
		t.Fatalf("file: %#v %v", file, err)
	}
	if library.file.GetPath() != "SKILL.md" {
		t.Fatal("file path not passed through")
	}
	bad, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "read_skill_file", Arguments: map[string]any{"skillId": skillID, "versionId": versionID, "path": "missing"}})
	if err != nil || !bad.IsError || strings.Contains(bad.Content[0].(*mcp.TextContent).Text, "/private/secret") {
		t.Fatalf("unsanitized error: %#v %v", bad, err)
	}
	invalid, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "search_skills", Arguments: map[string]any{"pageSize": 101}})
	if err != nil || !invalid.IsError {
		t.Fatalf("invalid input: %#v %v", invalid, err)
	}
}

type testWriter struct {
	enabled bool
	changes []service.MetadataChange
}

func (w *testWriter) OrganizeFromMCP(_ context.Context, changes []service.MetadataChange) error {
	if !w.enabled {
		return service.ErrMcpWriteDisabled
	}
	w.changes = changes
	return nil
}

func TestMCPWriteToolRequiresPermission(t *testing.T) {
	ctx := context.Background()
	writer := &testWriter{}
	serverTransport, clientTransport := mcp.NewInMemoryTransports()
	session, err := New(&fakeLibrary{}, writer, nil).Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = session.Close() }()
	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.Close() }()
	args := map[string]any{"changes": []any{map[string]any{"skillId": skillID, "revision": strings.Repeat("a", 64), "category": "docs"}}}
	response, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "organize_skill_metadata", Arguments: args})
	if err != nil || !response.IsError {
		t.Fatalf("disabled: %#v %v", response, err)
	}
	writer.enabled = true
	response, err = client.CallTool(ctx, &mcp.CallToolParams{Name: "organize_skill_metadata", Arguments: args})
	if err != nil || response.IsError || len(writer.changes) != 1 || *writer.changes[0].Category != "docs" {
		t.Fatalf("enabled: %#v %v", response, err)
	}
}

type fakeRecommendationWriter struct {
	last service.ProjectRecommendationInput
}

func (f *fakeRecommendationWriter) Submit(_ context.Context, in service.ProjectRecommendationInput) (service.SubmitRecommendationResult, error) {
	if !strings.HasPrefix(in.ProjectPath, "/") {
		return service.SubmitRecommendationResult{}, service.ErrInvalid
	}
	f.last = in
	return service.SubmitRecommendationResult{
		RecommendationID:       "018f7ca2-6813-7000-8000-000000000099",
		AcceptedLocalCount:     len(in.LocalSkills),
		InvalidSkillIDs:        []string{},
		AcceptedDiscoveryCount: len(in.DiscoverySkills),
		AcceptedCustomCount:    len(in.CustomProposals),
	}, nil
}

func TestMCPRecommendationTools(t *testing.T) {
	ctx := context.Background()
	recs := &fakeRecommendationWriter{}
	serverTransport, clientTransport := mcp.NewInMemoryTransports()
	session, err := New(&fakeLibrary{}, nil, recs).Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = session.Close() }()

	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = client.Close() }()

	disc, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "search_discovery_skills",
		Arguments: map[string]any{"query": "playwright", "limit": 1},
	})
	if err != nil || disc.IsError {
		t.Fatalf("discovery: %#v %v", disc, err)
	}
	discText := disc.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(discText, "playwright-cli") || strings.Contains(discText, "playwright-extra") {
		t.Fatalf("unexpected discovery output: %s", discText)
	}

	offline, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "search_discovery_skills",
		Arguments: map[string]any{"query": "offline"},
	})
	if err != nil || !offline.IsError {
		t.Fatalf("expected offline error: %#v %v", offline, err)
	}

	submit, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "submit_project_recommendations",
		Arguments: map[string]any{
			"projectPath":  "/tmp/demo-app",
			"sourceClient": "codex",
			"projectTags":  []string{"Go", "React"},
			"summary":      "Demo plan",
			"localSkills": []any{
				map[string]any{"skillId": skillID, "priority": "high", "reason": "Core skill"},
			},
		},
	})
	if err != nil || submit.IsError {
		t.Fatalf("submit: %#v %v", submit, err)
	}
	if recs.last.ProjectPath != "/tmp/demo-app" || len(recs.last.LocalSkills) != 1 {
		t.Fatalf("unexpected recorded input: %#v", recs.last)
	}

	badSubmit, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "submit_project_recommendations",
		Arguments: map[string]any{"projectPath": "relative/path"},
	})
	if err != nil || !badSubmit.IsError {
		t.Fatalf("expected invalid path error: %#v %v", badSubmit, err)
	}
}
