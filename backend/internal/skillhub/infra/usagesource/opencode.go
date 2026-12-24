package usagesource

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"

	"github.com/fino-apps/skillhub/backend/internal/skillhub/domain/service"
	_ "github.com/mattn/go-sqlite3"
)

type OpenCodeReader struct{}

func (OpenCodeReader) ReadOpenCode(ctx context.Context, path string, sinceMillis int64) ([]service.OpenCodeMessage, []service.OpenCodePart, bool, error) {
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) { // #nosec G703 -- path is scoped to XDG_DATA_HOME/opencode or the user's home directory.
		return nil, nil, false, nil
	} else if err != nil {
		return nil, nil, false, err
	}

	uri := (&url.URL{
		Scheme:   "file",
		Path:     path,
		RawQuery: "mode=ro&_query_only=1",
	}).String()
	db, err := sql.Open("sqlite3", uri)
	if err != nil {
		return nil, nil, false, err
	}
	defer func() { _ = db.Close() }()

	var hasV2 bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_v2')`).Scan(&hasV2); err != nil {
		return nil, nil, false, err
	}
	if !hasV2 {
		return nil, nil, false, nil
	}

	rows, err := db.QueryContext(ctx, `SELECT m.session_id, s.directory, m.time_created, m.type, m.data,
		ROW_NUMBER() OVER (PARTITION BY m.session_id, m.time_created, m.type, m.data)
		FROM session_message m JOIN session_v2 s ON s.id = m.session_id
		WHERE m.type IN ('skill', 'assistant') AND m.time_updated >= ?`, sinceMillis)
	if err != nil {
		return nil, nil, false, err
	}

	var messages []service.OpenCodeMessage
	for rows.Next() {
		var msg service.OpenCodeMessage
		if err := rows.Scan(&msg.SessionID, &msg.Project, &msg.Created, &msg.Kind, &msg.Data, &msg.Occurrence); err != nil {
			_ = rows.Close()
			return nil, nil, false, err
		}
		messages = append(messages, msg)
	}
	if err := rows.Err(); err != nil {
		_ = rows.Close()
		return nil, nil, false, err
	}
	_ = rows.Close()

	var hasParts bool
	if err := db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_part')`).Scan(&hasParts); err != nil {
		return nil, nil, false, err
	}
	if !hasParts {
		return messages, nil, true, nil
	}

	rows, err = db.QueryContext(ctx, `SELECT p.session_id, s.directory, p.time_created, p.data,
		ROW_NUMBER() OVER (PARTITION BY p.session_id, p.time_created, p.data)
		FROM session_part p JOIN session_v2 s ON s.id = p.session_id
		WHERE p.type = 'tool' AND p.time_updated >= ?`, sinceMillis)
	if err != nil {
		return nil, nil, false, err
	}
	defer func() { _ = rows.Close() }()

	var parts []service.OpenCodePart
	for rows.Next() {
		var part service.OpenCodePart
		if err := rows.Scan(&part.SessionID, &part.Project, &part.Created, &part.Data, &part.Occurrence); err != nil {
			return nil, nil, false, err
		}
		parts = append(parts, part)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, false, err
	}

	return messages, parts, true, nil
}
