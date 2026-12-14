// Package api serves the JSON API.
package api

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/1shwin/spence/internal/store"
)

const (
	cookieName       = "spence_device"
	maxPayload       = 64 << 10
	maxBody          = 512 << 10 // leaves room for JSON escaping
	maxPartyBody     = 32 << 20  // a whole party, to reset or import
	minRetentionDays = 7
	maxRetentionDays = 730
)

var (
	idPattern    = regexp.MustCompile(`^[A-Za-z0-9_-]{16,64}$`)
	tokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`)
)

type Config struct {
	DeviceDays      int
	TrustProxy      bool
	InsecureCookies bool
	PartiesPerHour  int // per IP
	JoinsPerHour    int // per IP
	FailuresPerHour int // per IP
	WritesPerMinute int // per device
}

type server struct {
	store    *store.Store
	config   Config
	log      *slog.Logger
	parties  *limiter
	joins    *limiter
	failures *limiter
	writes   *limiter
}

// New returns the HTTP handler for the whole server. web holds the built client.
func New(st *store.Store, web fs.FS, config Config, log *slog.Logger) http.Handler {
	s := &server{
		store:    st,
		config:   config,
		log:      log,
		parties:  newLimiter(config.PartiesPerHour, time.Hour),
		joins:    newLimiter(config.JoinsPerHour, time.Hour),
		failures: newLimiter(config.FailuresPerHour, time.Hour),
		writes:   newLimiter(config.WritesPerMinute, time.Minute),
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("POST /api/parties", s.createParty)
	mux.HandleFunc("GET /api/parties/{party}", s.getParty)
	mux.HandleFunc("POST /api/parties/{party}/devices", s.join)
	mux.HandleFunc("PUT /api/parties/{party}", s.write(s.saveParty))
	mux.HandleFunc("PUT /api/parties/{party}/members/{id}", s.write(s.saveMember))
	mux.HandleFunc("PUT /api/parties/{party}/records/{id}", s.write(s.saveRecord))
	mux.HandleFunc("PUT /api/parties/{party}/deletion", s.write(s.setDeletion))
	mux.HandleFunc("POST /api/parties/{party}/reset", s.write(s.reset))
	mux.HandleFunc("GET /api/parties/{party}/devices", s.device(s.listDevices))
	mux.HandleFunc("DELETE /api/parties/{party}/devices/{id}", s.write(s.removeDevice))

	mux.HandleFunc("GET /{$}", servePage(web))
	mux.HandleFunc("GET /p/{party}", servePage(web))
	mux.HandleFunc("GET /{file...}", serveFile(web))

	return s.logged(secured(http.NewCrossOriginProtection().Handler(mux)))
}

func (s *server) health(w http.ResponseWriter, r *http.Request) {
	if err := s.store.Ping(); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type newMember struct {
	ID      string  `json:"id"`
	Payload *string `json:"payload"`
}

func (s *server) createParty(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID            string    `json:"id"`
		Token         string    `json:"token"`
		Payload       string    `json:"payload"`
		RetentionDays int       `json:"retentionDays"`
		Member        newMember `json:"member"`
		// Only when importing: everyone else, and all records.
		Members []store.Entry  `json:"members"`
		Records []store.Record `json:"records"`
	}
	ip := clientIP(r, s.config.TrustProxy)
	if s.parties.blocked(ip) { // before reading what may be a large body
		tooMany(w)
		return
	}
	allowTime(w)
	if !decodeUpTo(w, r, &body, maxPartyBody) {
		return
	}
	if body.RetentionDays == 0 {
		body.RetentionDays = store.DefaultRetentionDays
	}
	if !idPattern.MatchString(body.ID) || !idPattern.MatchString(body.Member.ID) ||
		!tokenPattern.MatchString(body.Token) || body.Member.Payload == nil ||
		!validPayload(body.Payload) || !validPayload(*body.Member.Payload) ||
		!validRetention(body.RetentionDays) || !validContents(body.Members, body.Records) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	if !s.parties.allow(ip) {
		tooMany(w)
		return
	}
	party := store.Party{
		Entry:         store.Entry{ID: body.ID, Payload: body.Payload},
		RetentionDays: body.RetentionDays,
	}
	cookie, err := s.store.CreateParty(party, body.Token,
		store.Entry{ID: body.Member.ID, Payload: *body.Member.Payload},
		store.Snapshot{Members: body.Members, Records: body.Records})
	if err != nil {
		s.fail(w, err)
		return
	}
	s.setCookie(w, body.ID, cookie)
	s.sendSignedIn(w, http.StatusCreated, body.ID, cookie)
}

// getParty accepts a device cookie, or a link's token so that someone can choose
// their name before joining.
func (s *server) getParty(w http.ResponseWriter, r *http.Request) {
	partyID := r.PathValue("party")
	if cookie, err := r.Cookie(cookieName); err == nil {
		device, err := s.store.Authenticate(partyID, cookie.Value)
		if err == nil {
			s.setCookie(w, partyID, cookie.Value) // extend it
			s.sendSnapshot(w, http.StatusOK, partyID, &device)
			return
		}
		if !errors.Is(err, store.ErrDenied) {
			s.fail(w, err)
			return
		}
	}
	token := bearer(r)
	if token == "" {
		s.fail(w, store.ErrDenied)
		return
	}
	if s.tryToken(w, r, func() error { return s.store.CheckToken(partyID, token) }) {
		s.sendSnapshot(w, http.StatusOK, partyID, nil)
	}
}

func (s *server) join(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Member newMember    `json:"member"`
		Log    *store.Entry `json:"log"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !idPattern.MatchString(body.Member.ID) || !validLog(body.Log) ||
		(body.Member.Payload != nil && !validPayload(*body.Member.Payload)) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	if !s.joins.allow(clientIP(r, s.config.TrustProxy)) {
		tooMany(w)
		return
	}
	partyID := r.PathValue("party")
	var oldCookie, cookie string
	if old, err := r.Cookie(cookieName); err == nil {
		oldCookie = old.Value
	}
	if s.tryToken(w, r, func() (err error) {
		cookie, err = s.store.Join(partyID, bearer(r), body.Member.ID, body.Member.Payload, oldCookie, body.Log)
		return err
	}) {
		s.setCookie(w, partyID, cookie)
		s.sendSignedIn(w, http.StatusCreated, partyID, cookie)
	}
}

