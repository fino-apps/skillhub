//go:build unix

package mcpconfig

import (
	"os"
	"syscall"
)

func hasMultipleLinks(_ *os.File, info os.FileInfo) bool {
	stat, ok := info.Sys().(*syscall.Stat_t)
	return !ok || stat.Nlink > 1
}
