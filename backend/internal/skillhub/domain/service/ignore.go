package service

import (
	"path"
	"strings"
)

var ignoredSkillDirs = map[string]struct{}{
	".git":          {},
	"node_modules":  {},
	".venv":         {},
	"__pycache__":   {},
	".pytest_cache": {},
	".mypy_cache":   {},
	".ruff_cache":   {},
}

var ignoredSkillFiles = map[string]struct{}{
	".DS_Store": {},
	"Thumbs.db": {},
}

// IsIgnoredSkillDir reports whether a directory name is a generated dependency,
// cache, or VCS directory excluded from skill digests and comparisons.
func IsIgnoredSkillDir(name string) bool {
	_, ok := ignoredSkillDirs[name]
	return ok
}

// IgnoredSkillDirOf returns the first ignored directory segment in a slash-separated
// relative path, or an empty string if none is present.
func IgnoredSkillDirOf(relPath string) string {
	clean := path.Clean(strings.ReplaceAll(relPath, "\\", "/"))
	parts := strings.Split(clean, "/")
	for i := 0; i < len(parts)-1; i++ {
		if IsIgnoredSkillDir(parts[i]) {
			return parts[i]
		}
	}
	return ""
}

// IsIgnoredSkillPath reports whether a slash-separated relative file path resides
// inside an ignored directory or matches an ignored OS metadata filename.
func IsIgnoredSkillPath(relPath string) bool {
	clean := path.Clean(strings.ReplaceAll(relPath, "\\", "/"))
	if IgnoredSkillDirOf(clean) != "" {
		return true
	}

	_, ok := ignoredSkillFiles[path.Base(clean)]
	return ok
}

// NormalizeLineEndings converts CRLF sequences to LF for cross-platform text comparison.
func NormalizeLineEndings(s string) string {
	return strings.ReplaceAll(s, "\r\n", "\n")
}
