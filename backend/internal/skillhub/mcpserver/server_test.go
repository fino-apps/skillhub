package mcpserver

import (
	"context"
	"errors"
	"strings"
	"testing"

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
func (f *fakeLibrary) GetVersionFile(_ context.Context, req *pb.GetVersionFileRequest) (*pb.GetVersionFileResponse, error) {
	f.file = req
	if req.Path == "missing" {
		return nil, errors.New("private path: /private/secret")
	}
	return &pb.GetVersionFileResponse{Text: "skill content", Size: 13}, nil
}
func TestMCPTools(t *testing.T) {
	ctx := context.Background()
	library := &fakeLibrary{}
	serverTransport, clientTransport := mcp.NewInMemoryTransports()
	server, err := New(library).Connect(ctx, serverTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer server.Close()
	client, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	tools, err := client.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools.Tools) != 5 {
		t.Fatalf("got %d tools, want 5", len(tools.Tools))
	}
	for _, tool := range tools.Tools {
		if tool.Annotations == nil || !tool.Annotations.ReadOnlyHint {
			t.Fatalf("tool %s is not marked read only", tool.Name)
		}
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
