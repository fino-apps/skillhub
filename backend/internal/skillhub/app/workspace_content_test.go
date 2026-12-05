package app

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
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
	preview, err := server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{
		Directory: dir,
		FilePath:  "SKILL.md",
	})
	if err != nil || preview.GetText() != body {
		t.Fatalf("preview = %v, %v", preview, err)
	}
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x00")
	if err = os.WriteFile(filepath.Join(dir, "image.png"), png, 0600); err != nil {
		t.Fatal(err)
	}
	preview, err = server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{
		Directory: dir,
		FilePath:  "image.png",
	})
	if err != nil || preview.GetImageType() != "image/png" || !bytes.Equal(preview.GetImageData(), png) {
		t.Fatalf("image = %v, %v", preview, err)
	}
	if _, err = server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{
		Directory: dir,
		FilePath:  "../secret",
	}); err == nil {
		t.Fatal("accepted path traversal")
	}
}
