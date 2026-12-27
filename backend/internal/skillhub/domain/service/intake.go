package service

import (
	"cmp"
	"context"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/model"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/repo"
	"github.com/google/uuid"
)

type ImportFailure struct {
	Path string
	Err  error
}

type ImportResult struct {
	Added    int
	Existing int
	Failures []ImportFailure
}

type Preview struct {
	Commit string
	Items  []Candidate
}

type Upload struct {
	ID    string
	Items []Candidate
}

func (s *Library) PreviewGitHub(ctx context.Context, source Source, collection, scanNested bool) (*Preview, error) {
	repository, err := GitHubURL(source.Repository)
	if err != nil {
		return nil, invalid(err)
	}

	path := source.Path
	if collection && path == "" {
		path = "skills"
	}
	root, commit, clean, err := s.checkoutGitHub(ctx, repository, source.Ref, []string{path}, true)
	if err != nil {
		return nil, invalid(err)
	}

	result, err := previewGitHubDirectory(root, path, commit, collection, scanNested)
	if err != nil || ctx.Err() != nil {
		clean()
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		return nil, err
	}

	if scanNested && len(result.Items) > 0 {
		var refs []string
		for _, item := range result.Items {
			if !validGitPath(item.Path) {
				refs = append(refs, "HEAD:invalid-path")
			} else if item.Path == "" || item.Path == "." {
				refs = append(refs, "HEAD^{tree}")
			} else {
				refs = append(refs, "HEAD:"+item.Path)
			}
		}
		if output, lookupErr := runGit(ctx, root, strings.Join(refs, "\n")+"\n", "cat-file", "--batch-check=%(objectname) %(objecttype)"); lookupErr == nil {
			for i, line := range strings.Split(output, "\n") {
				if i >= len(result.Items) {
					break
				}

				fields := strings.Fields(line)
				if validGitPath(result.Items[i].Path) && len(fields) == 2 && fields[1] == "tree" && CommitPattern.MatchString(fields[0]) {
					result.Items[i].TreeID = fields[0]
				}
			}
		}
	}
	s.gitCache.put(cacheKey(repository, commit), root, clean)
	return result, nil
}

func previewGitHubDirectory(root, path, commit string, collection, scanNested bool) (*Preview, error) {
	dir, err := Within(root, path)
	if err != nil {
		return nil, invalid(err)
	}

	if !collection && !scanNested {
		manifest, err := ReadManifest(dir)
		if err == nil {
			return &Preview{
				Commit: commit,
				Items: []Candidate{{
					Path:             path,
					Manifest:         manifest,
					SecurityFindings: ScanSkillSecurity(dir),
				}},
			}, nil
		}

		var lfs *LFSPointerError
		if errors.As(err, &lfs) {
			return nil, invalid(err)
		}
	}

	items, err := Scan(dir)
	if err != nil {
		return nil, invalid(err)
	}

	if len(items) <= 10 {
		for i := range items {
			if items[i].Problem != "" {
				continue
			}
			candidateDir, withinErr := Within(dir, items[i].Path)
			if withinErr == nil {
				items[i].SecurityFindings = ScanSkillSecurity(candidateDir)
			}
		}
	}

	for i := range items {
		items[i].Path = filepath.ToSlash(filepath.Join(path, items[i].Path))
	}
	return &Preview{
		Commit: commit,
		Items:  items,
	}, nil
}

func prepareImportMetadata(metadata Metadata) (Metadata, error) {
	tags, err := normalizeTags(metadata.Tags)
	if err != nil {
		return Metadata{}, err
	}

	metadata.Tags = tags
	metadata.Category = strings.TrimSpace(metadata.Category)
	metadata.Purpose = strings.TrimSpace(metadata.Purpose)
	metadata.UpstreamName = strings.TrimSpace(metadata.UpstreamName)
	metadata.UpstreamURL = strings.TrimSpace(metadata.UpstreamURL)
	if metadata.UpstreamURL != "" {
		link, err := url.Parse(metadata.UpstreamURL)
		if err != nil || link.Hostname() == "" || (link.Scheme != "https" && link.Scheme != "http") {
			return Metadata{}, invalid(errors.New("来源链接必须是有效的 HTTP 或 HTTPS 地址"))
		}
	}
	return metadata, nil
}

