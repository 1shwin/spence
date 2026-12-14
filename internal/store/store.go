// Package store keeps parties in SQLite. It treats every payload as opaque text,
// because payloads may be encrypted by the client.
package store

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"time"

	_ "modernc.org/sqlite"
)

const (
	DefaultRetentionDays = 90
	restoreDays          = 30
	maxMembers           = 100
	maxRecords           = 10000
)

var (
	// ErrDenied covers unknown parties and wrong credentials alike, so callers
	// cannot find out which parties exist.
	ErrDenied   = errors.New("link or device is not valid for this party")
	ErrNotFound = errors.New("not found")
	ErrConflict = errors.New("changed by someone else")
	ErrExists   = errors.New("already exists")
	ErrFull     = errors.New("party has reached its size limit")
)

// deletionDays is how long everyone has to prevent a party from being deleted.
const deletionDays = 7

// goneOn is the first day on which a party no longer exists, in SQL.
const goneOn = `min(last_active + retention_days, coalesce(delete_on, 1000000))`

// Entry is a versioned payload. New entries have version 1.
type Entry struct {
	ID      string `json:"id"`
	Version int64  `json:"version"`
	Payload string `json:"payload"`
}

type Party struct {
	Entry
	RetentionDays int `json:"retentionDays"`
	// DeleteOn is the day it will be deleted, if someone chose to: YYYY-MM-DD, UTC.
	DeleteOn string `json:"deleteOn,omitempty"`
}

type Record struct {
	Entry
	Deleted bool `json:"deleted"`
}

type Device struct {
	ID       string `json:"id"`
	MemberID string `json:"memberId"`
	LastSeen string `json:"lastSeen"` // YYYY-MM-DD, UTC
}

type Snapshot struct {
	Party   Party    `json:"party"`
	Members []Entry  `json:"members"`
	Records []Record `json:"records"`
}

type Store struct {
	db         *sql.DB
	deviceDays int
	now        func() time.Time
}

// Open opens or creates the database. Devices unused for deviceDays are signed out.
func Open(path string, deviceDays int) (*Store, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	// Create the file first so that only this user can read it.
	file, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	file.Close()

	options := url.Values{"_pragma": {
		"busy_timeout(5000)",
		"foreign_keys(1)",
		"journal_mode(WAL)",
		"secure_delete(1)", // overwrite deleted data instead of leaving it in the file
	}}
	dsn := url.URL{Scheme: "file", Path: path, RawQuery: options.Encode()}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	// One connection makes every transaction run alone, which rules out lost updates.
	db.SetMaxOpenConns(1)
	if err := migrate(db); err != nil {
		db.Close()
		return nil, err
	}
	return &Store{db: db, deviceDays: deviceDays, now: time.Now}, nil
}

func (s *Store) Close() error { return s.db.Close() }

func (s *Store) Ping() error { return s.db.Ping() }

// CreateParty creates a party with its first member and signs in their device.
// contents holds any other members and records, for importing a party.
// Repeating the request with the same token only signs in another device.
func (s *Store) CreateParty(party Party, token string, member Entry, contents Snapshot) (cookie string, err error) {
	err = s.inTx(func(tx *sql.Tx) error {
		hash := hashSecret(token)
		result, err := tx.Exec(
			`INSERT INTO parties (id, token_hash, payload, version, retention_days, last_active)
			VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT DO NOTHING`,
			party.ID, hash, party.Payload, party.RetentionDays, s.today())
		if err != nil {
			return err
		}
		if created, err := changed(result); err != nil {
			return err
		} else if created {
			if err := addContents(tx, party.ID, contents); err != nil {
				return err
			}
		} else {
			if err := s.checkToken(tx, party.ID, token); errors.Is(err, ErrDenied) {
				return ErrExists
			} else if err != nil {
				return err
			}
		}
		cookie, err = s.addDevice(tx, party.ID, member.ID, &member.Payload, nil)
		return err
	})
	return cookie, err
}

