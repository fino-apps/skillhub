//go:build darwin && skillhub_desktop

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/egoist/mygo"
	"golang.org/x/sys/unix"
)

type desktopInstallOps struct {
	openApp        func(string) error
	confirmReplace func(existingVersion, newVersion string) (bool, error)
	quitBundle     func(string) error
}

func runDesktopImageInstaller(ctx context.Context, bundle string) error {
	stop := context.AfterFunc(ctx, mygo.App.Quit)
	defer stop()

	mygo.App.WhenReady(func() {
		go func() {
			defer mygo.App.Quit()

			if err := installDesktopBundle(bundle, "/Applications", confirmDesktopReplace); err != nil {
				mygo.Dialog.Error("skillhub 安装提示", err.Error())
			}
		}()
	})
	return mygo.App.Run()
}

func confirmDesktopReplace(existingVersion, newVersion string) (bool, error) {
	message := "「应用程序」中已存在不同版本的 skillhub，是否替换为当前版本？"
	if existingVersion != "" && newVersion != "" && existingVersion != newVersion {
		message = fmt.Sprintf(
			"「应用程序」中已安装 skillhub（v%s），是否替换为 v%s？",
			strings.TrimPrefix(existingVersion, "v"),
			strings.TrimPrefix(newVersion, "v"),
		)
	}

	result, err := mygo.Dialog.Message(mygo.MessageOptions{
		Type:          mygo.MessageQuestion,
		Title:         "更新 skillhub",
		Message:       message,
		Detail:        "替换前会自动退出正在运行的旧版本，本地技能库数据不会丢失。",
		Buttons:       []string{"替换并打开", "取消"},
		DefaultButton: 0,
		CancelButton:  1,
	})
	if err != nil {
		return false, err
	}
	return result.Button == 0, nil
}

// desktopImageBundle returns the bundle path when launched from a mounted,
// read-only volume or Gatekeeper App Translocation path. Running a development
// build never modifies Applications.
func desktopImageBundle() (string, bool, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", false, err
	}

	bundle := filepath.Dir(filepath.Dir(filepath.Dir(executable)))
	if !isInstallableBundlePath(bundle) {
		return "", false, nil
	}

	var volume syscall.Statfs_t
	if err := syscall.Statfs(bundle, &volume); err != nil {
		return "", false, err
	}
	if volume.Flags&unix.MNT_RDONLY == 0 {
		return "", false, nil
	}

	return bundle, true, nil
}

func isInstallableBundlePath(bundle string) bool {
	if filepath.Base(bundle) != "skillhub.app" {
		return false
	}
	return strings.HasPrefix(bundle, "/Volumes/") || strings.Contains(bundle, "/AppTranslocation/")
}

func installDesktopBundle(
	bundle, applications string,
	confirmReplace func(existingVersion, newVersion string) (bool, error),
) error {
	return installDesktopBundleWith(bundle, applications, desktopInstallOps{
		openApp: func(destination string) error {
			return exec.Command("/usr/bin/open", "-n", destination).Run()
		},
		confirmReplace: confirmReplace,
		quitBundle:     quitRunningDesktopBundle,
	})
}

func installDesktopBundleWith(bundle, applications string, ops desktopInstallOps) error {
	destination := filepath.Join(applications, "skillhub.app")
	if _, err := os.Lstat(destination); err == nil {
		return openOrReplaceExistingDesktop(bundle, applications, destination, ops)
	} else if !os.IsNotExist(err) {
		return fmt.Errorf("无法检查已有应用：%w", err)
	}

	staging, copyPath, err := stageDesktopBundle(bundle, applications, "请打开 Finder 的「应用程序」，再将 skillhub 拖入")
	if err != nil {
		return err
	}
	defer os.RemoveAll(staging)

	if err := unix.RenamexNp(copyPath, destination, unix.RENAME_EXCL); err != nil {
		if errors.Is(err, unix.EEXIST) {
			return openOrReplaceExistingDesktop(bundle, applications, destination, ops)
		}
		return fmt.Errorf("安装应用失败：%w。请打开 Finder 的「应用程序」，再将 skillhub 拖入", err)
	}
	if err := ops.openApp(destination); err != nil {
		return fmt.Errorf("应用已安装，但无法自动打开：%w。请从「应用程序」打开 skillhub", err)
	}
	return nil
}