func (s *Library) ImportDirectories(ctx context.Context, repositoryURL, ref, sha string, paths []string, metadata Metadata) (*ImportResult, error) {
	metadata, err := prepareImportMetadata(metadata)
	if err != nil {
		return nil, err
	}

	source := Source{
		Kind:            "folder",
		InitialMetadata: metadata,
	}
	var root string
	if repositoryURL != "" {
		repository, err := GitHubURL(repositoryURL)
		if err != nil || !CommitPattern.MatchString(sha) {
			return nil, ErrInvalid
		}

		var selected []string
		for _, path := range paths {
			if validGitPath(path) {
				selected = append(selected, path)
			}
		}
		if len(selected) == 0 {
			result := &ImportResult{}
			for _, path := range paths {
				accountImport(result, path, false, ErrInvalid)
			}
			return result, nil
		}

		key := cacheKey(repository, sha)
		entry, err := s.gitCache.acquire(ctx, key)
		if err != nil {
			return nil, err
		}

		if entry != nil {
			if err = checkoutPaths(ctx, entry.dir, sha, selected); err == nil {
				root = entry.dir
				defer s.gitCache.release(key, entry, false)
			} else {
				s.gitCache.release(key, entry, true)
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
			}
		}
		if root == "" {
			s.gitCache.mu.Lock()
			s.gitCache.stats.Fetches++
			s.gitCache.mu.Unlock()
			dir, commit, cleanup, err := s.checkoutGitHub(ctx, repository, sha, selected, false)
			if err != nil {
				return nil, invalid(err)
			}
			defer cleanup()
			if commit != sha {
				return nil, ErrConflict
			}

			root = dir
		}
		source.Kind, source.Repository, source.Ref, source.Commit = "github", repository, ref, sha
	}
	var result ImportResult
	for _, path := range paths {
		var dir string
		var err error
		if root == "" {
			dir, err = LocalDirectory(path)
		} else {
			if !validGitPath(path) {
				err = ErrInvalid
			} else {
				dir, err = Within(root, path)
			}
			source.Path = filepath.ToSlash(filepath.Clean(path))
			if source.Path == "." {
				source.Path = ""
			}
		}

		created := false
		if err == nil {
			_, created, err = s.saveDirectory(ctx, dir, "", source, VersionInput{})
		}
		accountImport(&result, path, created, err)
	}
	return &result, nil
}

func accountImport(result *ImportResult, path string, created bool, err error) {
	switch {
	case err != nil:
		result.Failures = append(result.Failures, ImportFailure{
			Path: path,
			Err:  err,
		})
	case created:
		result.Added++
	default:
		result.Existing++
	}
}

func (s *Library) StageArchive(file []byte) (*Upload, error) {
	if len(file) == 0 {
		return nil, ErrInvalid
	}

	s.commits.Lock()
	defer s.commits.Unlock()
	if err := s.cleanUploads(time.Now()); err != nil {
		return nil, err
	}

	id := uuid.NewString()
	dir := filepath.Join(s.uploads, id)
	if err := os.Mkdir(dir, 0700); err != nil {
		return nil, err
	}

	valid := false
	defer func() {
		if !valid {
			_ = os.RemoveAll(dir)
		}
	}()
	if err := Unpack(file, dir); err != nil {
		return nil, invalid(err)
	}

	items, err := Scan(dir)
	if err != nil {
		return nil, err
	}

	if len(items) == 0 {
		return nil, ErrInvalid
	}

	for i := range items {
		if items[i].Problem != "" {
			continue
		}

		path, err := Within(dir, items[i].Path)
		if err != nil {
			return nil, err
		}

		_, items[i].ContentDigest, err = Archive(path)
		if err != nil {
			items[i].Problem = err.Error()
		} else if len(items) <= 10 {
			items[i].SecurityFindings = ScanSkillSecurity(path)
		}
	}
	valid = true
	return &Upload{
		ID:    id,
		Items: items,
	}, nil
}

