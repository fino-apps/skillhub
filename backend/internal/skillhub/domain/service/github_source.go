package service

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var repositoryPart = regexp.MustCompile(`^[A-Za-z0-9_.-]+$`)
var CommitPattern = regexp.MustCompile(`^[0-9a-f]{40}$`)

type GitHubCheckoutError struct {
	Stage string
	Hint  string
	Err   error
}

func (e *GitHubCheckoutError) Error() string {
	return "GitHub " + e.Stage + ": " + e.Err.Error()
}
func (e *GitHubCheckoutError) Unwrap() error {
	return e.Err
}

func gitFailureHint(err error) string {
	output := strings.ToLower(err.Error())
	switch {
	case strings.Contains(output, "repository not found"), strings.Contains(output, "could not read username"),
		strings.Contains(output, "authentication failed"), strings.Contains(output, "403"):
		return "仓库可能不存在、不可公开访问或需要认证，请检查地址和访问权限"
	case strings.Contains(output, "could not resolve host"), strings.Contains(output, "failed to connect"),
		strings.Contains(output, "connection timed out"), strings.Contains(output, "connection reset"):
		return "连接 GitHub 失败，请检查网络或代理后重试"
	default:
		return "请检查网络、仓库地址和访问权限后重试"
	}
}

func GitHubURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host != "github.com" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("需要 GitHub HTTPS 仓库地址")
	}

	owner, name, ok := strings.Cut(strings.Trim(u.Path, "/"), "/")
	name = strings.TrimSuffix(name, ".git")
	for _, part := range []string{owner, name} {
		if !ok || !repositoryPart.MatchString(part) || part == "." || part == ".." {
			return "", errors.New("无效的 GitHub 仓库地址")
		}
	}
	return "https://github.com/" + strings.ToLower(owner+"/"+name), nil
}

func (s *Library) checkoutGitHub(ctx context.Context, raw, ref string, paths []string, manifestsOnly bool) (string, string, func(), error) {
	repository, err := GitHubURL(raw)
	if err != nil {
		return "", "", nil, err
	}
	return checkoutRepositoryWithEnv(ctx, s.githubFetchURL(repository), ref, paths, manifestsOnly, s.gitEnv())
}

func Checkout(ctx context.Context, raw, ref string, paths []string, manifestsOnly bool) (string, string, func(), error) {
	repository, err := GitHubURL(raw)
	if err != nil {
		return "", "", nil, err
	}
	return checkoutRepositoryWithEnv(ctx, repository, ref, paths, manifestsOnly, nil)
}

func checkoutRepository(ctx context.Context, repository, ref string, paths []string, manifestsOnly bool) (string, string, func(), error) {
	return checkoutRepositoryWithEnv(ctx, repository, ref, paths, manifestsOnly, nil)
}

func checkoutRepositoryWithEnv(ctx context.Context, repository, ref string, paths []string, manifestsOnly bool, env []string) (string, string, func(), error) {
	if ref == "" {
		ref = "HEAD"
	}
	if strings.HasPrefix(ref, "-") || strings.ContainsAny(ref, ": \t\r\n") {
		return "", "", nil, errors.New("无效的 Git 引用")
	}

	for _, path := range paths {
		if !validGitPath(path) {
			return "", "", nil, errors.New("无效的 Skill 路径")
		}
	}

	dir, cleanup, err := makeGitTemp()
	if err != nil {
		return "", "", nil, err
	}

	run := func(input string, args ...string) (string, error) {
		return runGitWithEnv(ctx, dir, input, env, args...)
	}

	type step struct {
		stage string
		input string
		args  []string
	}
	steps := []step{
		{"准备本地仓库", "", []string{"init", "-q"}},
		{"准备本地仓库", "", []string{"remote", "add", "origin", repository}},
		{"拉取仓库", "", []string{"-c", "protocol.file.allow=never", "fetch", "-q", "--depth=1", "--filter=blob:none", "origin", ref}},
	}
	if manifestsOnly {
		steps = append(steps, step{"准备检出", "/SKILL.md\n/**/SKILL.md\n", []string{"sparse-checkout", "set", "--no-cone", "--stdin"}})
	} else if len(paths) > 0 && !containsRoot(paths) {
		steps = append(steps, step{"准备检出", sparsePaths(paths), []string{"sparse-checkout", "set", "--cone", "--stdin"}})
	}
	steps = append(steps, step{"检出版本", "", []string{
		"-c", "protocol.file.allow=never",
		"-c", "filter.lfs.required=false",
		"-c", "filter.lfs.smudge=cat",
		"-c", "filter.lfs.process=",
		"checkout", "-q", "--detach", "FETCH_HEAD",
	}})
	for _, step := range steps {
		if _, err := run(step.input, step.args...); err != nil {
			cleanup()
			if ctx.Err() != nil {
				return "", "", nil, ctx.Err()
			}
			return "", "", nil, &GitHubCheckoutError{
				Stage: step.stage,
				Hint:  gitFailureHint(err),
				Err:   err,
			}
		}
	}
	if manifestsOnly {
		for _, path := range paths {
			if path == "" || path == "." {
				continue
			}

			if _, err := os.Lstat(filepath.Join(dir, filepath.FromSlash(path))); errors.Is(err, os.ErrNotExist) {
				kind, err := run("", "cat-file", "-t", "HEAD:"+path)
				if err == nil && kind == "tree" {
					root, err := os.OpenRoot(dir)
					if err != nil {
						cleanup()
						return "", "", nil, err
					}

					err = root.MkdirAll(filepath.FromSlash(path), 0700)
					_ = root.Close()
					if err != nil {
						cleanup()
						return "", "", nil, err
					}
				}
			}
		}
	}

	commit, err := run("", "rev-parse", "HEAD")
	if err != nil {
		cleanup()
		return "", "", nil, err
	}
	return dir, commit, cleanup, nil
}