// saveBody is what every save sends. Version is the one the change was based on.
type saveBody struct {
	Version       int64        `json:"version"`
	Payload       string       `json:"payload"`
	Deleted       bool         `json:"deleted"`       // records only
	RetentionDays int          `json:"retentionDays"` // parties only
	Log           *store.Entry `json:"log"`           // what to add to the activity log
}

func decodeSave(w http.ResponseWriter, r *http.Request) (body saveBody, ok bool) {
	if !decode(w, r, &body) {
		return body, false
	}
	if body.Version < 0 || !validPayload(body.Payload) || !validLog(body.Log) {
		writeError(w, http.StatusBadRequest, "invalid")
		return body, false
	}
	return body, true
}

func (s *server) saveParty(w http.ResponseWriter, r *http.Request, _ store.Device) {
	body, ok := decodeSave(w, r)
	if !ok {
		return
	}
	if !validRetention(body.RetentionDays) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	saved, err := s.store.SaveParty(store.Party{
		Entry:         store.Entry{ID: r.PathValue("party"), Version: body.Version, Payload: body.Payload},
		RetentionDays: body.RetentionDays,
	}, body.Log)
	s.sendSaved(w, saved, err)
}

// setDeletion plans or cancels deleting the party for everyone.
func (s *server) setDeletion(w http.ResponseWriter, r *http.Request, _ store.Device) {
	var body struct {
		Deleting bool         `json:"deleting"`
		Log      *store.Entry `json:"log"`
	}
	if !decode(w, r, &body) {
		return
	}
	if !validLog(body.Log) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	party, err := s.store.SetDeletion(r.PathValue("party"), body.Deleting, body.Log)
	s.sendSaved(w, party, err)
}

