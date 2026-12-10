package app

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
)

func TestListUserWorkspaces(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	dir := filepath.Join(home, ".claude", "skills", "sample")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: sample\ndescription: sample\n---\n"), 0600); err != nil {
		t.Fatal(err)
	}
	response, err := (skillhubServer{}).ListUserWorkspaces(context.Background(), &pb.ListUserWorkspacesRequest{})
	if err != nil {
		t.Fatal(err)
	}
	shared, err := (skillhubServer{}).ListUserWorkspaces(context.Background(), &pb.ListUserWorkspacesRequest{SharedOnly: true})
	if err != nil || len(shared.GetWorkspaces()) != 1 || shared.GetWorkspaces()[0].GetId() != "user-agents" {
		t.Fatalf("unexpected shared workspaces: %v, %v", shared, err)
	}
	items := response.GetWorkspaces()
	if len(items) != 11 || !items[0].GetMissing() || !items[1].GetMissing() || items[2].GetPath() != filepath.Join(home, ".claude", "skills") || len(items[2].GetSkills()) != 1 || items[2].GetSkills()[0].GetName() != "sample" {
		t.Fatalf("unexpected workspaces: %v", items)
	}
}