func addContents(tx *sql.Tx, partyID string, contents Snapshot) error {
	if len(contents.Members) >= maxMembers || len(contents.Records) > maxRecords {
		return ErrFull
	}
	records := make([]Entry, len(contents.Records))
	for i, record := range contents.Records {
		records[i] = record.Entry
	}
	for table, entries := range map[string][]Entry{"members": contents.Members, "records": records} {
		for _, entry := range entries {
			result, err := tx.Exec(fmt.Sprintf(`INSERT INTO %s (party_id, id, payload, version) VALUES (?, ?, ?, 1)
				ON CONFLICT DO NOTHING`, table), partyID, entry.ID, entry.Payload)
			if err != nil {
				return err
			}
			if added, err := changed(result); err != nil {
				return err
			} else if !added {
				return ErrExists
			}
		}
	}
	return nil
}

// CheckToken reports whether the token from a link opens the party.
func (s *Store) CheckToken(partyID, token string) error {
	return s.inTx(func(tx *sql.Tx) error { return s.checkToken(tx, partyID, token) })
}

// Join signs in a device as a member. If newMember is set and the member does not
// exist yet, it is added along with the log entry. Any device using oldCookie is replaced.
func (s *Store) Join(partyID, token, memberID string, newMember *string, oldCookie string, log *Entry) (cookie string, err error) {
	err = s.inTx(func(tx *sql.Tx) error {
		if err := s.checkToken(tx, partyID, token); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM devices WHERE party_id = ? AND cookie_hash = ?`,
			partyID, hashSecret(oldCookie)); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE parties SET last_active = ? WHERE id = ?`, s.today(), partyID); err != nil {
			return err
		}
		cookie, err = s.addDevice(tx, partyID, memberID, newMember, log)
		return err
	})
	return cookie, err
}

// Authenticate finds the device for a cookie and records that it was active.
func (s *Store) Authenticate(partyID, cookie string) (Device, error) {
	var device Device
	err := s.inTx(func(tx *sql.Tx) error {
		today := s.today()
		var lastSeen int64
		err := tx.QueryRow(
			`SELECT d.id, d.member_id, d.last_seen FROM devices d JOIN parties p ON p.id = d.party_id
			WHERE d.party_id = ? AND d.cookie_hash = ?
			AND d.last_seen + ? > ? AND `+goneOn+` > ?`,
			partyID, hashSecret(cookie), s.deviceDays, today, today,
		).Scan(&device.ID, &device.MemberID, &lastSeen)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrDenied
		}
		if err != nil {
			return err
		}
		device.LastSeen = formatDay(today)
		if lastSeen == today {
			return nil
		}
		if _, err := tx.Exec(`UPDATE devices SET last_seen = ? WHERE party_id = ? AND id = ?`,
			today, partyID, device.ID); err != nil {
			return err
		}
		_, err = tx.Exec(`UPDATE parties SET last_active = ? WHERE id = ?`, today, partyID)
		return err
	})
	return device, err
}

// Snapshot returns everything in a party, including records that can be restored.
func (s *Store) Snapshot(partyID string) (Snapshot, error) {
	snapshot := Snapshot{Members: []Entry{}, Records: []Record{}}
	err := s.inTx(func(tx *sql.Tx) error {
		var err error
		if snapshot.Party, err = getParty(tx, partyID); err != nil {
			return err
		}
		if err := each(tx, func(scan func(...any) error) error {
			var member Entry
			err := scan(&member.ID, &member.Version, &member.Payload)
			snapshot.Members = append(snapshot.Members, member)
			return err
		}, `SELECT id, version, payload FROM members WHERE party_id = ? ORDER BY id`, partyID); err != nil {
			return err
		}
		return each(tx, func(scan func(...any) error) error {
			var record Record
			err := scan(&record.ID, &record.Version, &record.Payload, &record.Deleted)
			snapshot.Records = append(snapshot.Records, record)
			return err
		}, `SELECT id, version, payload, deleted_on IS NOT NULL FROM records WHERE party_id = ? ORDER BY id`, partyID)
	})
	return snapshot, err
}

// The Save methods take the version the change was based on (0 to create) and
// return the stored result. On ErrConflict they return the current state instead.
// Repeating a save that already succeeded is not a conflict.
//
// Each can add a log entry in the same transaction. Log entries are records that
// never change, and are erased along with the record they are about.