const uploadLifetime = 24 * time.Hour

// Upload previews remain available for 24 hours, including failed import retries.
func (s *Library) cleanUploads(now time.Time) error {
	entries, err := os.ReadDir(s.uploads)
	if err != nil {
		return err
	}

	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}

		if _, err := uuid.Parse(entry.Name()); err != nil {
			continue
		}

		info, err := entry.Info()
		if err != nil {
			return err
		}

		if now.Sub(info.ModTime()) < uploadLifetime {
			continue
		}

		if err := os.RemoveAll(filepath.Join(s.uploads, entry.Name())); err != nil {
			return err
		}
	}
	return nil
}

type ArchiveImportOptions struct {
	MakeDefault     bool
	DirectoryUpload bool
	CreateSeparate  bool
	Metadata        Metadata
}

func (s *Library) ImportArchive(ctx context.Context, upload, target string, paths []string, options ArchiveImportOptions) (*ImportResult, error) {
	id, err := uuid.Parse(upload)
	if err != nil {
		return nil, ErrInvalid
	}

	if target != "" && len(paths) != 1 {
		return nil, ErrInvalid
	}

	metadata, err := prepareImportMetadata(options.Metadata)
	if err != nil {
		return nil, err
	}

	source := Source{
		Kind:            "zip",
		InitialMetadata: metadata,
	}
	if options.DirectoryUpload {
		source.Kind = "directory_upload"
	}
	s.commits.Lock()
	defer s.commits.Unlock()
	if err := s.cleanUploads(time.Now()); err != nil {
		return nil, err
	}

	root := filepath.Join(s.uploads, id.String())
	if _, err := os.Stat(root); errors.Is(err, os.ErrNotExist) {
		return nil, repo.ErrNotFound
	} else if err != nil {
		return nil, err
	}
	var result ImportResult
	for _, path := range paths {
		dir, err := Within(root, path)
		created := false
		if err == nil {
			if options.CreateSeparate && target == "" {
				source.SeparateKey = id.String() + "\x00" + dir
			}
			_, created, err = s.saveDirectory(ctx, dir, target, source, VersionInput{MakeDefault: options.MakeDefault})
		}
		accountImport(&result, path, created, err)
	}

	return &result, nil
}

func (s *Library) CreateVersion(ctx context.Context, skillID, path, ref, commitSHA string, input VersionInput) (model.SkillVersionSnapshot, error) {
	skill, err := s.Skill(ctx, skillID)
	if err != nil {
		return model.SkillVersionSnapshot{}, err
	}

	source := Source{Kind: "folder"}
	if path == "" && skill.RepositoryUrl != "" {
		if !CommitPattern.MatchString(commitSHA) {
			return model.SkillVersionSnapshot{}, ErrInvalid
		}

		root, commit, cleanup, err := s.checkoutGitHub(ctx, skill.RepositoryUrl, commitSHA, []string{skill.RepositoryPath}, false)
		if err != nil {
			return model.SkillVersionSnapshot{}, invalid(err)
		}
		defer cleanup()
		path, err = Within(root, skill.RepositoryPath)
		if err != nil {
			return model.SkillVersionSnapshot{}, invalid(err)
		}

		source = Source{
			Kind:               "github",
			Repository:         skill.RepositoryUrl,
			Path:               skill.RepositoryPath,
			Ref:                ref,
			Commit:             commit,
			DeduplicateContent: true,
		}
	} else {
		path, err = LocalDirectory(strings.TrimSpace(cmp.Or(path, skill.LocalPath)))
		if err != nil {
			return model.SkillVersionSnapshot{}, err
		}
	}

	version, _, err := s.saveDirectory(ctx, path, skillID, source, input)
	if err != nil {
		return model.SkillVersionSnapshot{}, err
	}
	return version, nil
}
