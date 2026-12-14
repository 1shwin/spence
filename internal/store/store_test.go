package store

import (
	"errors"
	"path/filepath"
	"testing"
	"time"
)

const (
	partyID = "party-0000000000"
	token   = "token"
	anna    = "anna"
)

type clock struct{ time.Time }

func (c *clock) addDays(days int) { c.Time = c.AddDate(0, 0, days) }

// newStore returns a store whose party has a retention of 100 days and one device.
func newStore(t *testing.T) (*Store, *clock, string) {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "test ?#.db"), 90)
	check(t, err, nil)
	t.Cleanup(func() { st.Close() })
	now := &clock{time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)}
	st.now = func() time.Time { return now.Time }
	cookie, err := st.CreateParty(Party{Entry{ID: partyID, Payload: "trip"}, 100, ""}, token, Entry{ID: anna, Payload: "Anna"}, Snapshot{})
	check(t, err, nil)
	return st, now, cookie
}

func check(t *testing.T, got, want error) {
	t.Helper()
	if !errors.Is(got, want) {
		t.Fatalf("got error %v, want %v", got, want)
	}
}

func authenticate(st *Store, cookie string) error {
	_, err := st.Authenticate(partyID, cookie)
	return err
}

func TestDeviceExpiresOnlyWhenInactive(t *testing.T) {
	st, now, cookie := newStore(t)
	for range 3 {
		now.addDays(89)
		check(t, authenticate(st, cookie), nil)
	}
	now.addDays(90)
	// Rejected even before the clean-up runs.
	check(t, authenticate(st, cookie), ErrDenied)
	devices, err := st.Devices(partyID)
	check(t, err, nil)
	if len(devices) != 0 {
		t.Fatalf("expired device is still listed: %v", devices)
	}

	check(t, st.DeleteExpired(), nil)
	cookie, err = st.Join(partyID, token, anna, nil, "", nil)
	check(t, err, nil)
	check(t, authenticate(st, cookie), nil)
}

func TestMemberCanUseManyDevices(t *testing.T) {
	st, _, first := newStore(t)
	for range 10 {
		_, err := st.Join(partyID, token, anna, nil, "", nil)
		check(t, err, nil)
	}
	check(t, authenticate(st, first), nil)
	devices, _ := st.Devices(partyID)
	if len(devices) != 11 {
		t.Fatalf("got %d devices, want 11", len(devices))
	}
}

func TestPartyExpiresWithEverythingInIt(t *testing.T) {
	st, now, cookie := newStore(t)
	_, err := st.SaveRecord(partyID, Record{Entry: Entry{ID: "r", Payload: "lunch"}}, nil)
	check(t, err, nil)
	now.addDays(50)
	check(t, authenticate(st, cookie), nil) // opening the party counts as activity
	now.addDays(99)
	check(t, st.CheckToken(partyID, token), nil)
	now.addDays(1)
	check(t, st.CheckToken(partyID, token), ErrDenied)
	check(t, st.DeleteExpired(), nil)
	for _, table := range []string{"parties", "members", "devices", "records"} {
		var count int
		check(t, st.db.QueryRow("SELECT count(*) FROM "+table).Scan(&count), nil)
		if count != 0 {
			t.Errorf("%d rows left in %s", count, table)
		}
	}
}

func TestDeletionCanBePreventedForAWeek(t *testing.T) {
	st, now, cookie := newStore(t)
	party, err := st.SetDeletion(partyID, true, &Entry{ID: "log", Payload: "planned"})
	check(t, err, nil)
	if party.DeleteOn != "2026-01-08" {
		t.Fatalf("planned for %q", party.DeleteOn)
	}
	// Planning it again does not push the day back, and other changes leave it alone.
	now.addDays(3)
	party, err = st.SetDeletion(partyID, true, nil)
	check(t, err, nil)
	if party, err = st.SaveParty(Party{Entry{ID: partyID, Version: 1, Payload: "trip 2"}, 100, ""}, nil); err != nil || party.DeleteOn != "2026-01-08" {
		t.Fatalf("got %+v, %v", party, err)
	}
	party, err = st.SetDeletion(partyID, false, nil)
	check(t, err, nil)
	now.addDays(10)
	check(t, authenticate(st, cookie), nil)
	if party.DeleteOn != "" {
		t.Fatalf("still planned for %q", party.DeleteOn)
	}

	_, err = st.SetDeletion(partyID, true, nil)
	check(t, err, nil)
	now.addDays(6)
	check(t, authenticate(st, cookie), nil) // using it does not prevent it
	now.addDays(1)
	check(t, authenticate(st, cookie), ErrDenied)
	check(t, st.CheckToken(partyID, token), ErrDenied)
	check(t, st.DeleteExpired(), nil)
	var count int
	check(t, st.db.QueryRow("SELECT count(*) FROM parties").Scan(&count), nil)
	if count != 0 {
		t.Error("the party is still there")
	}
}

