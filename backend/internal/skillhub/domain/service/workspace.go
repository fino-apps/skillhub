package service

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

const ArchiveLimit = 64 << 20
const PreviewLimit = 1 << 20

type Manifest struct {
	Name        string
	Description string
}

// ResolveWorkspaceDirectory resolves existing symlinks, including for paths not yet created.
func ResolveWorkspaceDirectory(path string) (string, error) {
	if !filepath.IsAbs(path) || slices.Contains(strings.Split(filepath.ToSlash(path), "/"), "..") {
		return "", ErrInvalid
	}
	path = filepath.Clean(path)
	current := path
	for {
		resolved, err := filepath.EvalSymlinks(current)
		if err == nil {
			relative, err := filepath.Rel(current, path)
			if err != nil {
				return "", err
			}
			return filepath.Join(resolved, relative), nil
		}
		if !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
		parent := filepath.Dir(current)
		if parent == current {
			return "", err
		}
		current = parent
	}
}

// DetectSkillDirectory selects the first existing conventional skill directory.
func DetectSkillDirectory(dir string) (string, error) {
	for _, subdir := range []string{".agents/skills", ".claude/skills", ".codex/skills", ".github/skills", "skills"} {
		path := filepath.Join(dir, subdir)
		info, err := os.Stat(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		if info.IsDir() {
			return path, nil
		}
	}
	return dir, nil
}

func ReadManifest(dir string) (Manifest, error) {
	root, err := os.OpenRoot(dir)
	if err != nil {
		return Manifest{}, err
	}
	defer func() {
		_ = root.Close()
	}()
	f, err := root.Open("SKILL.md")
	if err != nil {
		return Manifest{}, err
	}
	defer func() {
		_ = f.Close()
	}()
	data, err := io.ReadAll(io.LimitReader(f, PreviewLimit+1))
	if err != nil {
		return Manifest{}, err
	}

	if len(data) > PreviewLimit {
		return Manifest{}, errors.New("SKILL.md 太大")
	}

	if isLFSPointer(data) {
		return Manifest{}, &LFSPointerError{Path: "SKILL.md"}
	}

	text := strings.ReplaceAll(string(data), "\r\n", "\n")
	text, ok := strings.CutPrefix(text, "---\n")
	if !ok {
		return Manifest{}, errors.New("SKILL.md 缺少 YAML front matter")
	}

	header, _, ok := strings.Cut(text, "\n---")
	if !ok {
		return Manifest{}, errors.New("SKILL.md 缺少 YAML 结束标记")
	}

	var manifest Manifest
	if err := yaml.Unmarshal([]byte(header), &manifest); err != nil {
		return Manifest{}, err
	}

	manifest.Name = strings.TrimSpace(manifest.Name)
	if manifest.Name == "" {
		return Manifest{}, errors.New("SKILL.md 缺少 name")
	}
	return manifest, nil
}

type Candidate struct {
	Path string
	Manifest
	Problem          string
	TreeID           string
	ContentDigest    string
	Disabled         bool
	DisabledReason   string
	ReadOnly         bool
	Source           string
	SecurityFindings []SecurityFinding
}

func Scan(dir string) ([]Candidate, error) {
	var items []Candidate
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if entry.IsDir() && path != dir {
			rel, relErr := filepath.Rel(dir, path)
			if relErr != nil {
				return relErr
			}

			parts := strings.Split(filepath.ToSlash(rel), "/")
			if strings.HasPrefix(entry.Name(), ".") && entry.Name() != ".claude" && entry.Name() != ".agents" &&
				entry.Name() != ".github" && entry.Name() != ".codex" &&
				entry.Name() != ".curated" && entry.Name() != ".experimental" && entry.Name() != ".system" && entry.Name() != ".optional" {
				return filepath.SkipDir
			}

			if len(parts) > 1 &&
				(parts[len(parts)-2] == ".claude" || parts[len(parts)-2] == ".agents" ||
					parts[len(parts)-2] == ".github" || parts[len(parts)-2] == ".codex") &&
				entry.Name() != "skills" {
				return filepath.SkipDir
			}
		}
		if !entry.Type().IsRegular() || entry.Name() != "SKILL.md" {
			return nil
		}

		rel, err := filepath.Rel(dir, filepath.Dir(path))
		if err != nil {
			return err
		}

		manifest, err := ReadManifest(filepath.Dir(path))
		if err != nil {
			var lfs *LFSPointerError
			if errors.As(err, &lfs) {
				items = append(items, Candidate{
					Path:     filepath.ToSlash(rel),
					Manifest: Manifest{Name: filepath.Base(filepath.Dir(path))},
					Problem:  lfs.Error(),
				})
			}
			return nil
		}

		items = append(items, Candidate{
			Path:     filepath.ToSlash(rel),
			Manifest: manifest,
		})
		return nil
	})
	return items, err
}

