package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	pb "github.com/fino-io/skillhub/go/skillhub/v1"
)

func TestGetWorkspaceSkill(t *testing.T) {
	dir := t.TempDir()
	body := "---\nname: example\ndescription: Example\n---\n\n# Hello\n"
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
	server := skillhubServer{}
	content, err := server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{Directory: dir})
	if err != nil || content.GetName() != "example" || content.GetDescription() != "Example" || len(content.GetFiles()) != 1 {
		t.Fatalf("content = %v, %v", content, err)
	}
	preview, err := server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{Directory: dir, FilePath: "SKILL.md"})
	if err != nil || preview.GetText() != body {
		t.Fatalf("preview = %v, %v", preview, err)
	}
	if _, err = server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{Directory: dir, FilePath: "../secret"}); err == nil {
		t.Fatal("accepted path traversal")
	}
}