func (s *Store) SaveParty(party Party, log *Entry) (Party, error) {
	var saved Party
	err := s.inTx(func(tx *sql.Tx) error {
		current, err := getParty(tx, party.ID)
		if err != nil {
			return err
		}
		same := current.Payload == party.Payload && current.RetentionDays == party.RetentionDays
		saved = current
		if write, err := checkVersion(current.Version, party.Version, same); !write {
			return err
		}
		saved = party
		saved.Version++
		saved.DeleteOn = current.DeleteOn
		_, err = tx.Exec(`UPDATE parties SET payload = ?, version = ?, retention_days = ? WHERE id = ?`,
			saved.Payload, saved.Version, saved.RetentionDays, saved.ID)
		if err != nil {
			return err
		}
		return addLog(tx, party.ID, "", log)
	})
	return saved, err
}

// SetDeletion plans to delete the party for everyone after a few days, so that
// anyone in it can still prevent that, or cancels the plan.
func (s *Store) SetDeletion(partyID string, deleting bool, log *Entry) (Party, error) {
	var party Party
	err := s.inTx(func(tx *sql.Tx) error {
		var err error
		if party, err = getParty(tx, partyID); err != nil || deleting == (party.DeleteOn != "") {
			return err
		}
		var day any
		party.DeleteOn = ""
		if deleting {
			day = s.today() + deletionDays
			party.DeleteOn = formatDay(s.today() + deletionDays)
		}
		if _, err := tx.Exec(`UPDATE parties SET delete_on = ? WHERE id = ?`, day, partyID); err != nil {
			return err
		}
		return addLog(tx, partyID, "", log)
	})
	return party, err
}

func (s *Store) SaveMember(partyID string, member Entry, log *Entry) (Entry, error) {
	var saved Entry
	err := s.inTx(func(tx *sql.Tx) error {
		current := Entry{ID: member.ID}
		err := tx.QueryRow(`SELECT version, payload FROM members WHERE party_id = ? AND id = ?`,
			partyID, member.ID).Scan(&current.Version, &current.Payload)
		if errors.Is(err, sql.ErrNoRows) {
			err = checkNew(tx, "members", partyID, member.Version, maxMembers)
		}
		if err != nil {
			return err
		}
		saved = current
		if write, err := checkVersion(current.Version, member.Version, current.Payload == member.Payload); !write {
			return err
		}
		saved = member
		saved.Version++
		_, err = tx.Exec(
			`INSERT INTO members (party_id, id, payload, version) VALUES (?, ?, ?, ?)
			ON CONFLICT DO UPDATE SET payload = excluded.payload, version = excluded.version`,
			partyID, saved.ID, saved.Payload, saved.Version)
		if err != nil {
			return err
		}
		return addLog(tx, partyID, "", log)
	})
	return saved, err
}

func (s *Store) SaveRecord(partyID string, record Record, log *Entry) (Record, error) {
	var saved Record
	err := s.inTx(func(tx *sql.Tx) error {
		current := Record{Entry: Entry{ID: record.ID}}
		var isLog bool
		err := tx.QueryRow(
			`SELECT version, payload, deleted_on IS NOT NULL, about IS NOT NULL FROM records WHERE party_id = ? AND id = ?`,
			partyID, record.ID).Scan(&current.Version, &current.Payload, &current.Deleted, &isLog)
		if errors.Is(err, sql.ErrNoRows) {
			err = checkNew(tx, "records", partyID, record.Version, maxRecords)
		}
		if err != nil {
			return err
		}
		if isLog {
			return ErrExists
		}
		same := current.Payload == record.Payload && current.Deleted == record.Deleted
		saved = current
		if write, err := checkVersion(current.Version, record.Version, same); !write {
			return err
		}
		saved = record
		saved.Version++
		var deletedOn *int64
		if record.Deleted {
			today := s.today()
			deletedOn = &today
		}
		_, err = tx.Exec(
			`INSERT INTO records (party_id, id, payload, version, deleted_on) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT DO UPDATE SET payload = excluded.payload, version = excluded.version,
			deleted_on = excluded.deleted_on`,
			partyID, saved.ID, saved.Payload, saved.Version, deletedOn)
		if err != nil {
			return err
		}
		return addLog(tx, partyID, record.ID, log)
	})
	return saved, err
}