func (s *server) saveMember(w http.ResponseWriter, r *http.Request, _ store.Device) {
	body, ok := decodeSave(w, r)
	if !ok {
		return
	}
	saved, err := s.store.SaveMember(r.PathValue("party"),
		store.Entry{ID: r.PathValue("id"), Version: body.Version, Payload: body.Payload}, body.Log)
	s.sendSaved(w, saved, err)
}

func (s *server) saveRecord(w http.ResponseWriter, r *http.Request, _ store.Device) {
	body, ok := decodeSave(w, r)
	if !ok {
		return
	}
	saved, err := s.store.SaveRecord(r.PathValue("party"), store.Record{
		Entry:   store.Entry{ID: r.PathValue("id"), Version: body.Version, Payload: body.Payload},
		Deleted: body.Deleted,
	}, body.Log)
	s.sendSaved(w, saved, err)
}

// allowTime makes room for a large party on a slow connection.
func allowTime(w http.ResponseWriter) {
	http.NewResponseController(w).SetReadDeadline(time.Now().Add(2 * time.Minute))
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(3 * time.Minute))
}

// reset gives the party a new link. The client sends everything again, because
// only it can encrypt the party with the new key.
func (s *server) reset(w http.ResponseWriter, r *http.Request, device store.Device) {
	var body struct {
		Token string       `json:"token"`
		Log   *store.Entry `json:"log"`
		store.Snapshot
	}
	allowTime(w)
	if !decodeUpTo(w, r, &body, maxPartyBody) {
		return
	}
	if !tokenPattern.MatchString(body.Token) || !validPayload(body.Party.Payload) || !validLog(body.Log) ||
		!validContents(body.Members, body.Records) {
		writeError(w, http.StatusBadRequest, "invalid")
		return
	}
	partyID := r.PathValue("party")
	cookie, err := s.store.Reset(partyID, device.MemberID, body.Token, body.Snapshot, body.Log)
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "conflict")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	s.setCookie(w, partyID, cookie)
	s.sendSignedIn(w, http.StatusOK, partyID, cookie)
}

func (s *server) listDevices(w http.ResponseWriter, r *http.Request, device store.Device) {
	devices, err := s.store.Devices(r.PathValue("party"))
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"current": device.ID, "devices": devices})
}

func (s *server) removeDevice(w http.ResponseWriter, r *http.Request, device store.Device) {
	id := r.PathValue("id")
	if err := s.store.RemoveDevice(r.PathValue("party"), id); err != nil {
		s.fail(w, err)
		return
	}
	if id == device.ID {
		s.setCookie(w, r.PathValue("party"), "")
	}
	w.WriteHeader(http.StatusNoContent)
}

type deviceHandler func(http.ResponseWriter, *http.Request, store.Device)

// device requires a signed-in device.
func (s *server) device(next deviceHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(cookieName)
		if err != nil {
			s.fail(w, store.ErrDenied)
			return
		}
		device, err := s.store.Authenticate(r.PathValue("party"), cookie.Value)
		if err != nil {
			s.fail(w, err)
			return
		}
		next(w, r, device)
	}
}

// write requires a signed-in device within its write limit, and a valid {id} if
// the route has one.
func (s *server) write(next deviceHandler) http.HandlerFunc {
	return s.device(func(w http.ResponseWriter, r *http.Request, device store.Device) {
		if !s.writes.allow(device.ID) {
			tooMany(w)
			return
		}
		if strings.Contains(r.Pattern, "{id}") && !idPattern.MatchString(r.PathValue("id")) {
			writeError(w, http.StatusBadRequest, "invalid")
			return
		}
		next(w, r, device)
	})
}

// tryToken runs an attempt that checks a link's token, limiting wrong guesses.
func (s *server) tryToken(w http.ResponseWriter, r *http.Request, attempt func() error) bool {
	ip := clientIP(r, s.config.TrustProxy)
	if s.failures.blocked(ip) {
		tooMany(w)
		return false
	}
	err := attempt()
	if errors.Is(err, store.ErrDenied) {
		s.failures.allow(ip)
	}
	if err != nil {
		s.fail(w, err)
		return false
	}
	return true
}

