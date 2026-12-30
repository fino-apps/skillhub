package app

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	pb "github.com/fino-apps/skillhub/go/skillhub/v1"
	"github.com/stretchr/testify/require"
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

	shared, err := (skillhubServer{}).ListUserWorkspaces(context.Background(), &pb.ListUserWorkspacesRequest{
		SharedOnly: true,
	})
	if err != nil || len(shared.GetWorkspaces()) != 1 || shared.GetWorkspaces()[0].GetId() != "user-agents" {
		t.Fatalf("unexpected shared workspaces: %v, %v", shared, err)
	}

	items := response.GetWorkspaces()
	if len(items) != 16 || !items[0].GetMissing() || !items[1].GetMissing() || items[2].GetPath() != filepath.Join(home, ".claude", "skills") || len(items[2].GetSkills()) != 1 || items[2].GetSkills()[0].GetName() != "sample" {
		t.Fatalf("unexpected workspaces: %v", items)
	}
}

func TestGetWorkspaceSkill(t *testing.T) {
	dir := t.TempDir()
	body := "---\nname: example\ndescription: Example\n---\n\n# Hello\n"
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(body), 0600); err != nil {
		t.Fatal(err)
	}

	server := skillhubServer{}
	content, err := server.GetWorkspaceSkill(context.Background(), &pb.GetWorkspaceSkillRequest{
		Directory: dir,
	})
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

func TestScanProjectMissingDirectory(t *testing.T) {
	server := NewService(ServiceDeps{})
	root := t.TempDir()
	missing := filepath.Join(root, "missing", ".agents", "skills")

	result, err := server.ScanProject(context.Background(), &pb.ScanProjectRequest{
		ProjectPath: missing,
	})
	require.NoError(t, err)
	require.Empty(t, result.GetSkills())

	_, err = os.Stat(missing)
	require.True(t, os.IsNotExist(err))

	file := filepath.Join(root, "file")
	require.NoError(t, os.WriteFile(file, []byte("x"), 0600))
	_, err = server.ScanProject(context.Background(), &pb.ScanProjectRequest{
		ProjectPath: file,
	})
	require.Error(t, err)
}

func TestScanProjectDetectsSkillDirectory(t *testing.T) {
	server := NewService(ServiceDeps{})
	root := t.TempDir()
	request := &pb.ScanProjectRequest{
		ProjectPath:          root,
		DetectSkillDirectory: true,
	}

	result, err := server.ScanProject(context.Background(), request)
	require.NoError(t, err)
	require.Equal(t, root, result.GetDetectedDirectory())

	claude := filepath.Join(root, ".claude", "skills")
	require.NoError(t, os.MkdirAll(claude, 0700))
	result, err = server.ScanProject(context.Background(), request)
	require.NoError(t, err)
	require.Equal(t, claude, result.GetDetectedDirectory())

	agents := filepath.Join(root, ".agents", "skills")
	require.NoError(t, os.MkdirAll(agents, 0700))
	result, err = server.ScanProject(context.Background(), request)
	require.NoError(t, err)
	require.Equal(t, agents, result.GetDetectedDirectory())

	request.ProjectPath = filepath.Join(root, "missing")
	result, err = server.ScanProject(context.Background(), request)
	require.NoError(t, err)
	require.Equal(t, request.ProjectPath, result.GetDetectedDirectory())
}

func TestScanProjectResolvesDirectoryAliases(t *testing.T) {
	root := t.TempDir()
	target := filepath.Join(root, "target")
	require.NoError(t, os.Mkdir(target, 0700))
	link := filepath.Join(root, "link")
	require.NoError(t, os.Symlink(target, link))

	result, err := NewService(ServiceDeps{}).ScanProject(context.Background(), &pb.ScanProjectRequest{
		ProjectPath: target,
		ResolveDirectories: []string{
			filepath.Join(target, "skills"),
			filepath.Join(link, "skills"),
		},
	})
	require.NoError(t, err)
	require.Len(t, result.GetResolvedDirectories(), 2)
	require.Equal(t, result.GetResolvedDirectories()[0], result.GetResolvedDirectories()[1])
}