func openOrReplaceExistingDesktop(bundle, applications, destination string, ops desktopInstallOps) error {
	matches, err := desktopBundlesMatch(bundle, destination)
	if err != nil {
		return fmt.Errorf("无法比较已有应用：%w", err)
	}
	if matches {
		if err := ops.openApp(destination); err != nil {
			return fmt.Errorf("无法打开已安装的 skillhub：%w。请从「应用程序」打开", err)
		}
		return nil
	}

	if err := verifySameDesktopBundle(bundle, destination); err != nil {
		return err
	}

	if ops.confirmReplace == nil {
		return fmt.Errorf("「应用程序」中已有 skillhub。请退出旧版本，打开 Finder 的「应用程序」，再将 skillhub 拖入并替换。")
	}

	existingVersion, _ := readBundlePlistValue(destination, "CFBundleShortVersionString")
	newVersion, _ := readBundlePlistValue(bundle, "CFBundleShortVersionString")
	confirmed, err := ops.confirmReplace(existingVersion, newVersion)
	if err != nil {
		return fmt.Errorf("无法确认是否替换已有应用：%w", err)
	}
	if !confirmed {
		return nil
	}

	staging, copyPath, err := stageDesktopBundle(bundle, applications, "请退出旧版本，打开 Finder 的「应用程序」，再将 skillhub 拖入并替换")
	if err != nil {
		return err
	}
	defer os.RemoveAll(staging)

	if ops.quitBundle != nil {
		if err := ops.quitBundle(destination); err != nil {
			return err
		}
	}

	backupPath := filepath.Join(staging, "skillhub-previous.app")
	if err := os.Rename(destination, backupPath); err != nil {
		return fmt.Errorf("无法替换已有应用：%w。请退出旧版本，打开 Finder 的「应用程序」，再将 skillhub 拖入并替换", err)
	}
	if err := os.Rename(copyPath, destination); err != nil {
		_ = os.Rename(backupPath, destination)
		return fmt.Errorf("替换应用失败：%w。请退出旧版本，打开 Finder 的「应用程序」，再将 skillhub 拖入并替换", err)
	}

	if err := ops.openApp(destination); err != nil {
		return fmt.Errorf("应用已更新，但无法自动打开：%w。请从「应用程序」打开 skillhub", err)
	}
	return nil
}

func stageDesktopBundle(bundle, applications, manualHint string) (string, string, error) {
	staging, err := os.MkdirTemp(applications, ".skillhub-install-")
	if err != nil {
		return "", "", fmt.Errorf("无法写入「应用程序」：%w。%s", err, manualHint)
	}

	copyPath := filepath.Join(staging, "skillhub.app")
	if output, err := exec.Command("/usr/bin/ditto", bundle, copyPath).CombinedOutput(); err != nil {
		os.RemoveAll(staging)
		return "", "", fmt.Errorf("复制应用失败：%s (%w)。%s", strings.TrimSpace(string(output)), err, manualHint)
	}

	return staging, copyPath, nil
}

func verifySameDesktopBundle(source, destination string) error {
	sourceID, err := readBundlePlistValue(source, "CFBundleIdentifier")
	if err != nil || sourceID == "" {
		return fmt.Errorf("无法读取当前应用标识。请退出旧版本，打开 Finder 的「应用程序」，再将 skillhub 拖入并替换。")
	}

	destinationID, err := readBundlePlistValue(destination, "CFBundleIdentifier")
	if err != nil || destinationID != sourceID {
		return fmt.Errorf("「应用程序」中已存在非 skillhub 的同名应用。请先自行检查并处理「应用程序」中的 skillhub，再重新安装。")
	}

	return nil
}

func readBundlePlistValue(bundle, key string) (string, error) {
	plistPath := filepath.Join(bundle, "Contents", "Info.plist")
	output, err := exec.Command("/usr/bin/plutil", "-extract", key, "raw", "-o", "-", plistPath).Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(output)), nil
}

func quitRunningDesktopBundle(destination string) error {
	cleanPath := filepath.Clean(destination)
	prefixes := []string{cleanPath + "/Contents/MacOS/"}
	if resolved, err := filepath.EvalSymlinks(cleanPath); err == nil && resolved != cleanPath {
		prefixes = append(prefixes, resolved+"/Contents/MacOS/")
	}

	output, err := exec.Command("/bin/ps", "-axo", "pid=,comm=").Output()
	if err != nil {
		return fmt.Errorf("无法检查运行中的旧版本：%w。请先手动退出 skillhub 后再试", err)
	}

	pids := parseBundleProcessPIDs(string(output), os.Getpid(), prefixes...)
	if len(pids) == 0 {
		return nil
	}

	for _, pid := range pids {
		if err := syscall.Kill(pid, syscall.SIGTERM); err != nil && !errors.Is(err, syscall.ESRCH) {
			return fmt.Errorf("无法退出正在运行的旧版本：%w。请先手动退出 skillhub 后再试", err)
		}
	}

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		alive := false
		for _, pid := range pids {
			if err := syscall.Kill(pid, 0); !errors.Is(err, syscall.ESRCH) {
				alive = true
				break
			}
		}
		if !alive {
			return nil
		}
		time.Sleep(100 * time.Millisecond)
	}

	return fmt.Errorf("等待旧版本退出超时。请先手动退出 skillhub 后再试")
}

func parseBundleProcessPIDs(output string, selfPID int, prefixes ...string) []int {
	var pids []int
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		pidText, comm, ok := strings.Cut(line, " ")
		if !ok {
			continue
		}

		pid, err := strconv.Atoi(pidText)
		if err != nil || pid <= 0 || pid == selfPID {
			continue
		}

		comm = strings.TrimSpace(comm)
		for _, prefix := range prefixes {
			if prefix != "" && strings.HasPrefix(comm, prefix) {
				pids = append(pids, pid)
				break
			}
		}
	}
	return pids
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
