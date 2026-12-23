package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/fino-io/core/go/fino/core"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	skillID   = "018f7ca2-6813-7000-8000-000000000001"
	versionID = "018f7ca2-6813-7000-8000-000000000002"
)

type fakeLibrary struct {
	pb.UnimplementedSkillhubServiceServer

	search   *pb.ListSkillsRequest
	content  *pb.GetVersionContentRequest
	file     *pb.GetVersionFileRequest
	manyMode bool
}

func (f *fakeLibrary) ListSkills(_ context.Context, req *pb.ListSkillsRequest) (*pb.ListSkillsResponse, error) {
	f.search = req

	if f.manyMode {
		items := make([]*pb.SkillView, 0, 40)
		for i := 0; i < 40; i++ {
			items = append(items, &pb.SkillView{
				Id:      fmt.Sprintf("%s-%02d", req.GetKeyword(), i),
				Name:    fmt.Sprintf("skill-%s-%02d", req.GetKeyword(), i),
				Purpose: "Bulk purpose",
			})
		}
		return &pb.ListSkillsResponse{Skills: items}, nil
	}

	return &pb.ListSkillsResponse{
		Skills: []*pb.SkillView{
			{
				Id:             skillID,
				Name:           "example",
				Purpose:        "Primary purpose",
				Description:    "Detailed full description that should stay out of search summaries",
				Category:       "testing",
				Tags:           []string{"go"},
				LocalPath:      "/private/secret",
				Revision:       "revision-value",
				DefaultVersion: &pb.VersionView{Id: versionID},
			},
			{
				Id:          "018f7ca2-6813-7000-8000-000000000003",
				Name:        "fallback-desc",
				Description: strings.Repeat("a", 130),
			},
		},
		NextPageToken: "next",
	}, nil
}

func (f *fakeLibrary) ListFacets(_ context.Context, _ *pb.ListFacetsRequest) (*pb.ListFacetsResponse, error) {
	return &pb.ListFacetsResponse{
		Categories: []string{"后端与数据", "软件开发"},
		Tags:       []string{"go", "数据库"},
	}, nil
}

func (f *fakeLibrary) GetSkill(_ context.Context, _ *pb.GetSkillRequest) (*pb.GetSkillResponse, error) {
	return &pb.GetSkillResponse{
		Skill: &pb.SkillView{
			Id:             skillID,
			Name:           "example",
			Description:    "Full detail description",
			Purpose:        "Updated purpose",
			Category:       "docs",
			Tags:           []string{"go", "docs"},
			Revision:       "revision-value",
			DefaultVersion: &pb.VersionView{Id: versionID},
		},
	}, nil
}

func (f *fakeLibrary) ListVersions(_ context.Context, _ *pb.ListVersionsRequest) (*pb.ListVersionsResponse, error) {
	return &pb.ListVersionsResponse{
		Versions: []*pb.VersionView{
			{
				Id:         versionID,
				SkillId:    skillID,
				Name:       "v1.0.0",
				SourceRef:  "main",
				Available:  true,
				CreateTime: core.Now(),
			},
		},
		NextPageToken: "v-next",
	}, nil
}

func (f *fakeLibrary) GetVersionContent(_ context.Context, req *pb.GetVersionContentRequest) (*pb.GetVersionContentResponse, error) {
	f.content = req
	return &pb.GetVersionContentResponse{
		Description: "Version summary",
		Files:       []string{"SKILL.md", "references/guide.md"},
	}, nil
}

func (f *fakeLibrary) GetVersionFile(_ context.Context, req *pb.GetVersionFileRequest) (*pb.GetVersionFileResponse, error) {
	f.file = req
	if req.Path == "missing" {
		return nil, errors.New("private path: /private/secret")
	}
	return &pb.GetVersionFileResponse{
		Text: "skill content",
		Size: 13,
	}, nil
}

