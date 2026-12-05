//go:build !darwin && !linux

package service

import "os"

func makeGitTemp() (string, func(), error) {
	dir, err := os.MkdirTemp("", "skillhub-git-")
	if err != nil {
		return "", nil, err
	}
	return dir, func() {
		_ = os.RemoveAll(dir)
	}, nil
}
