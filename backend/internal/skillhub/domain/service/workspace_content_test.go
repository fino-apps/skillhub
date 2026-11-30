package service

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestReadWorkspaceContent(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte("---\nname: example\ndescription: Example\n---\n\n# Instructions\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "binary"), []byte{0, 1}, 0600); err != nil {
		t.Fatal(err)
	}
	content, err := ReadWorkspaceContent(dir, "")
	if err != nil || content.Manifest.Name != "example" || len(content.Files) != 2 {
		t.Fatalf("content = %#v, %v", content, err)
	}
	content, err = ReadWorkspaceContent(dir, "SKILL.md")
	if err != nil || content.Preview.Text == "" || content.Preview.Binary {
		t.Fatalf("markdown = %#v, %v", content, err)
	}
	content, err = ReadWorkspaceContent(dir, "binary")
	if err != nil || !content.Preview.Binary {
		t.Fatalf("binary = %#v, %v", content, err)
	}
	if _, err = ReadWorkspaceContent(dir, "../outside"); err == nil {
		t.Fatal("accepted path traversal")
	}
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret"), []byte("secret"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "secret"), filepath.Join(dir, "link")); err != nil {
		t.Fatal(err)
	}
	if _, err = ReadWorkspaceContent(dir, "link"); err == nil {
		t.Fatal("followed link outside skill")
	}
}

func TestFilePreviewImages(t *testing.T) {
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\x00")
	var preview FilePreview
	preview.setContent(png)
	if !preview.Binary || preview.ImageType != "image/png" || !bytes.Equal(preview.ImageData, png) {
		t.Fatalf("PNG preview = %#v", preview)
	}
	preview = FilePreview{}
	preview.setContent([]byte{0, 1, 2})
	if !preview.Binary || len(preview.ImageData) != 0 {
		t.Fatalf("binary preview = %#v", preview)
	}
}
