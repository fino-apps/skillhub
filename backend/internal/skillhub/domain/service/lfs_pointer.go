package service

import (
	"io"
	"os"
	"regexp"
	"strings"
)

var lfsOID = regexp.MustCompile(`(?m)^oid sha256:[0-9a-f]{64}\r?$`)
var lfsSize = regexp.MustCompile(`(?m)^size [0-9]+\r?$`)

type LFSPointerError struct {
	Path string
}

func (e *LFSPointerError) Error() string {
	return "技能文件 " + e.Path + " 是 Git LFS 指针，请获取完整文件后重试"
}

func isLFSPointer(data []byte) bool {
	const version = "version https://git-lfs.github.com/spec/v1"
	return len(data) <= 1024 &&
		(strings.HasPrefix(string(data), version+"\n") || strings.HasPrefix(string(data), version+"\r\n")) &&
		lfsOID.Match(data) && lfsSize.Match(data)
}

// checkSkillFiles prevents LFS pointers from being saved as actual skill files.
func checkSkillFiles(dir string) error {
	paths, err := Files(dir)
	if err != nil {
		return err
	}

	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer func() {
		_ = root.Close()
	}()

	for _, path := range paths {
		file, err := root.Open(path)
		if err != nil {
			return err
		}

		data, readErr := io.ReadAll(io.LimitReader(file, 1025))
		closeErr := file.Close()
		if readErr != nil {
			return readErr
		}

		if closeErr != nil {
			return closeErr
		}

		if isLFSPointer(data) {
			return &LFSPointerError{Path: path}
		}
	}
	return nil
}
