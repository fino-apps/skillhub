package service

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"math"
	"os"
	"strings"
	"unicode/utf8"
)

type WorkspaceContent struct {
	Manifest Manifest
	Files    []string
	Preview  FilePreview
}

func ReadWorkspaceContent(directory, path string) (WorkspaceContent, error) {
	dir, err := LocalDirectory(directory)
	if err != nil {
		return WorkspaceContent{}, err
	}
	manifest, err := ReadManifest(dir)
	if err != nil {
		return WorkspaceContent{}, invalid(err)
	}
	result := WorkspaceContent{Manifest: manifest}
	if path == "" {
		result.Files, err = Files(dir)
		return result, err
	}
	if !fs.ValidPath(path) || strings.ContainsAny(path, "\\:") {
		return result, invalid(errors.New("无效文件路径"))
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return result, err
	}
	defer func() { _ = root.Close() }()
	file, err := root.Open(path)
	if err != nil {
		return result, err
	}
	defer func() { _ = file.Close() }()
	info, err := file.Stat()
	if err != nil {
		return result, err
	}
	if !info.Mode().IsRegular() {
		return result, invalid(errors.New("不支持非常规文件"))
	}
	result.Preview.Size = int32(min(info.Size(), math.MaxInt32))
	if info.Size() > PreviewLimit {
		result.Preview.TooLarge = true
		return result, nil
	}
	data, err := io.ReadAll(io.LimitReader(file, PreviewLimit+1))
	if err != nil {
		return result, err
	}
	if len(data) > PreviewLimit {
		result.Preview.TooLarge = true
		return result, nil
	}
	result.Preview.Binary = !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0
	if !result.Preview.Binary {
		result.Preview.Text = string(data)
	}
	return result, nil
}