func (f *fakeLibrary) SearchDiscovery(_ context.Context, req *pb.SearchDiscoveryRequest) (*pb.SearchDiscoveryResponse, error) {
	if req.GetQuery() == "offline" {
		return nil, errors.New("upstream unavailable")
	}

	return &pb.SearchDiscoveryResponse{
		Skills: []*pb.DiscoverySkill{
			{
				Id:       "playwright-cli",
				Name:     "playwright",
				Source:   "microsoft/playwright",
				Installs: 1200,
			},
			{
				Id:       "playwright-extra",
				Name:     "playwright-extra",
				Source:   "community/extra",
				Installs: 50,
			},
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
	defer func() {
		_ = server.Close()
	}()

	client, err := mcp.NewClient(&mcp.Implementation{
		Name:    "test",
		Version: "1",
	}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = client.Close()
	}()

	tools, err := client.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools.Tools) != 7 {
		t.Fatalf("got %d tools, want 7", len(tools.Tools))
	}
	for _, tool := range tools.Tools {
		if tool.Annotations == nil || !tool.Annotations.ReadOnlyHint {
			t.Fatalf("tool %s is not marked read only", tool.Name)
		}
	}

	facets, err := client.CallTool(ctx, &mcp.CallToolParams{Name: "list_skill_facets"})
	if err != nil || facets.IsError {
		t.Fatalf("list_skill_facets: %#v %v", facets, err)
	}
	facetsText := facets.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(facetsText, `"categories":["后端与数据","软件开发"]`) || !strings.Contains(facetsText, `"tags":["go","数据库"]`) {
		t.Fatalf("unexpected facets result: %s", facetsText)
	}

	detail, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_skill",
		Arguments: map[string]any{"skillId": skillID},
	})
	if err != nil || detail.IsError {
		t.Fatalf("get_skill: %#v %v", detail, err)
	}
	detailText := detail.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(detailText, `"revision":"revision-value"`) || !strings.Contains(detailText, `"defaultVersionId":"`+versionID+`"`) {
		t.Fatalf("skill detail missing fields: %s", detailText)
	}

	badSkillID, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_skill",
		Arguments: map[string]any{"skillId": "not-a-uuid"},
	})
	if err != nil || !badSkillID.IsError || !strings.Contains(badSkillID.Content[0].(*mcp.TextContent).Text, "skillId 必须是有效的 UUID") {
		t.Fatalf("expected actionable UUID error, got: %#v %v", badSkillID, err)
	}

	versions, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "list_skill_versions",
		Arguments: map[string]any{"skillId": skillID},
	})
	if err != nil || versions.IsError {
		t.Fatalf("list_skill_versions: %#v %v", versions, err)
	}
	versionsText := versions.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(versionsText, `"sourceRef":"main"`) || !strings.Contains(versionsText, `"nextPageToken":"v-next"`) || strings.Contains(versionsText, `"skill_id"`) {
		t.Fatalf("unexpected version summary projection: %s", versionsText)
	}

	filesDefaultVer, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "list_skill_files",
		Arguments: map[string]any{"skillId": skillID},
	})
	if err != nil || filesDefaultVer.IsError {
		t.Fatalf("list_skill_files default version: %#v %v", filesDefaultVer, err)
	}
	if library.content.GetVersionId() != versionID || !strings.Contains(filesDefaultVer.Content[0].(*mcp.TextContent).Text, `"versionId":"`+versionID+`"`) {
		t.Fatalf("default versionId not resolved for list_skill_files: %#v", library.content)
	}

	search, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "search_skills",
		Arguments: map[string]any{
			"keywords": []string{"example"},
			"pageSize": 10,
			"tags":     []string{"go"},
		},
	})
	if err != nil || search.IsError {
		t.Fatalf("search: %#v %v", search, err)
	}
	text := search.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(text, skillID) || !strings.Contains(text, `"purpose":"Primary purpose"`) || !strings.Contains(text, strings.Repeat("a", 120)+"…") || !strings.Contains(text, "next") {
		t.Fatalf("unexpected compact search result: %s", text)
	}
	for _, excluded := range []string{"/private/secret", `"defaultVersionId"`, `"revision"`, `"description"`} {
		if strings.Contains(text, excluded) {
			t.Fatalf("search summary should omit %s, got %s", excluded, text)
		}
	}
	if library.search.GetKeyword() != "example" || library.search.GetPageSize() != 10 || library.search.GetTags()[0] != "go" {
		t.Fatalf("wrong search mapping: %#v", library.search)
	}

	fileDefaultVer, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "read_skill_file",
		Arguments: map[string]any{
			"skillId": skillID,
			"path":    "SKILL.md",
		},
	})
	if err != nil || fileDefaultVer.IsError || !strings.Contains(fileDefaultVer.Content[0].(*mcp.TextContent).Text, "skill content") {
		t.Fatalf("read_skill_file default version: %#v %v", fileDefaultVer, err)
	}
	if library.file.GetVersionId() != versionID || library.file.GetPath() != "SKILL.md" {
		t.Fatalf("file request not mapped to default version: %#v", library.file)
	}

	bad, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "read_skill_file",
		Arguments: map[string]any{
			"skillId":   skillID,
			"versionId": versionID,
			"path":      "missing",
		},
	})
	if err != nil || !bad.IsError || strings.Contains(bad.Content[0].(*mcp.TextContent).Text, "/private/secret") {
		t.Fatalf("unsanitized error: %#v %v", bad, err)
	}

	invalid, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "search_skills",
		Arguments: map[string]any{"pageSize": 101},
	})
	if err != nil || !invalid.IsError {
		t.Fatalf("invalid input: %#v %v", invalid, err)
	}

	multi, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "search_skills",
		Arguments: map[string]any{
			"keywords": []string{"example", "go", "example"},
			"pageSize": 5,
		},
	})
	if err != nil || multi.IsError {
		t.Fatalf("multi-keyword search: %#v %v", multi, err)
	}
	multiText := multi.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(multiText, skillID) || !strings.Contains(multiText, `"totalCount":2`) || strings.Contains(multiText, `"truncated"`) {
		t.Fatalf("unexpected multi-keyword search result: %s", multiText)
	}

	multiPaged, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "search_skills",
		Arguments: map[string]any{
			"keywords":  []string{"example", "go"},
			"pageToken": "next",
		},
	})
	if err != nil || !multiPaged.IsError {
		t.Fatalf("expected error for multi-keyword pageToken: %#v %v", multiPaged, err)
	}

	manyKeywords := []string{"k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8", "k9", "k10", "k11", "k12"}
	many, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "search_skills",
		Arguments: map[string]any{
			"keywords": manyKeywords,
			"pageSize": 5,
		},
	})
	if err != nil || many.IsError {
		t.Fatalf("expected >10 keywords to succeed, got: %#v %v", many, err)
	}

	library.manyMode = true
	capped, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "search_skills",
		Arguments: map[string]any{
			"keywords": []string{"alpha", "beta", "gamma"},
			"pageSize": 40,
		},
	})
	if err != nil || capped.IsError {
		t.Fatalf("capped multi-keyword search failed: %#v %v", capped, err)
	}
	cappedText := capped.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(cappedText, `"totalCount":100`) || !strings.Contains(cappedText, `"truncated":true`) {
		t.Fatalf("expected multi-keyword result cap at 100 with truncated=true, got: %s", cappedText)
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
	defer func() {
		_ = session.Close()
	}()

	client, err := mcp.NewClient(&mcp.Implementation{
		Name:    "test",
		Version: "1",
	}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = client.Close()
	}()

	tools, err := client.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var organizeSchema string
	for _, tool := range tools.Tools {
		if tool.Name == "organize_skill_metadata" {
			raw, marshalErr := json.Marshal(tool.InputSchema)
			if marshalErr != nil {
				t.Fatal(marshalErr)
			}
			organizeSchema = string(raw)
		}
	}
	if !strings.Contains(organizeSchema, "optimistic concurrency token") || !strings.Contains(organizeSchema, "add incrementally") {
		t.Fatalf("organize_skill_metadata schema missing field descriptions: %s", organizeSchema)
	}

	invalidRev, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "organize_skill_metadata",
		Arguments: map[string]any{
			"changes": []any{
				map[string]any{
					"skillId":  skillID,
					"revision": "short",
					"category": "docs",
				},
			},
		},
	})
	if err != nil || !invalidRev.IsError || !strings.Contains(invalidRev.Content[0].(*mcp.TextContent).Text, "64 位十六进制") {
		t.Fatalf("expected clear revision validation error, got: %#v %v", invalidRev, err)
	}

	args := map[string]any{
		"changes": []any{
			map[string]any{
				"skillId":  skillID,
				"revision": strings.Repeat("a", 64),
				"category": "docs",
			},
		},
	}

	response, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "organize_skill_metadata",
		Arguments: args,
	})
	if err != nil || !response.IsError {
		t.Fatalf("disabled: %#v %v", response, err)
	}

	writer.enabled = true
	response, err = client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "organize_skill_metadata",
		Arguments: args,
	})
	if err != nil || response.IsError || len(writer.changes) != 1 || *writer.changes[0].Category != "docs" {
		t.Fatalf("enabled: %#v %v", response, err)
	}
	responseText := response.Content[0].(*mcp.TextContent).Text
	if !strings.Contains(responseText, `"updatedCount":1`) || !strings.Contains(responseText, `"revision":"revision-value"`) || !strings.Contains(responseText, `"category":"docs"`) {
		t.Fatalf("organize response missing updated skill summary: %s", responseText)
	}
}

