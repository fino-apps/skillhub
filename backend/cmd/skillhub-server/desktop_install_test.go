//go:build darwin && skillhub_desktop

package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

func TestInstallDesktopBundlePreservesExistingApplication(t *testing.T) {
	applications := t.TempDir()
	destination := filepath.Join(applications, "skillhub.app")
	if err := os.Mkdir(destination, 0o755); err != nil {
		t.Fatal(err)
	}
	marker := filepath.Join(destination, "existing")
	if err := os.WriteFile(marker, []byte("old version"), 0o644); err != nil {
		t.Fatal(err)
	}

	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "new"), []byte("new version"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := installDesktopBundleWith(source, applications, func(string) error {
		t.Fatal("should not open a different application")
		return nil
	}); err == nil || !strings.Contains(err.Error(), "已有 skillhub") {
		t.Fatalf("expected the existing application warning, got %v", err)
	}
	if contents, err := os.ReadFile(marker); err != nil || string(contents) != "old version" {
		t.Fatalf("existing application changed: %q, %v", contents, err)
	}
}

func TestInstallDesktopBundleOpenFailureCanRetry(t *testing.T) {
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "app"), []byte("version"), 0o644); err != nil {
		t.Fatal(err)
	}
	applications := t.TempDir()
	launchErr := errors.New("launch failed")
	err := installDesktopBundleWith(source, applications, func(string) error { return launchErr })
	if !errors.Is(err, launchErr) || !strings.Contains(err.Error(), "已安装") {
		t.Fatalf("expected installed but failed to open: %v", err)
	}

	opened := false
	err = installDesktopBundleWith(source, applications, func(string) error {
		opened = true
		return nil
	})
	if err != nil || !opened {
		t.Fatalf("retry: opened=%v, err=%v", opened, err)
	}
}

func TestInstallDesktopBundleConcurrent(t *testing.T) {
	source := t.TempDir()
	if err := os.WriteFile(filepath.Join(source, "app"), []byte("version"), 0o644); err != nil {
		t.Fatal(err)
	}
	applications := t.TempDir()
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results <- installDesktopBundleWith(source, applications, func(path string) error {
				if path != filepath.Join(applications, "skillhub.app") {
					t.Errorf("unexpected application path: %s", path)
				}
				return nil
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
