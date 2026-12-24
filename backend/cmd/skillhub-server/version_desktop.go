//go:build (darwin || windows) && skillhub_desktop

package main

import (
	"context"
	"runtime"
	"strings"
	"time"

	"github.com/egoist/mygo"
	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
)

type mygoSelfUpdater struct{}

func newSelfUpdater() service.SelfUpdater {
	if isPrereleaseVersion(currentAppInfo().Version) {
		mygo.Updater.SetPrereleases(true)
	}
	return mygoSelfUpdater{}
}

func isPrereleaseVersion(version string) bool {
	return strings.Contains(strings.TrimSpace(version), "-")
}

func (mygoSelfUpdater) Enabled() bool {
	return mygo.Updater.Enabled()
}

func (mygoSelfUpdater) Check(ctx context.Context) (*service.SelfUpdateRelease, error) {
	up, err := mygo.Updater.Check(ctx)
	if err != nil || up == nil {
		return nil, err
	}

	publishedAt := ""
	if !up.Date.IsZero() {
		publishedAt = up.Date.UTC().Format(time.RFC3339)
	}

	return &service.SelfUpdateRelease{
		Version:     up.Version,
		Notes:       up.Notes,
		PublishedAt: publishedAt,
		Install:     up.Install,
	}, nil
}

func (mygoSelfUpdater) Relaunch() {
	mygo.App.Relaunch()
}

func currentAppInfo() service.AppInfo {
	version := strings.TrimSpace(mygo.App.Version())
	if version == "" {
		version = strings.TrimSpace(appVersion)
	}
	if version == "" {
		version = "dev"
	}

	return service.AppInfo{
		Version:         version,
		GitHash:         strings.TrimSpace(gitHash),
		BuildTime:       strings.TrimSpace(buildTime),
		Platform:        runtime.GOOS,
		Arch:            runtime.GOARCH,
		IsDesktop:       true,
		UpdateSupported: mygo.Updater.Enabled(),
	}
}