// Reset replaces a party's token and every payload, and signs out all devices
// before signing in a new one for memberID. The snapshot must hold everything in
// the party at its current version, or nothing changes and it returns ErrConflict.
func (s *Store) Reset(partyID, memberID, token string, snapshot Snapshot, log *Entry) (cookie string, err error) {
	err = s.inTx(func(tx *sql.Tx) error {
		result, err := tx.Exec(
			`UPDATE parties SET token_hash = ?, payload = ?, version = version + 1 WHERE id = ? AND version = ?`,
			hashSecret(token), snapshot.Party.Payload, partyID, snapshot.Party.Version)
		if err != nil {
			return err
		}
		if found, err := changed(result); err != nil {
			return err
		} else if !found {
			return ErrConflict
		}
		records := make([]Entry, len(snapshot.Records))
		for i, record := range snapshot.Records {
			records[i] = record.Entry
		}
		if err := replaceAll(tx, "members", partyID, snapshot.Members); err != nil {
			return err
		}
		if err := replaceAll(tx, "records", partyID, records); err != nil {
			return err
		}
		if err := addLog(tx, partyID, "", log); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM devices WHERE party_id = ?`, partyID); err != nil {
			return err
		}
		cookie, err = s.addDevice(tx, partyID, memberID, nil, nil)
		return err
	})
	return cookie, err
}

// replaceAll replaces every payload in a table. table is never user input.
func replaceAll(tx *sql.Tx, table, partyID string, entries []Entry) error {
	var count int
	if err := tx.QueryRow(fmt.Sprintf(`SELECT count(*) FROM %s WHERE party_id = ?`, table), partyID).
		Scan(&count); err != nil {
		return err
	}
	if count != len(entries) {
		return ErrConflict
	}
	update, err := tx.Prepare(fmt.Sprintf(
		`UPDATE %s SET payload = ?, version = version + 1 WHERE party_id = ? AND id = ? AND version = ?`, table))
	if err != nil {
		return err
	}
	defer update.Close()
	for _, entry := range entries {
		// An entry listed twice fails too, as its version has already gone up.
		result, err := update.Exec(entry.Payload, partyID, entry.ID, entry.Version)
		if err != nil {
			return err
		}
		if found, err := changed(result); err != nil {
			return err
		} else if !found {
			return ErrConflict
		}
	}
	return nil
}

func addLog(tx *sql.Tx, partyID, about string, log *Entry) error {
	if log == nil {
		return nil
	}
	if err := checkNew(tx, "records", partyID, 0, maxRecords); err != nil {
		return err
	}
	result, err := tx.Exec(`INSERT INTO records (party_id, id, payload, version, about) VALUES (?, ?, ?, 1, ?)
		ON CONFLICT DO NOTHING`, partyID, log.ID, log.Payload, about)
	if err != nil {
		return err
	}
	if added, err := changed(result); err != nil {
		return err
	} else if !added {
		return ErrExists
	}
	return nil
}

// Devices lists the devices that are still signed in.
func (s *Store) Devices(partyID string) ([]Device, error) {
	devices := []Device{}
	err := s.inTx(func(tx *sql.Tx) error {
		return each(tx, func(scan func(...any) error) error {
			var device Device
			var lastSeen int64
			err := scan(&device.ID, &device.MemberID, &lastSeen)
			device.LastSeen = formatDay(lastSeen)
			devices = append(devices, device)
			return err
		}, `SELECT id, member_id, last_seen FROM devices
			WHERE party_id = ? AND last_seen + ? > ? ORDER BY last_seen DESC, id`,
			partyID, s.deviceDays, s.today())
	})
	return devices, err
}

func (s *Store) RemoveDevice(partyID, deviceID string) error {
	result, err := s.db.Exec(`DELETE FROM devices WHERE party_id = ? AND id = ?`, partyID, deviceID)
	if err != nil {
		return err
	}
	if found, err := changed(result); err != nil {
		return err
	} else if !found {
		return ErrNotFound
	}
	return nil
}

// DeleteExpired erases inactive parties and devices, and records deleted long ago.
func (s *Store) DeleteExpired() error {
	return s.inTx(func(tx *sql.Tx) error {
		today := s.today()
		if _, err := tx.Exec(`DELETE FROM parties WHERE `+goneOn+` <= ?`, today); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM devices WHERE last_seen + ? <= ?`, s.deviceDays, today); err != nil {
			return err
		}
		if _, err := tx.Exec(`DELETE FROM records WHERE deleted_on + ? <= ?`, restoreDays, today); err != nil {
			return err
		}
		_, err := tx.Exec(`DELETE FROM records WHERE about <> '' AND NOT EXISTS
			(SELECT 1 FROM records r WHERE r.party_id = records.party_id AND r.id = records.about)`)
		return err
	})
}

