//go:build !unix && !windows

package mcpconfig

// Automatic writes are unavailable when cross-process locking is unsupported.
func lockJournal(string) (func(), error) {
	return nil, ErrInvalid
}