type fakeRecommendationWriter struct {
	last   service.ProjectRecommendationInput
	record *service.ProjectRecommendationRecord
}

func (f *fakeRecommendationWriter) Get(_ context.Context, _, projectPath string) (service.ProjectRecommendationRecord, error) {
	if !strings.HasPrefix(projectPath, "/") {
		return service.ProjectRecommendationRecord{}, service.ErrInvalid
	}
	if f.record == nil || f.record.ProjectPath != projectPath {
		return service.ProjectRecommendationRecord{}, repo.ErrNotFound
	}
	return *f.record, nil
}

func (f *fakeRecommendationWriter) Submit(_ context.Context, in service.ProjectRecommendationInput) (service.SubmitRecommendationResult, error) {
	if !strings.HasPrefix(in.ProjectPath, "/") {
		return service.SubmitRecommendationResult{}, service.ErrInvalid
	}

	f.last = in
	f.record = &service.ProjectRecommendationRecord{
		ID:              "018f7ca2-6813-7000-8000-000000000099",
		ProjectPath:     in.ProjectPath,
		ProjectName:     in.ProjectName,
		Summary:         in.Summary,
		LocalSkills:     in.LocalSkills,
		DiscoverySkills: in.DiscoverySkills,
		CustomProposals: in.CustomProposals,
	}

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
	defer func() {
		_ = session.Close()
	}()

	client, err := mcp.NewClient(&mcp.Implementation{
		Name:    "test",
		Version: "1",
	}, nil).Connect(ctx, clientTransport, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = client.Close()
	}()

	tools, err := client.ListTools(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	var foundSubmitSchema bool
	for _, tool := range tools.Tools {
		if tool.Name != "submit_project_recommendations" {
			continue
		}
		foundSubmitSchema = true
		schemaBytes, err := json.Marshal(tool.InputSchema)
		if err != nil {
			t.Fatal(err)
		}
		for _, excluded := range []string{`"dismissed"`, `"provider"`} {
			if strings.Contains(string(schemaBytes), excluded) {
				t.Fatalf("submit_project_recommendations schema leaked field %s: %s", excluded, string(schemaBytes))
			}
		}
	}
	if !foundSubmitSchema {
		t.Fatal("submit_project_recommendations tool not registered")
	}

	disc, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "search_discovery_skills",
		Arguments: map[string]any{
			"query": "playwright",
			"limit": 1,
		},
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

	emptyRec, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_project_recommendations",
		Arguments: map[string]any{"projectPath": "/tmp/demo-app"},
	})
	if err != nil || emptyRec.IsError {
		t.Fatalf("get_project_recommendations empty: %#v %v", emptyRec, err)
	}
	if !strings.Contains(emptyRec.Content[0].(*mcp.TextContent).Text, `"found":false`) {
		t.Fatalf("expected found:false, got %s", emptyRec.Content[0].(*mcp.TextContent).Text)
	}

	submit, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name: "submit_project_recommendations",
		Arguments: map[string]any{
			"projectPath":  "/tmp/demo-app",
			"sourceClient": "codex",
			"projectTags":  []string{"Go", "React"},
			"summary":      "Demo plan",
			"localSkills": []any{
				map[string]any{
					"skillId":  skillID,
					"priority": "high",
					"reason":   "Core skill",
				},
			},
			"discoverySkills": []any{
				map[string]any{
					"externalId": "playwright-cli",
					"name":       "playwright",
					"source":     "microsoft/playwright",
					"reason":     "Browser E2E",
				},
			},
			"customProposals": []any{
				map[string]any{
					"suggestedName": "repo-guard",
					"purpose":       "Repo check",
					"keyRules":      []string{"Keep clean"},
					"reason":        "Project specific",
				},
			},
			"existingSkills": []any{
				map[string]any{
					"name":      "legacy-python",
					"directory": ".agents/skills",
					"verdict":   "remove",
					"reason":    "Not used",
				},
			},
		},
	})
	if err != nil || submit.IsError {
		t.Fatalf("submit: %#v %v", submit, err)
	}
	if recs.last.ProjectPath != "/tmp/demo-app" || len(recs.last.LocalSkills) != 1 || len(recs.last.DiscoverySkills) != 1 || len(recs.last.CustomProposals) != 1 || len(recs.last.ExistingSkills) != 1 {
		t.Fatalf("unexpected recorded input: %#v", recs.last)
	}

	foundRec, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "get_project_recommendations",
		Arguments: map[string]any{"projectPath": "/tmp/demo-app"},
	})
	if err != nil || foundRec.IsError {
		t.Fatalf("get_project_recommendations found: %#v %v", foundRec, err)
	}
	if !strings.Contains(foundRec.Content[0].(*mcp.TextContent).Text, `"found":true`) {
		t.Fatalf("expected found:true, got %s", foundRec.Content[0].(*mcp.TextContent).Text)
	}

	badSubmit, err := client.CallTool(ctx, &mcp.CallToolParams{
		Name:      "submit_project_recommendations",
		Arguments: map[string]any{"projectPath": "relative/path"},
	})
	if err != nil || !badSubmit.IsError {
		t.Fatalf("expected invalid path error: %#v %v", badSubmit, err)
	}
}