func (s *Store) checkToken(tx *sql.Tx, partyID, token string) error {
	var hash []byte
	err := tx.QueryRow(`SELECT token_hash FROM parties WHERE id = ? AND `+goneOn+` > ?`,
		partyID, s.today()).Scan(&hash)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrDenied
	}
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(hash, hashSecret(token)) != 1 {
		return ErrDenied
	}
	return nil
}

func (s *Store) addDevice(tx *sql.Tx, partyID, memberID string, newMember *string, log *Entry) (string, error) {
	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM members WHERE party_id = ? AND id = ?)`,
		partyID, memberID).Scan(&exists); err != nil {
		return "", err
	}
	if !exists {
		if newMember == nil {
			return "", ErrNotFound
		}
		if err := checkNew(tx, "members", partyID, 0, maxMembers); err != nil {
			return "", err
		}
		if _, err := tx.Exec(`INSERT INTO members (party_id, id, payload, version) VALUES (?, ?, ?, 1)`,
			partyID, memberID, *newMember); err != nil {
			return "", err
		}
		if err := addLog(tx, partyID, "", log); err != nil {
			return "", err
		}
	}
	cookie := rand.Text()
	_, err := tx.Exec(
		`INSERT INTO devices (party_id, id, member_id, cookie_hash, last_seen) VALUES (?, ?, ?, ?, ?)`,
		partyID, rand.Text(), memberID, hashSecret(cookie), s.today())
	return cookie, err
}

func (s *Store) today() int64 { return s.now().Unix() / (24 * 60 * 60) }

func (s *Store) inTx(fn func(*sql.Tx) error) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

func getParty(tx *sql.Tx, id string) (Party, error) {
	party := Party{Entry: Entry{ID: id}}
	var deleteOn sql.NullInt64
	err := tx.QueryRow(`SELECT version, payload, retention_days, delete_on FROM parties WHERE id = ?`, id).
		Scan(&party.Version, &party.Payload, &party.RetentionDays, &deleteOn)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	if deleteOn.Valid {
		party.DeleteOn = formatDay(deleteOn.Int64)
	}
	return party, err
}

// checkVersion decides whether a save should be written. A save that is already
// stored needs no write and is not an error.
func checkVersion(current, base int64, same bool) (write bool, err error) {
	switch {
	case current == base:
		return true, nil
	case current == base+1 && same:
		return false, nil
	default:
		return false, ErrConflict
	}
}

// checkNew checks that a missing row may be created. table is never user input.
func checkNew(tx *sql.Tx, table, partyID string, base int64, limit int) error {
	if base != 0 {
		return ErrNotFound
	}
	var count int
	if err := tx.QueryRow(fmt.Sprintf(`SELECT count(*) FROM %s WHERE party_id = ?`, table), partyID).
		Scan(&count); err != nil {
		return err
	}
	if count >= limit {
		return ErrFull
	}
	return nil
}

func each(tx *sql.Tx, fn func(scan func(...any) error) error, query string, args ...any) error {
	rows, err := tx.Query(query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := fn(rows.Scan); err != nil {
			return err
		}
	}
	return rows.Err()
}

func changed(result sql.Result) (bool, error) {
	count, err := result.RowsAffected()
	return count > 0, err
}

// hashSecret uses a fast hash, which is safe only because secrets are long and random.
func hashSecret(secret string) []byte {
	hash := sha256.Sum256([]byte(secret))
	return hash[:]
}

func formatDay(day int64) string {
	return time.Unix(day*24*60*60, 0).UTC().Format(time.DateOnly)
}