// setCookie limits the cookie to one party's path. An empty value removes it.
func (s *server) setCookie(w http.ResponseWriter, partyID, value string) {
	maxAge := s.config.DeviceDays * 24 * 60 * 60
	if value == "" {
		maxAge = -1
	}
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    value,
		Path:     "/api/parties/" + partyID,
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   !s.config.InsecureCookies,
		SameSite: http.SameSiteStrictMode,
	})
}

func (s *server) sendSignedIn(w http.ResponseWriter, status int, partyID, cookie string) {
	device, err := s.store.Authenticate(partyID, cookie)
	if err != nil {
		s.fail(w, err)
		return
	}
	s.sendSnapshot(w, status, partyID, &device)
}

// sendSnapshot sends the party and, if signed in, which device is asking.
func (s *server) sendSnapshot(w http.ResponseWriter, status int, partyID string, device *store.Device) {
	snapshot, err := s.store.Snapshot(partyID)
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, status, struct {
		store.Snapshot
		Device *store.Device `json:"device"`
	}{snapshot, device})
}

func (s *server) sendSaved(w http.ResponseWriter, saved any, err error) {
	if errors.Is(err, store.ErrConflict) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "conflict", "current": saved})
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

func (s *server) fail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrDenied):
		writeError(w, http.StatusUnauthorized, "denied")
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found")
	case errors.Is(err, store.ErrExists):
		writeError(w, http.StatusConflict, "exists")
	case errors.Is(err, store.ErrFull):
		writeError(w, http.StatusUnprocessableEntity, "full")
	default:
		s.log.Error("request failed", "error", err)
		writeError(w, http.StatusInternalServerError, "internal")
	}
}

// logged records the route pattern rather than the path, which contains party IDs,
// and leaves out the client's address.
func (s *server) logged(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		recorder := &statusRecorder{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(recorder, r)
		s.log.Info("request", "route", r.Pattern, "status", recorder.status,
			"ms", time.Since(start).Milliseconds())
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	r.status = status
	r.ResponseWriter.WriteHeader(status)
}

func (r *statusRecorder) Unwrap() http.ResponseWriter { return r.ResponseWriter }

func secured(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		header := w.Header()
		header.Set("Content-Security-Policy",
			"default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
		header.Set("Referrer-Policy", "no-referrer")
		header.Set("X-Content-Type-Options", "nosniff")
		header.Set("X-Robots-Tag", "noindex, nofollow")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			header.Set("Cache-Control", "no-store")
		}
		next.ServeHTTP(w, r)
	})
}

func decode(w http.ResponseWriter, r *http.Request, into any) bool {
	return decodeUpTo(w, r, into, maxBody)
}

func decodeUpTo(w http.ResponseWriter, r *http.Request, into any, limit int64) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(into)
	if err == nil {
		// There must be nothing after the JSON value.
		if _, err = decoder.Token(); err == io.EOF {
			return true
		}
	}
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "too_large")
	} else {
		writeError(w, http.StatusBadRequest, "invalid")
	}
	return false
}

func bearer(r *http.Request) string {
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return ""
	}
	return token
}

func validPayload(payload string) bool { return payload != "" && len(payload) <= maxPayload }

func validLog(log *store.Entry) bool {
	return log == nil || validEntry(*log)
}

func validEntry(entry store.Entry) bool {
	return idPattern.MatchString(entry.ID) && validPayload(entry.Payload)
}

func validContents(members []store.Entry, records []store.Record) bool {
	return !slices.ContainsFunc(members, func(member store.Entry) bool { return !validEntry(member) }) &&
		!slices.ContainsFunc(records, func(record store.Record) bool { return !validEntry(record.Entry) })
}

func validRetention(days int) bool { return days >= minRetentionDays && days <= maxRetentionDays }

func tooMany(w http.ResponseWriter) { writeError(w, http.StatusTooManyRequests, "rate_limited") }

func writeError(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(value) // fails only if the client has gone
}
