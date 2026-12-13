//go:build darwin && skillhub_desktop

package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// installDesktopFromImage only installs a bundle launched from a mounted,
// read-only volume. Running a development build never modifies Applications.
func installDesktopFromImage() (bool, error) {
	executable, err := os.Executable()
	if err != nil {
		return false, err
	}

	bundle := filepath.Dir(filepath.Dir(filepath.Dir(executable)))
	if filepath.Base(bundle) != "skillhub.app" || !strings.HasPrefix(bundle, "/Volumes/") {
		return false, nil
	}

	var volume syscall.Statfs_t
	if err := syscall.Statfs(bundle, &volume); err != nil {
		return false, err
	}
	if volume.Flags&unix.MNT_RDONLY == 0 {
		return false, nil
	}

	return true, installDesktopBundle(bundle, "/Applications")
}

func installDesktopBundle(bundle, applications string) error {
	return installDesktopBundleWith(bundle, applications, func(destination string) error {
		return exec.Command("/usr/bin/open", "-n", destination).Run()
	})
}

func installDesktopBundleWith(bundle, applications string, openApp func(string) error) error {
	destination := filepath.Join(applications, "skillhub.app")
	if _, err := os.Lstat(destination); err == nil {
		return openExistingDesktop(bundle, destination, openApp)
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("无法检查已有应用：%w", err)
	}

	staging, err := os.MkdirTemp(applications, ".skillhub-install-")
	if err != nil {
		return fmt.Errorf("无法写入「应用程序」：%w。请打开 Finder 的「应用程序」，再将 skillhub 拖入", err)
	}
	defer os.RemoveAll(staging)

	copyPath := filepath.Join(staging, "skillhub.app")
	if output, err := exec.Command("/usr/bin/ditto", bundle, copyPath).CombinedOutput(); err != nil {
		return fmt.Errorf("复制应用失败：%s (%w)。请打开 Finder 的「应用程序」，再将 skillhub 拖入", strings.TrimSpace(string(output)), err)
	}

	if err := unix.RenamexNp(copyPath, destination, unix.RENAME_EXCL); err != nil {
		if errors.Is(err, unix.EEXIST) {
			return openExistingDesktop(bundle, destination, openApp)
		}
		return fmt.Errorf("安装应用失败：%w。请打开 Finder 的「应用程序」，再将 skillhub 拖入", err)
	}
	if err := openApp(destination); err != nil {
		return fmt.Errorf("应用已安装，但无法自动打开：%w。请从「应用程序」打开 skillhub", err)
	}
	return nil
}

func openExistingDesktop(bundle, destination string, openApp func(string) error) error {
	matches, err := desktopBundlesMatch(bundle, destination)
	if err != nil {
		return fmt.Errorf("无法比较已有应用：%w", err)
	}
	if !matches {
		return fmt.Errorf("「应用程序」中已有 skillhub。请退出旧版本，打开 Finder 的「应用程序」，再将 skillhub 拖入并替换。")
	}
	if err := openApp(destination); err != nil {
		return fmt.Errorf("无法打开已安装的 skillhub：%w。请从「应用程序」打开", err)
	}
	return nil
}

func desktopBundlesMatch(source, destination string) (bool, error) {
	err := exec.Command("/usr/bin/diff", "-qr", source, destination).Run()
	if err == nil {
		return true, nil
	}
	var exitErr *exec.ExitError
	if errors.As(err, &exitErr) && exitErr.ExitCode() == 1 {
		return false, nil
	}
	return false, err
}
