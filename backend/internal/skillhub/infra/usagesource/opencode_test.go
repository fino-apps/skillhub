package usagesource

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	_ "github.com/mattn/go-sqlite3"
	"github.com/stretchr/testify/require"
)

func TestOpenCodeReader(t *testing.T) {
	ctx := context.Background()
	reader := OpenCodeReader{}

	t.Run("missing file", func(t *testing.T) {
		msgs, parts, found, err := reader.ReadOpenCode(ctx, filepath.Join(t.TempDir(), "missing.db"), 0)
		require.NoError(t, err)
		require.False(t, found)
		require.Empty(t, msgs)
		require.Empty(t, parts)
	})

	t.Run("missing session_v2 table", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "empty.db")
		db, err := sql.Open("sqlite3", path)
		require.NoError(t, err)
		require.NoError(t, db.Close())

		msgs, parts, found, err := reader.ReadOpenCode(ctx, path, 0)
		require.NoError(t, err)
		require.False(t, found)
		require.Empty(t, msgs)
		require.Empty(t, parts)
	})

	t.Run("reads messages and parts", func(t *testing.T) {
		path := filepath.Join(t.TempDir(), "opencode.db")
		db, err := sql.Open("sqlite3", path)
		require.NoError(t, err)
		defer func() { _ = db.Close() }()

		for _, query := range []string{
			`CREATE TABLE session_v2 (id TEXT, directory TEXT)`,
			`CREATE TABLE session_message (session_id TEXT, type TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)`,
			`CREATE TABLE session_part (session_id TEXT, type TEXT, time_created INTEGER, time_updated INTEGER, data TEXT)`,
		} {
			_, err = db.Exec(query)
			require.NoError(t, err)
		}

		now := time.Now().UnixMilli()
		_, err = db.Exec(`INSERT INTO session_v2 VALUES (?, ?)`, "sess-1", "/tmp/project")
		require.NoError(t, err)
		_, err = db.Exec(`INSERT INTO session_message VALUES (?, ?, ?, ?, ?)`, "sess-1", "skill", now, now, `{"name":"direct"}`)
		require.NoError(t, err)
		_, err = db.Exec(`INSERT INTO session_part VALUES (?, ?, ?, ?, ?)`, "sess-1", "tool", now, now, `{"name":"skill"}`)
		require.NoError(t, err)
		_, err = db.Exec(`INSERT INTO session_part VALUES (?, ?, ?, ?, ?)`, "sess-1", "tool", now, now, `{"name":"skill"}`)
		require.NoError(t, err)

		msgs, parts, found, err := reader.ReadOpenCode(ctx, path, now-1000)
		require.NoError(t, err)
		require.True(t, found)
		require.Len(t, msgs, 1)
		require.Equal(t, "sess-1", msgs[0].SessionID)
		require.Equal(t, "/tmp/project", msgs[0].Project)
		require.Len(t, parts, 2)
		require.Equal(t, int64(1), parts[0].Occurrence)
		require.Equal(t, int64(2), parts[1].Occurrence)
	})
}
