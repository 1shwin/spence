package store

import (
	"database/sql"
	"fmt"
)

// migrations run in order. Never edit one that has been released; add another.
var migrations = []string{
	`CREATE TABLE parties (
		id             TEXT PRIMARY KEY,
		token_hash     BLOB NOT NULL,
		payload        TEXT NOT NULL,
		version        INTEGER NOT NULL,
		retention_days INTEGER NOT NULL,
		last_active    INTEGER NOT NULL -- days since 1970
	) STRICT, WITHOUT ROWID;

	CREATE TABLE members (
		party_id TEXT NOT NULL REFERENCES parties (id) ON DELETE CASCADE,
		id       TEXT NOT NULL,
		payload  TEXT NOT NULL,
		version  INTEGER NOT NULL,
		PRIMARY KEY (party_id, id)
	) STRICT, WITHOUT ROWID;

	CREATE TABLE devices (
		party_id    TEXT NOT NULL,
		id          TEXT NOT NULL,
		member_id   TEXT NOT NULL,
		cookie_hash BLOB NOT NULL UNIQUE,
		last_seen   INTEGER NOT NULL, -- days since 1970
		PRIMARY KEY (party_id, id),
		FOREIGN KEY (party_id, member_id) REFERENCES members (party_id, id) ON DELETE CASCADE
	) STRICT, WITHOUT ROWID;

	CREATE TABLE records (
		party_id   TEXT NOT NULL REFERENCES parties (id) ON DELETE CASCADE,
		id         TEXT NOT NULL,
		payload    TEXT NOT NULL,
		version    INTEGER NOT NULL,
		deleted_on INTEGER, -- days since 1970
		PRIMARY KEY (party_id, id)
	) STRICT, WITHOUT ROWID;`,

	// Set only on log entries: the ID of the record the entry is about, or empty.
	`ALTER TABLE records ADD COLUMN about TEXT;`,

	// The day someone chose to have the party deleted, in days since 1970.
	`ALTER TABLE parties ADD COLUMN delete_on INTEGER;`,
}

func migrate(db *sql.DB) error {
	var version int
	if err := db.QueryRow("PRAGMA user_version").Scan(&version); err != nil {
		return err
	}
	if version > len(migrations) {
		return fmt.Errorf("database version %d is newer than this server supports", version)
	}
	for i := version; i < len(migrations); i++ {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if _, err := tx.Exec(migrations[i]); err != nil {
			return fmt.Errorf("migration %d: %w", i+1, err)
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", i+1)); err != nil {
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}
