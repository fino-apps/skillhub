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
				mygo.Dialog.Error("skillhub Installation", err.Error())
			}
		}()
	})
	return mygo.App.Run()
}

func confirmDesktopReplace(existingVersion, newVersion string) (bool, error) {
	message := "A different version of skillhub is already installed in Applications. Replace it with this version?"
	if existingVersion != "" && newVersion != "" && existingVersion != newVersion {
		message = fmt.Sprintf(
			"skillhub (v%s) is already installed in Applications. Replace it with v%s?",
			strings.TrimPrefix(existingVersion, "v"),
			strings.TrimPrefix(newVersion, "v"),
		)
	}

	result, err := mygo.Dialog.Message(mygo.MessageOptions{
		Type:          mygo.MessageQuestion,
		Title:         "Update skillhub",
		Message:       message,
		Detail:        "The running version will quit before replacing. Your local skill library data will not be lost.",
		Buttons:       []string{"Replace and Open", "Cancel"},
		DefaultButton: 0,
		CancelButton:  1,
	})
	if err != nil {
		return false, err
	}
	return result.Button == 0, nil
}

// desktopImageBundle returns the bundle path when launched from a mounted,
// read-only volume. Running a development build never modifies Applications.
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
	return filepath.Base(bundle) == "skillhub.app" && strings.HasPrefix(bundle, "/Volumes/")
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
		return fmt.Errorf("failed to inspect existing app: %w", err)
	}

	staging, copyPath, err := stageDesktopBundle(bundle, applications, "Please open Applications in Finder and drag skillhub into it")
	if err != nil {
		return err
	}
	defer os.RemoveAll(staging)

	if err := unix.RenamexNp(copyPath, destination, unix.RENAME_EXCL); err != nil {
		if errors.Is(err, unix.EEXIST) {
			return openOrReplaceExistingDesktop(bundle, applications, destination, ops)
		}
		return fmt.Errorf("failed to install app: %w. Please open Applications in Finder and drag skillhub into it", err)
	}
	if err := ops.openApp(destination); err != nil {
		return fmt.Errorf("app installed, but failed to open automatically: %w. Please open skillhub from Applications", err)
	}
	return nil
}

func openOrReplaceExistingDesktop(bundle, applications, destination string, ops desktopInstallOps) error {
	matches, err := desktopBundlesMatch(bundle, destination)
	if err != nil {
		return fmt.Errorf("failed to compare existing app: %w", err)
	}
	if matches {
		if err := ops.openApp(destination); err != nil {
			return fmt.Errorf("failed to open installed skillhub: %w. Please open it from Applications", err)
		}
		return nil
	}

	if err := verifySameDesktopBundle(bundle, destination); err != nil {
		return err
	}

	if ops.confirmReplace == nil {
		return fmt.Errorf("skillhub already exists in Applications. Please quit the old version, open Applications in Finder, and drag skillhub in to replace it.")
	}

	existingVersion, _ := readBundlePlistValue(destination, "CFBundleShortVersionString")
	newVersion, _ := readBundlePlistValue(bundle, "CFBundleShortVersionString")
	confirmed, err := ops.confirmReplace(existingVersion, newVersion)
	if err != nil {
		return fmt.Errorf("failed to confirm replacing existing app: %w", err)
	}
	if !confirmed {
		return nil
	}

	staging, copyPath, err := stageDesktopBundle(bundle, applications, "Please quit the old version, open Applications in Finder, and drag skillhub in to replace it")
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
		return fmt.Errorf("failed to replace existing app: %w. Please quit the old version, open Applications in Finder, and drag skillhub in to replace it", err)
	}
	if err := os.Rename(copyPath, destination); err != nil {
		_ = os.Rename(backupPath, destination)
		return fmt.Errorf("failed to replace app: %w. Please quit the old version, open Applications in Finder, and drag skillhub in to replace it", err)
	}

	if err := ops.openApp(destination); err != nil {
		return fmt.Errorf("app updated, but failed to open automatically: %w. Please open skillhub from Applications", err)
	}
	return nil
}

func stageDesktopBundle(bundle, applications, manualHint string) (string, string, error) {
	staging, err := os.MkdirTemp(applications, ".skillhub-install-")
	if err != nil {
		return "", "", fmt.Errorf("cannot write to Applications: %w. %s", err, manualHint)
	}

	copyPath := filepath.Join(staging, "skillhub.app")
	if output, err := exec.Command("/usr/bin/ditto", bundle, copyPath).CombinedOutput(); err != nil {
		os.RemoveAll(staging)
		return "", "", fmt.Errorf("failed to copy app: %s (%w). %s", strings.TrimSpace(string(output)), err, manualHint)
	}

	return staging, copyPath, nil
}

func verifySameDesktopBundle(source, destination string) error {
	sourceID, err := readBundlePlistValue(source, "CFBundleIdentifier")
	if err != nil || sourceID == "" {
		return fmt.Errorf("failed to read current app identifier. Please quit the old version, open Applications in Finder, and drag skillhub in to replace it.")
	}

	destinationID, err := readBundlePlistValue(destination, "CFBundleIdentifier")
	if err != nil || destinationID != sourceID {
		return fmt.Errorf("a non-skillhub application with the same name already exists in Applications. Please inspect and handle it before reinstalling.")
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
		return fmt.Errorf("failed to inspect running old version: %w. Please quit skillhub manually and try again", err)
	}

	pids := parseBundleProcessPIDs(string(output), os.Getpid(), prefixes...)
	if len(pids) == 0 {
		return nil
	}

	for _, pid := range pids {
		if err := syscall.Kill(pid, syscall.SIGTERM); err != nil && !errors.Is(err, syscall.ESRCH) {
			return fmt.Errorf("failed to quit running old version: %w. Please quit skillhub manually and try again", err)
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

	return fmt.Errorf("timed out waiting for the old version to quit. Please quit skillhub manually and try again")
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