// ScanWorkspace also follows skill directory links directly under the target.
func ScanWorkspace(dir string) ([]Candidate, error) {
	items, err := Scan(dir)
	if err != nil {
		return nil, err
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}

	for _, entry := range entries {
		if entry.Type()&os.ModeSymlink == 0 || strings.HasPrefix(entry.Name(), ".") {
			continue
		}

		path := filepath.Join(dir, entry.Name())
		resolved, err := filepath.EvalSymlinks(path)
		if err != nil {
			continue
		}

		info, err := os.Stat(resolved)
		if err != nil || !info.IsDir() {
			continue
		}

		linked, err := Scan(resolved)
		if err != nil {
			return nil, err
		}

		for _, item := range linked {
			item.Path = filepath.ToSlash(filepath.Join(entry.Name(), item.Path))
			items = append(items, item)
		}
	}
	modified := make(map[string]time.Time, len(items))
	for _, item := range items {
		if info, err := os.Stat(filepath.Join(dir, filepath.FromSlash(item.Path))); err == nil {
			modified[item.Path] = info.ModTime()
		}
	}
	slices.SortFunc(items, func(a, b Candidate) int {
		if order := modified[b.Path].Compare(modified[a.Path]); order != 0 {
			return order
		}
		return strings.Compare(a.Path, b.Path)
	})
	return items, nil
}

func Files(dir string) ([]string, error) {
	var paths []string
	err := filepath.WalkDir(dir, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}

		if path != dir && entry.Name() == ".git" {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}

		if entry.IsDir() {
			if path != dir && IsIgnoredSkillDir(entry.Name()) {
				return filepath.SkipDir
			}
			return nil
		}

		if _, ignored := ignoredSkillFiles[entry.Name()]; ignored {
			return nil
		}

		if !entry.Type().IsRegular() {
			return fmt.Errorf("%w: 不支持非常规文件 %s", ErrInvalid, entry.Name())
		}

		relative, err := filepath.Rel(dir, path)
		if err != nil {
			return err
		}

		paths = append(paths, filepath.ToSlash(relative))
		if len(paths) > 10000 {
			return errors.New("文件数量超过限制")
		}
		return nil
	})
	return paths, err
}

func Archive(dir string) ([]byte, string, error) {
	paths, err := Files(dir)
	if err != nil {
		return nil, "", err
	}

	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, "", err
	}
	defer func() {
		_ = root.Close()
	}()
	var output bytes.Buffer
	writer := zip.NewWriter(&output)
	digest := sha256.New()
	var size int64
	for _, path := range paths {
		f, err := root.Open(path)
		if err != nil {
			return nil, "", err
		}

		info, err := f.Stat()
		if err != nil {
			_ = f.Close()
			return nil, "", err
		}

		size += info.Size()
		if !info.Mode().IsRegular() || size > ArchiveLimit {
			_ = f.Close()
			return nil, "", errors.New("Skill 文件大小超过限制")
		}

		header := &zip.FileHeader{
			Name:   path,
			Method: zip.Deflate,
		}
		header.SetMode(0600 | info.Mode().Perm()&0111)
		dst, err := writer.CreateHeader(header)
		if err == nil {
			_, _ = fmt.Fprintf(digest, "%q:%d:%d\n", path, info.Size(), header.Mode().Perm())
			var copied int64
			copied, err = io.Copy(io.MultiWriter(dst, digest), io.LimitReader(f, info.Size()+1))
			if err == nil && copied != info.Size() {
				err = errors.New("收录过程中源文件发生变化")
			}
		}
		_ = f.Close()
		if err != nil {
			return nil, "", err
		}
	}

	if err := writer.Close(); err != nil {
		return nil, "", err
	}
	return output.Bytes(), hex.EncodeToString(digest.Sum(nil)), nil
}

