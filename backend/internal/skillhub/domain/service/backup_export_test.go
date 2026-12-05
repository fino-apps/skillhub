package service

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestExportBackupRejectsCorruptSnapshot(t *testing.T) {
	ctx := t.Context()
	library := testSQLiteLibrary(t)
	dir := t.TempDir()
	path := filepath.Join(dir, "SKILL.md")
	require.NoError(t, os.WriteFile(path, []byte("---\nname: example\n---\nfirst"), 0600))
	version, _, err := library.saveDirectory(ctx, dir, "", Source{Kind: "folder"}, VersionInput{})
	require.NoError(t, err)
	snapshot := library.snapshotPath(string(version.ID))

	for _, includeLinks := range []bool{false, true} {
		t.Run(map[bool]string{
			false: "library",
			true:  "application",
		}[includeLinks], func(t *testing.T) {
			require.NoError(t, os.WriteFile(snapshot, []byte("invalid zip"), 0600))
			_, err := library.ExportBackup(ctx, includeLinks)
			require.ErrorContains(t, err, string(version.ID))
			require.ErrorContains(t, err, "快照无效")

			require.NoError(t, os.WriteFile(path, []byte("---\nname: example\n---\nchanged"), 0600))
			changed, _, err := Archive(dir)
			require.NoError(t, err)
			require.NoError(t, os.WriteFile(snapshot, changed, 0600))
			_, err = library.ExportBackup(ctx, includeLinks)
			require.ErrorContains(t, err, "快照无效")

			require.NoError(t, os.WriteFile(path, []byte("---\nname: example\n---\nfirst"), 0600))
			valid, _, err := Archive(dir)
			require.NoError(t, err)
			require.NoError(t, os.WriteFile(snapshot, valid, 0600))
			_, err = library.ExportBackup(ctx, includeLinks)
			require.NoError(t, err)
		})
	}
}
