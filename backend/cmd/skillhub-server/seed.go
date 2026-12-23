package main

import (
	"archive/zip"
	"bytes"
	"context"
	"embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/logs"
)

//go:embed default-library
var defaultLibraryFS embed.FS

const (
	defaultLibraryRoot   = "default-library"
	defaultLibraryMarker = ".default-library-seeded"
)

var (
	defaultLibraryOnce    sync.Once
	defaultLibraryArchive []byte
	defaultLibraryErr     error
)

func loadDefaultLibraryArchive() ([]byte, error) {
	defaultLibraryOnce.Do(func() {
		defaultLibraryArchive, defaultLibraryErr = packDefaultLibrary(defaultLibraryFS, defaultLibraryRoot)
	})
	return defaultLibraryArchive, defaultLibraryErr
}

func packDefaultLibrary(source fs.FS, root string) ([]byte, error) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	err := fs.WalkDir(source, root, func(entryPath string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() {
			return nil
		}

		name := strings.TrimPrefix(entryPath, root+"/")
		if name == "" || name == entryPath {
			return nil
		}

		data, err := fs.ReadFile(source, entryPath)
		if err != nil {
			return err
		}

		header := &zip.FileHeader{
			Name:   name,
			Method: zip.Store,
		}
		header.SetMode(0644)

		w, err := zw.CreateHeader(header)
		if err != nil {
			return err
		}

		_, err = w.Write(data)
		return err
	})
	if err != nil {
		_ = zw.Close()
		return nil, err
	}

	if err := zw.Close(); err != nil {
		return nil, err
	}

	return buf.Bytes(), nil
}

// seedDefaultLibrary imports the embedded curated library once on a fresh empty database.
func seedDefaultLibrary(ctx context.Context, provider db.Provider, library *service.Library, snapshotsDir string, archive []byte) error {
	if len(archive) == 0 {
		return nil
	}

	markerPath := filepath.Join(filepath.Dir(snapshotsDir), defaultLibraryMarker)
	if _, err := os.Stat(markerPath); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}

	var count int64
	if err := provider.NewSession(ctx).Table("skill").Count(&count).Error; err != nil {
		return err
	}

	if count == 0 {
		result, err := library.SeedDefaultLibrary(ctx, archive)
		if err != nil {
			return err
		}
		logs.Infow("seeded default skill library", "added", result.Added)
	}

	return os.WriteFile(markerPath, []byte("1\n"), 0600)
}
