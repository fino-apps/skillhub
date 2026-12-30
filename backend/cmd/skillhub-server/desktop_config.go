//go:build (darwin || windows) && skillhub_desktop

package main

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/fino-io/finokit/config"
	"github.com/fino-io/finokit/config/source/memory"
	"github.com/fino-io/finokit/logs"
)

func sqliteDSN(data string) string {
	path := filepath.ToSlash(filepath.Join(data, "catalog.db"))
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	dsn := url.URL{
		Scheme:   "file",
		Path:     path,
		RawQuery: "_journal_mode=WAL&_busy_timeout=5000&_foreign_keys=on",
	}
	return dsn.String()
}

func desktopLogDir(data string) (string, string, error) {
	if runtime.GOOS == "windows" {
		if cacheDir, err := os.UserCacheDir(); err == nil && cacheDir != "" {
			dir := filepath.Join(cacheDir, "skillhub", "Logs")
			return dir, filepath.Join(dir, "app.log"), nil
		}
		dir := filepath.Join(data, "logs")
		return dir, filepath.Join(dir, "app.log"), nil
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return "", "", err
	}
	return filepath.Join(home, "Library", "Logs", "skillhub"), "~/Library/Logs/skillhub/app.log", nil
}

func configureDesktop(data, logPath string) error {
	var paginationKey [32]byte
	rand.Read(paginationKey[:])
	settings, err := json.Marshal(map[string]any{
		"db": map[string]string{
			"driver": "sqlite",
			"dsn":    sqliteDSN(data),
		},
		"pagination": map[string]string{"encodedKey": base64.StdEncoding.EncodeToString(paginationKey[:])},
		"logs": map[string]any{
			"level":  "info",
			"output": "file",
			"file":   map[string]string{"path": logPath},
		},
	})
	if err != nil {
		return err
	}

	if err := config.InitDefault(config.WithWatcherDisabled(), config.WithSource(memory.NewSource(memory.WithJSON(settings)))); err != nil {
		return err
	}
	return logs.NewConfig()
}
