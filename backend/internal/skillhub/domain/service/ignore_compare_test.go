package service

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestIgnoreHelpers(t *testing.T) {
	require.True(t, IsIgnoredSkillDir("node_modules"))
	require.True(t, IsIgnoredSkillDir(".venv"))
	require.True(t, IsIgnoredSkillDir("__pycache__"))
	require.False(t, IsIgnoredSkillDir("scripts"))

	require.Equal(t, "node_modules", IgnoredSkillDirOf("node_modules/pkg/index.js"))
	require.Equal(t, ".venv", IgnoredSkillDirOf("tools/.venv/lib/mod.py"))
	require.Equal(t, "", IgnoredSkillDirOf("scripts/run.sh"))

	require.True(t, IsIgnoredSkillPath(".DS_Store"))
	require.True(t, IsIgnoredSkillPath("scripts/.DS_Store"))
	require.True(t, IsIgnoredSkillPath("sub/Thumbs.db"))
	require.True(t, IsIgnoredSkillPath("node_modules/a/b.js"))
	require.False(t, IsIgnoredSkillPath("SKILL.md"))

	require.Equal(t, "a\nb\nc", NormalizeLineEndings("a\r\nb\r\nc"))
}

func TestFilesAndArchiveIgnoreDependencyDirs(t *testing.T) {
	dir := t.TempDir()
	skillContent := "---\nname: demo\ndescription: test\n---\nhello\n"
	require.NoError(t, os.WriteFile(filepath.Join(dir, "SKILL.md"), []byte(skillContent), 0600))
	require.NoError(t, os.MkdirAll(filepath.Join(dir, "scripts"), 0700))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "scripts", "run.sh"), []byte("#!/bin/sh\necho ok\n"), 0700))

	_, baseDigest, err := Archive(dir)
	require.NoError(t, err)

	for _, rel := range []string{
		"node_modules/left-pad/index.js",
		".venv/lib/python/site.py",
		"scripts/__pycache__/run.pyc",
		".pytest_cache/v/cache/nodeids",
		".mypy_cache/cache.db",
		".ruff_cache/0.1",
		".DS_Store",
		"scripts/Thumbs.db",
	} {
		full := filepath.Join(dir, filepath.FromSlash(rel))
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0700))
		require.NoError(t, os.WriteFile(full, []byte("junk"), 0600))
	}

	paths, err := Files(dir)
	require.NoError(t, err)
	require.Equal(t, []string{"SKILL.md", "scripts/run.sh"}, paths)

	_, afterDigest, err := Archive(dir)
	require.NoError(t, err)
	require.Equal(t, baseDigest, afterDigest)
}

func TestCompareToleratesLineEndingsAndGuardsLargeFiles(t *testing.T) {
	leftDir := t.TempDir()
	rightDir := t.TempDir()

	manifestLF := "---\nname: demo\ndescription: test\n---\nline1\nline2\n"
	manifestCRLF := "---\r\nname: demo\r\ndescription: test\r\n---\r\nline1\r\nline2\r\n"
	require.NoError(t, os.WriteFile(filepath.Join(leftDir, "SKILL.md"), []byte(manifestLF), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(rightDir, "SKILL.md"), []byte(manifestCRLF), 0600))

	lib := &Library{}
	diff, err := lib.Compare(context.Background(), Location{LocalPath: leftDir}, Location{LocalPath: rightDir})
	require.NoError(t, err)
	require.Empty(t, diff.Files)
	require.NotEqual(t, diff.LeftDigest, diff.RightDigest)

	large := strings.Repeat("line\n", DiffFileLineLimit+10)
	require.NoError(t, os.WriteFile(filepath.Join(leftDir, "big.txt"), []byte("small\n"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(rightDir, "big.txt"), []byte(large), 0600))

	diff, err = lib.Compare(context.Background(), Location{LocalPath: leftDir}, Location{LocalPath: rightDir})
	require.NoError(t, err)
	require.Len(t, diff.Files, 1)
	require.Equal(t, "big.txt", diff.Files[0].Path)
	require.Empty(t, diff.Files[0].LeftText)
	require.Empty(t, diff.Files[0].RightText)
	require.NotEmpty(t, diff.Files[0].Detail)

	exact := strings.Repeat("line\n", DiffFileLineLimit)
	require.False(t, exceedsLineLimit(exact, DiffFileLineLimit))
	require.True(t, exceedsLineLimit(exact+"extra\n", DiffFileLineLimit))
}

func TestCompareCapsTextFiles(t *testing.T) {
	leftDir := t.TempDir()
	rightDir := t.TempDir()
	manifest := "---\nname: demo\ndescription: test\n---\nbody\n"
	require.NoError(t, os.WriteFile(filepath.Join(leftDir, "SKILL.md"), []byte(manifest), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(rightDir, "SKILL.md"), []byte(manifest), 0600))

	for i := 0; i < MaxCompareTextFiles+5; i++ {
		name := fmt.Sprintf("f-%03d.txt", i)
		require.NoError(t, os.WriteFile(filepath.Join(rightDir, name), []byte("hello\n"), 0600))
	}

	lib := &Library{}
	diff, err := lib.Compare(context.Background(), Location{LocalPath: leftDir}, Location{LocalPath: rightDir})
	require.NoError(t, err)
	require.Len(t, diff.Files, MaxCompareTextFiles+5)

	withText := 0
	omitted := 0
	for _, file := range diff.Files {
		if file.RightText != "" {
			withText++
		} else {
			omitted++
			require.NotEmpty(t, file.Detail)
		}
	}
	require.Equal(t, MaxCompareTextFiles, withText)
	require.Equal(t, 5, omitted)
}
