//go:build darwin && skillhub_desktop

package main

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func writeTestBundle(t *testing.T, dir, bundleID, version, payload string) {
	t.Helper()

	contentsDir := filepath.Join(dir, "Contents")
	if err := os.MkdirAll(contentsDir, 0o755); err != nil {
		t.Fatal(err)
	}

	if bundleID != "" {
		plist := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleIdentifier</key>
	<string>%s</string>
	<key>CFBundleShortVersionString</key>
	<string>%s</string>
</dict>
</plist>
`, bundleID, version)
		if err := os.WriteFile(filepath.Join(contentsDir, "Info.plist"), []byte(plist), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	if err := os.WriteFile(filepath.Join(dir, "app"), []byte(payload), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestInstallDesktopBundleReplacesExistingAfterConfirm(t *testing.T) {
	applications := t.TempDir()
	destination := filepath.Join(applications, "skillhub.app")
	writeTestBundle(t, destination, "io.fino.skillhub", "0.1.0", "old version")

	source := t.TempDir()
	writeTestBundle(t, source, "io.fino.skillhub", "0.2.0", "new version")

	var events []string
	var confirmedOld, confirmedNew string
	err := installDesktopBundleWith(source, applications, desktopInstallOps{
		confirmReplace: func(existingVersion, newVersion string) (bool, error) {
			events = append(events, "confirm")
			confirmedOld = existingVersion
			confirmedNew = newVersion
			return true, nil
		},
		quitBundle: func(path string) error {
			events = append(events, "quit")
			if path != destination {
				t.Errorf("unexpected quit path: %s", path)
			}
			return nil
		},
		openApp: func(path string) error {
			events = append(events, "open")
			if path != destination {
				t.Errorf("unexpected open path: %s", path)
			}
			return nil
		},
	})
	if err != nil {
		t.Fatalf("replace existing application: %v", err)
	}
	if confirmedOld != "0.1.0" || confirmedNew != "0.2.0" {
		t.Fatalf("unexpected confirm versions: old=%q new=%q", confirmedOld, confirmedNew)
	}
	if !reflect.DeepEqual(events, []string{"confirm", "quit", "open"}) {
		t.Fatalf("unexpected event order: %v", events)
	}
	if contents, err := os.ReadFile(filepath.Join(destination, "app")); err != nil || string(contents) != "new version" {
		t.Fatalf("replaced application: %q, %v", contents, err)
	}
}

func TestInstallDesktopBundleCancelReplacePreservesExisting(t *testing.T) {
	applications := t.TempDir()
	destination := filepath.Join(applications, "skillhub.app")
	writeTestBundle(t, destination, "io.fino.skillhub", "0.1.0", "old version")

	source := t.TempDir()
	writeTestBundle(t, source, "io.fino.skillhub", "0.2.0", "new version")

	err := installDesktopBundleWith(source, applications, desktopInstallOps{
		confirmReplace: func(string, string) (bool, error) {
			return false, nil
		},
		quitBundle: func(string) error {
			t.Fatal("should not quit when user cancels")
			return nil
		},
		openApp: func(string) error {
			t.Fatal("should not open when user cancels")
			return nil
		},
	})
	if err != nil {
		t.Fatalf("expected nil on cancel, got %v", err)
	}
	if contents, err := os.ReadFile(filepath.Join(destination, "app")); err != nil || string(contents) != "old version" {
		t.Fatalf("existing application changed: %q, %v", contents, err)
	}
}

func TestInstallDesktopBundleRejectsForeignApplication(t *testing.T) {
	applications := t.TempDir()
	destination := filepath.Join(applications, "skillhub.app")
	writeTestBundle(t, destination, "com.example.other", "1.0.0", "other app")

	source := t.TempDir()
	writeTestBundle(t, source, "io.fino.skillhub", "0.2.0", "new version")

	err := installDesktopBundleWith(source, applications, desktopInstallOps{
		confirmReplace: func(string, string) (bool, error) {
			t.Fatal("should not confirm replacing a foreign app")
			return true, nil
		},
		quitBundle: func(string) error {
			t.Fatal("should not quit a foreign app")
			return nil
		},
		openApp: func(string) error {
			t.Fatal("should not open a foreign app")
			return nil
		},
	})
	if err == nil || !strings.Contains(err.Error(), "non-skillhub") {
		t.Fatalf("expected foreign application error, got %v", err)
	}
	if contents, err := os.ReadFile(filepath.Join(destination, "app")); err != nil || string(contents) != "other app" {
		t.Fatalf("foreign application changed: %q, %v", contents, err)
	}
}

func TestInstallDesktopBundleQuitFailurePreservesExisting(t *testing.T) {
	applications := t.TempDir()
	destination := filepath.Join(applications, "skillhub.app")
	writeTestBundle(t, destination, "io.fino.skillhub", "0.1.0", "old version")

	source := t.TempDir()
	writeTestBundle(t, source, "io.fino.skillhub", "0.2.0", "new version")

	quitErr := errors.New("quit timed out")
	err := installDesktopBundleWith(source, applications, desktopInstallOps{
		confirmReplace: func(string, string) (bool, error) {
			return true, nil
		},
		quitBundle: func(string) error {
			return quitErr
		},
		openApp: func(string) error {
			t.Fatal("should not open when quit fails")
			return nil
		},
	})
	if !errors.Is(err, quitErr) {
		t.Fatalf("expected quit error, got %v", err)
	}
	if contents, err := os.ReadFile(filepath.Join(destination, "app")); err != nil || string(contents) != "old version" {
		t.Fatalf("existing application changed: %q, %v", contents, err)
	}
}

func TestInstallDesktopBundleOpenFailureCanRetry(t *testing.T) {
	source := t.TempDir()
	writeTestBundle(t, source, "io.fino.skillhub", "0.2.0", "version")

	applications := t.TempDir()
	launchErr := errors.New("launch failed")
	err := installDesktopBundleWith(source, applications, desktopInstallOps{
		openApp: func(string) error { return launchErr },
	})
	if !errors.Is(err, launchErr) || !strings.Contains(err.Error(), "installed") {
		t.Fatalf("expected installed but failed to open: %v", err)
	}

	opened := false
	err = installDesktopBundleWith(source, applications, desktopInstallOps{
		openApp: func(string) error {
			opened = true
			return nil
		},
	})
	if err != nil || !opened {
		t.Fatalf("retry: opened=%v, err=%v", opened, err)
	}
}

func TestInstallDesktopBundleConcurrent(t *testing.T) {
	source := t.TempDir()
	writeTestBundle(t, source, "io.fino.skillhub", "0.2.0", "version")

	applications := t.TempDir()
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- installDesktopBundleWith(source, applications, desktopInstallOps{
				openApp: func(path string) error {
					if path != filepath.Join(applications, "skillhub.app") {
						t.Errorf("unexpected application path: %s", path)
					}
					return nil
				},
			})
		}()
	}
	wg.Wait()
	close(results)
	for err := range results {
		if err != nil {
			t.Errorf("concurrent installation: %v", err)
		}
	}
	if contents, err := os.ReadFile(filepath.Join(applications, "skillhub.app", "app")); err != nil || string(contents) != "version" {
		t.Fatalf("installed application: %q, %v", contents, err)
	}
}

func TestParseBundleProcessPIDs(t *testing.T) {
	psOutput := strings.Join([]string{
		"  101 /Applications/skillhub.app/Contents/MacOS/skillhub",
		"  202 /Volumes/skillhub/skillhub.app/Contents/MacOS/skillhub",
		"  303 /Applications/Other App.app/Contents/MacOS/Other App",
		"  404 /Applications/skillhub.app/Contents/MacOS/helper",
		"  505 /Applications/skillhub.app/Contents/MacOS/skillhub",
	}, "\n")

	pids := parseBundleProcessPIDs(psOutput, 505, "/Applications/skillhub.app/Contents/MacOS/")
	if !reflect.DeepEqual(pids, []int{101, 404}) {
		t.Fatalf("unexpected pids: %v", pids)
	}
}

func TestDesktopBundlesMatch(t *testing.T) {
	source := t.TempDir()
	destination := t.TempDir()
	for _, dir := range []string{source, destination} {
		if err := os.WriteFile(filepath.Join(dir, "app"), []byte("same version"), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	matches, err := desktopBundlesMatch(source, destination)
	if err != nil || !matches {
		t.Fatalf("identical bundles: matches=%v, err=%v", matches, err)
	}

	if err := os.WriteFile(filepath.Join(destination, "app"), []byte("different version"), 0o644); err != nil {
		t.Fatal(err)
	}
	matches, err = desktopBundlesMatch(source, destination)
	if err != nil || matches {
		t.Fatalf("different bundles: matches=%v, err=%v", matches, err)
	}

	if _, err := desktopBundlesMatch(filepath.Join(source, "missing"), destination); err == nil {
		t.Fatal("expected an error when the source is missing")
	}
}

func TestIsInstallableBundlePath(t *testing.T) {
	cases := []struct {
		name string
		path string
		want bool
	}{
		{
			name: "dmg volume",
			path: "/Volumes/skillhub/skillhub.app",
			want: true,
		},
		{
			name: "app translocation",
			path: "/private/var/folders/ab/cd/T/AppTranslocation/1234-5678/d/skillhub.app",
			want: false,
		},
		{
			name: "applications dir",
			path: "/Applications/skillhub.app",
			want: false,
		},
		{
			name: "downloads dir",
			path: "/Users/alice/Downloads/skillhub.app",
			want: false,
		},
		{
			name: "other app on volume",
			path: "/Volumes/other/other.app",
			want: false,
		},
		{
			name: "other app in translocation",
			path: "/private/var/folders/ab/cd/T/AppTranslocation/1234-5678/d/other.app",
			want: false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isInstallableBundlePath(tc.path); got != tc.want {
				t.Fatalf("isInstallableBundlePath(%q) = %v, want %v", tc.path, got, tc.want)
			}
		})
	}
}
