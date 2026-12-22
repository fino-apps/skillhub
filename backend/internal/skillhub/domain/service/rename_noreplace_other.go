//go:build !darwin && !linux && !windows

package service

import "errors"

func renameNoReplace(from, to string) error {
	return errors.New("当前系统暂不支持安全恢复目录")
}
