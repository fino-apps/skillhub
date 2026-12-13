package main

import (
	"context"
	_ "embed"
	"errors"
	"os"
	"path/filepath"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	"github.com/fino-io/finokit/db"
	"github.com/fino-io/finokit/logs"
)

//go:embed default-library.zip
var defaultLibraryArchive []byte

const defaultLibraryMarker = ".default-library-seeded"

// seedDefaultLibrary imports the embedded curated library once on a fresh empty database.
func seedDefaultLibrary(ctx context.Context, provider db.Provider, library *service.Library, snapshotsDir string) error {
	if len(defaultLibraryArchive) == 0 {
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
		result, err := library.SeedDefaultLibrary(ctx, defaultLibraryArchive)
		if err != nil {
			return err
		}
		logs.Infow("seeded default skill library", "added", result.Added)
	}

	return os.WriteFile(markerPath, []byte("1\n"), 0600)
}
