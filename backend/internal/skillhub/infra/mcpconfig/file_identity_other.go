//go:build !unix

package mcpconfig

import "os"

// File identity cannot be verified on unsupported platforms.
func hasMultipleLinks(os.FileInfo) bool {
	return true
}
