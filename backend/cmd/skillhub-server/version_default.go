//go:build (!darwin && !windows) || !skillhub_desktop

package main

import (
	"runtime"
	"strings"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

func newSelfUpdater() service.SelfUpdater {
	return nil
}

func currentAppInfo() service.AppInfo {
	version := strings.TrimSpace(appVersion)
	if version == "" {
		version = "dev"
	}

	return service.AppInfo{
		Version:         version,
		GitHash:         strings.TrimSpace(gitHash),
		BuildTime:       strings.TrimSpace(buildTime),
		Platform:        runtime.GOOS,
		Arch:            runtime.GOARCH,
		IsDesktop:       false,
		UpdateSupported: false,
	}
}