func TestRecordVersions(t *testing.T) {
	st, _, _ := newStore(t)
	save := func(version int64, payload string, deleted bool) (Record, error) {
		return st.SaveRecord(partyID, Record{Entry{"r", version, payload}, deleted}, nil)
	}
	_, err := save(3, "lunch", false)
	check(t, err, ErrNotFound)
	for range 2 { // a retry gives the same result
		saved, err := save(0, "lunch", false)
		check(t, err, nil)
		if saved.Version != 1 {
			t.Fatalf("got version %d, want 1", saved.Version)
		}
	}
	_, err = save(1, "dinner", false)
	check(t, err, nil)
	current, err := save(1, "breakfast", false)
	check(t, err, ErrConflict)
	if current.Payload != "dinner" || current.Version != 2 {
		t.Fatalf("conflict returned %+v", current)
	}
	_, err = save(2, "dinner", true)
	check(t, err, nil)
	restored, err := save(3, "dinner", false)
	check(t, err, nil)
	if restored.Deleted || restored.Version != 4 {
		t.Fatalf("restore returned %+v", restored)
	}
}

func TestDeletedRecordsAreErasedLater(t *testing.T) {
	st, now, _ := newStore(t)
	for _, deleted := range []bool{true, false} {
		id := map[bool]string{true: "gone", false: "kept"}[deleted]
		_, err := st.SaveRecord(partyID, Record{Entry{ID: id, Payload: "x"}, deleted}, nil)
		check(t, err, nil)
	}
	count := func() int {
		check(t, st.DeleteExpired(), nil)
		snapshot, err := st.Snapshot(partyID)
		check(t, err, nil)
		return len(snapshot.Records)
	}
	now.addDays(29)
	if got := count(); got != 2 {
		t.Fatalf("got %d records before 30 days, want 2", got)
	}
	now.addDays(1)
	if got := count(); got != 1 {
		t.Fatalf("got %d records after 30 days, want 1", got)
	}
}

func TestJoin(t *testing.T) {
	st, _, cookie := newStore(t)
	_, err := st.Join(partyID, "wrong", anna, nil, cookie, nil)
	check(t, err, ErrDenied)
	_, err = st.Join(partyID, token, "ben", nil, cookie, nil)
	check(t, err, ErrNotFound)
	check(t, authenticate(st, cookie), nil) // failed joins leave the old device alone

	name := "Ben"
	second, err := st.Join(partyID, token, "ben", &name, cookie, nil)
	check(t, err, nil)
	check(t, authenticate(st, cookie), ErrDenied)
	check(t, authenticate(st, second), nil)
}

func TestCreatePartyAgain(t *testing.T) {
	st, _, _ := newStore(t)
	party := Party{Entry{ID: partyID, Payload: "other"}, 100, ""}
	_, err := st.CreateParty(party, token, Entry{ID: anna, Payload: "Anna"}, Snapshot{})
	check(t, err, nil)
	_, err = st.CreateParty(party, "wrong", Entry{ID: anna, Payload: "Anna"}, Snapshot{})
	check(t, err, ErrExists)
	snapshot, _ := st.Snapshot(partyID)
	if snapshot.Party.Payload != "trip" || len(snapshot.Members) != 1 {
		t.Fatalf("retry changed the party: %+v", snapshot)
	}
}

func TestReopenKeepsData(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")
	for i := range 2 {
		st, err := Open(path, 90)
		check(t, err, nil)
		if i == 0 {
			_, err = st.CreateParty(Party{Entry{ID: partyID, Payload: "trip"}, 100, ""}, token, Entry{ID: anna, Payload: "Anna"}, Snapshot{})
		} else {
			err = st.CheckToken(partyID, token)
		}
		check(t, err, nil)
		st.Close()
	}
}

