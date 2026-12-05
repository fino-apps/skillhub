package service

import (
	"errors"
	"strings"
	"testing"
)

func TestGitFailureHint(t *testing.T) {
	for _, test := range []struct {
		cause string
		want  string
	}{
		{"fatal: could not read Username for 'https://github.com'", "可能不存在"},
		{"fatal: repository not found", "可能不存在"},
		{"Could not resolve host: github.com", "连接 GitHub 失败"},
		{"unexpected git error", "检查网络"},
	} {
		if got := gitFailureHint(errors.New(test.cause)); !strings.Contains(got, test.want) {
			t.Errorf("gitFailureHint(%q) = %q, want %q", test.cause, got, test.want)
		}
	}
}