func runGit(ctx context.Context, dir, input string, args ...string) (string, error) {
	return runGitWithEnv(ctx, dir, input, nil, args...)
}

func runGitWithEnv(ctx context.Context, dir, input string, env []string, args ...string) (string, error) {
	cmd := exec.CommandContext(ctx, "git", args...) // #nosec G204 -- arguments are passed without a shell.
	cmd.Dir = dir
	baseEnv := env
	if len(baseEnv) == 0 {
		baseEnv = os.Environ()
	}
	cmd.Env = append(baseEnv, "GIT_TERMINAL_PROMPT=0")
	cmd.Stdin = strings.NewReader(input)
	out, err := cmd.CombinedOutput()
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", fmt.Errorf("git %s: %w: %s", args[0], err, strings.TrimSpace(string(out)))
	}
	return strings.TrimSpace(string(out)), nil
}

func checkoutPaths(ctx context.Context, dir, commit string, paths []string) error {
	head, err := runGit(ctx, dir, "", "rev-parse", "HEAD")
	if err != nil {
		return err
	}

	if head != commit {
		return errors.New("缓存的 Git 版本不匹配")
	}

	args := []string{
		"-c", "protocol.file.allow=never",
		"-c", "filter.lfs.required=false",
		"-c", "filter.lfs.smudge=cat",
		"-c", "filter.lfs.process=",
		"sparse-checkout",
	}
	input := ""
	if containsRoot(paths) {
		args = append(args, "disable")
	} else {
		args = append(args, "set", "--cone", "--stdin")
		input = sparsePaths(paths)
	}
	_, err = runGit(ctx, dir, input, args...)
	return err
}

func sparsePaths(paths []string) string {
	quoted := make([]string, len(paths))
	for i, path := range paths {
		quoted[i] = path
		if strings.HasPrefix(path, `"`) {
			quoted[i] = strconv.Quote(path)
		}
	}
	return strings.Join(quoted, "\n") + "\n"
}

func validGitPath(path string) bool {
	return path == "" || (fs.ValidPath(path) && !strings.ContainsAny(path, "\\:\r\n"))
}

func containsRoot(paths []string) bool {
	for _, path := range paths {
		if path == "" || path == "." {
			return true
		}
	}
	return false
}

func Within(dir, path string) (string, error) {
	if path == "" {
		path = "."
	}
	if !fs.ValidPath(path) || strings.ContainsAny(path, "\\:") {
		return "", errors.New("无效的 Skill 路径")
	}

	dir, err := filepath.EvalSymlinks(dir)
	if err != nil {
		return "", err
	}

	root, err := os.OpenRoot(dir)
	if err != nil {
		return "", err
	}
	defer func() {
		_ = root.Close()
	}()
	info, err := root.Stat(path)
	if err != nil {
		return "", err
	}

	if !info.IsDir() {
		return "", errors.New("Skill 路径必须是目录")
	}

	full := filepath.Join(dir, filepath.FromSlash(path))
	resolved, err := filepath.EvalSymlinks(full)
	if err != nil {
		return "", err
	}

	rel, err := filepath.Rel(dir, resolved)
	if err != nil || !filepath.IsLocal(rel) {
		return "", errors.New("Skill 路径超出根目录")
	}
	return resolved, nil
}