func Unpack(data []byte, dir string) error {
	if len(data) > ArchiveLimit {
		return errors.New("ZIP 大小超过限制")
	}

	reader, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return err
	}

	if len(reader.File) > 10000 {
		return errors.New("ZIP 文件数量超过限制")
	}

	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer func() {
		_ = root.Close()
	}()
	var remaining int64 = ArchiveLimit
	for _, file := range reader.File {
		path := strings.TrimSuffix(file.Name, "/")
		if !fs.ValidPath(path) || path == "." || strings.ContainsAny(path, "\\:") {
			return errors.New("ZIP 包含无效路径")
		}

		if file.FileInfo().IsDir() {
			if err := root.MkdirAll(path, 0700); err != nil {
				return err
			}

			continue
		}

		if !file.Mode().IsRegular() || file.UncompressedSize64 > uint64(remaining) {
			return errors.New("ZIP 包含不支持的文件或大小超过限制")
		}

		if err := root.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return err
		}

		input, err := file.Open()
		if err != nil {
			return err
		}

		output, err := root.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600|file.Mode().Perm()&0111)
		if err != nil {
			_ = input.Close()
			return err
		}

		n, copyErr := io.Copy(output, io.LimitReader(input, remaining+1))
		err = errors.Join(copyErr, output.Close(), input.Close())
		if err != nil {
			return err
		}

		remaining -= n
		if remaining < 0 {
			return errors.New("ZIP 解压大小超过限制")
		}
	}
	return nil
}

func (s *Library) PickDirectory(ctx context.Context) (string, error) {
	if s.pickDirectory != nil {
		return s.pickDirectory(ctx)
	}
	return PickDirectory(ctx)
}

func PickDirectory(ctx context.Context) (string, error) {
	cmd, err := pickDirectoryCommand(ctx, runtime.GOOS)
	if err != nil {
		return "", err
	}

	out, err := cmd.Output()
	if err != nil {
		if ctx.Err() == nil && isPickDirectoryCanceled(runtime.GOOS, err) {
			return "", nil
		}
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

func pickDirectoryCommand(ctx context.Context, goos string) (*exec.Cmd, error) {
	switch goos {
	case "darwin":
		const script = `const app = Application.currentApplication(); app.includeStandardAdditions = true; app.activate(); app.chooseFolder().toString();`
		return exec.CommandContext(ctx, "osascript", "-l", "JavaScript", "-e", script), nil
	case "linux":
		return exec.CommandContext(ctx, "zenity", "--file-selection", "--directory"), nil
	default:
		return nil, errors.New("当前平台不支持目录选择器")
	}
}

func isPickDirectoryCanceled(goos string, err error) bool {
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) {
		return false
	}

	stderr := strings.TrimSpace(string(exitErr.Stderr))
	switch goos {
	case "darwin":
		return exitErr.ExitCode() == 1 && (strings.Contains(stderr, "User canceled") || strings.Contains(stderr, "-128"))
	case "linux":
		return exitErr.ExitCode() == 1 && stderr == ""
	default:
		return false
	}
}

func LocalDirectory(path string) (string, error) {
	if !filepath.IsAbs(path) {
		return "", ErrInvalid
	}

	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", invalid(err)
	}

	info, err := os.Stat(resolved)
	if err != nil {
		return "", invalid(err)
	}

	if !info.IsDir() {
		return "", invalid(errors.New("路径必须是目录"))
	}
	return resolved, nil
}

func SafeName(name string) string {
	return cmp.Or(strings.Trim(strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune("/\\:\"<>|?*", r) {
			return '-'
		}
		return r
	}, name), ". "), "skill")
}
