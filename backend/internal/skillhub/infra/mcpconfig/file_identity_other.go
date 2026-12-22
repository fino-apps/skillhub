//go:build !unix && !windows

package mcpconfig

import "os"

// File identity cannot be verified on unsupported platforms.
func hasMultipleLinks(*os.File, os.FileInfo) bool {
	return true
}
