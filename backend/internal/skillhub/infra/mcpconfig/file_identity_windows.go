//go:build windows

package mcpconfig

import (
	"os"

	"golang.org/x/sys/windows"
)

func hasMultipleLinks(file *os.File, _ os.FileInfo) bool {
	var data windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(windows.Handle(file.Fd()), &data); err != nil {
		return true
	}
	return data.NumberOfLinks > 1
}
