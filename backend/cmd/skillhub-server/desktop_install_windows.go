//go:build windows && skillhub_desktop

package main

import "context"

func desktopImageBundle() (string, bool, error) {
	return "", false, nil
}

func runDesktopImageInstaller(context.Context, string) error {
	return nil
}