func TestReset(t *testing.T) {
	st, _, cookie := newStore(t)
	ben := "Ben"
	other, err := st.Join(partyID, token, "ben", &ben, "", nil)
	check(t, err, nil)
	_, err = st.SaveRecord(partyID, Record{Entry{"r", 0, "lunch"}, true}, nil)
	check(t, err, nil)
	old, err := st.Snapshot(partyID)
	check(t, err, nil)

	// Anything missing, repeated or out of date must leave the party untouched.
	missing, repeated, stale := old, old, old
	missing.Records = nil
	repeated.Members = []Entry{old.Members[0], old.Members[0]}
	stale.Records = []Record{{Entry{"r", 9, "lunch"}, true}}
	for _, bad := range []Snapshot{missing, repeated, stale} {
		_, err = st.Reset(partyID, anna, "new", bad, nil)
		check(t, err, ErrConflict)
	}
	check(t, st.CheckToken(partyID, token), nil)
	check(t, authenticate(st, other), nil)

	next := old
	next.Party.Payload = "new trip"
	next.Records = []Record{{Entry{"r", 1, "new lunch"}, false}}
	fresh, err := st.Reset(partyID, anna, "new", next, nil)
	check(t, err, nil)
	check(t, st.CheckToken(partyID, token), ErrDenied)
	check(t, st.CheckToken(partyID, "new"), nil)
	check(t, authenticate(st, cookie), ErrDenied)
	check(t, authenticate(st, other), ErrDenied)
	check(t, authenticate(st, fresh), nil)
	got, err := st.Snapshot(partyID)
	check(t, err, nil)
	record := got.Records[0]
	if got.Party.Payload != "new trip" || record.Payload != "new lunch" || record.Version != 2 || !record.Deleted {
		t.Fatalf("unexpected party after a reset: %+v", got)
	}
}

func TestLog(t *testing.T) {
	st, now, _ := newStore(t)
	save := func(version int64, deleted bool, log string) error {
		_, err := st.SaveRecord(partyID, Record{Entry{"r", version, "lunch"}, deleted}, &Entry{ID: log, Payload: log})
		return err
	}
	count := func() int {
		snapshot, err := st.Snapshot(partyID)
		check(t, err, nil)
		return len(snapshot.Records)
	}
	check(t, save(0, false, "log-1"), nil)
	check(t, save(0, false, "log-2"), nil) // a retry is not logged twice
	if got := count(); got != 2 {
		t.Fatalf("got %d records, want the expense and one log entry", got)
	}
	check(t, save(1, true, "log-1"), ErrExists) // neither part is saved
	_, err := st.SaveRecord(partyID, Record{Entry{"log-1", 1, "changed"}, false}, nil)
	check(t, err, ErrExists)
	_, err = st.SaveMember(partyID, Entry{anna, 1, "Annie"}, &Entry{ID: "log-3", Payload: "renamed"})
	check(t, err, nil)
	check(t, save(1, true, "log-4"), nil)

	now.addDays(30)
	check(t, st.DeleteExpired(), nil)
	snapshot, err := st.Snapshot(partyID)
	check(t, err, nil)
	if len(snapshot.Records) != 1 || snapshot.Records[0].ID != "log-3" {
		t.Fatalf("only the entry about a member should be left: %+v", snapshot.Records)
	}
}

func TestImport(t *testing.T) {
	st, _, _ := newStore(t)
	create := func(id string, contents Snapshot) error {
		_, err := st.CreateParty(Party{Entry{ID: id, Payload: "trip"}, 100, ""}, token, Entry{ID: anna, Payload: "Anna"}, contents)
		return err
	}
	ben, lunch := Entry{ID: "ben", Payload: "Ben"}, Record{Entry: Entry{ID: "r", Payload: "lunch"}}
	contents := Snapshot{Members: []Entry{ben}, Records: []Record{lunch}}
	for range 2 { // a retry adds nothing
		check(t, create("imported", contents), nil)
	}
	got, err := st.Snapshot("imported")
	check(t, err, nil)
	if len(got.Members) != 2 || len(got.Records) != 1 || got.Records[0].Version != 1 {
		t.Fatalf("unexpected import: %+v", got)
	}
	check(t, create("repeated", Snapshot{Members: []Entry{ben, ben}}), ErrExists)
	_, err = st.Snapshot("repeated")
	check(t, err, ErrNotFound)
	check(t, create("large", Snapshot{Members: make([]Entry, maxMembers)}), ErrFull)
}
