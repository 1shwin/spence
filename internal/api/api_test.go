package api

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/1shwin/spence/internal/store"
)

const (
	partyID  = "party-0000000000"
	memberID = "member-000000000"
	recordID = "record-000000000"
	base     = "/api/parties/" + partyID
)

var web = fstest.MapFS{
	"index.html":    {Data: []byte("<p>Spence</p>")},
	"assets/app.js": {Data: []byte("1")},
}

var token = strings.Repeat("t", 43)

type harness struct {
	t       *testing.T
	handler http.Handler
	logs    *bytes.Buffer
}

func newHarness(t *testing.T, change func(*Config)) *harness {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"), 90)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	config := Config{DeviceDays: 90, PartiesPerHour: 100, JoinsPerHour: 100, FailuresPerHour: 100, WritesPerMinute: 100}
	if change != nil {
		change(&config)
	}
	logs := &bytes.Buffer{}
	return &harness{t, New(st, web, config, slog.New(slog.NewTextHandler(logs, nil))), logs}
}

// send makes a request and checks its status. Headers are "Name: value".
func (h *harness) send(want int, method, path, body string, headers ...string) *httptest.ResponseRecorder {
	h.t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	for _, header := range headers {
		name, value, _ := strings.Cut(header, ": ")
		r.Header.Add(name, value)
	}
	w := httptest.NewRecorder()
	h.handler.ServeHTTP(w, r)
	if w.Code != want {
		h.t.Fatalf("%s %s: got %d %s, want %d", method, path, w.Code, w.Body, want)
	}
	return w
}

// create makes the party and returns the header that signs in its first device.
func (h *harness) create() string {
	h.t.Helper()
	return cookieHeader(h.send(201, "POST", "/api/parties", `{"id":"`+partyID+`","token":"`+token+
		`","payload":"trip","member":{"id":"`+memberID+`","payload":"Anna"}}`))
}

func cookieHeader(w *httptest.ResponseRecorder) string {
	cookie := w.Result().Cookies()[0]
	return "Cookie: " + cookie.Name + "=" + cookie.Value
}

func TestPartyFlow(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	auth := "Authorization: Bearer " + token

	h.send(401, "GET", base, "")
	h.send(200, "GET", base, "", auth)
	ben := cookieHeader(h.send(201, "POST", base+"/devices", `{"member":{"id":"member-ben-00000","payload":"Ben"}}`, auth))

	record := base + "/records/" + recordID
	h.send(401, "PUT", record, `{"version":0,"payload":"lunch"}`, auth) // the link alone cannot write
	h.send(200, "PUT", record, `{"version":0,"payload":"lunch"}`, ben)
	h.send(200, "PUT", record, `{"version":1,"payload":"dinner"}`, cookie)
	conflict := h.send(409, "PUT", record, `{"version":1,"payload":"brunch"}`, ben)
	if !strings.Contains(conflict.Body.String(), `"dinner"`) {
		t.Errorf("conflict does not include the current record: %s", conflict.Body)
	}

	h.send(200, "PUT", base, `{"version":1,"payload":"new name","retentionDays":365}`, cookie)
	h.send(400, "PUT", base, `{"version":2,"payload":"new name","retentionDays":1}`, cookie)
	h.send(200, "PUT", base+"/members/"+memberID, `{"version":1,"payload":"Annie"}`, cookie)

	var snapshot store.Snapshot
	if err := json.Unmarshal(h.send(200, "GET", base, "", ben).Body.Bytes(), &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.Party.Payload != "new name" || snapshot.Party.RetentionDays != 365 ||
		len(snapshot.Members) != 2 || len(snapshot.Records) != 1 {
		t.Errorf("unexpected snapshot: %+v", snapshot)
	}
}

func TestDeletion(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	h.send(401, "PUT", base+"/deletion", `{"deleting":true}`, "Authorization: Bearer "+token)
	h.send(400, "PUT", base+"/deletion", `{"deleting":true,"log":{"id":"x","payload":""}}`, cookie)
	if body := h.send(200, "PUT", base+"/deletion", `{"deleting":true}`, cookie).Body.String(); !strings.Contains(body, `"deleteOn":"20`) {
		t.Errorf("no day given: %s", body)
	}
	h.send(200, "PUT", base+"/deletion", `{"deleting":false}`, cookie)
	if body := h.send(200, "GET", base, "", cookie).Body.String(); strings.Contains(body, "deleteOn") {
		t.Errorf("still planned: %s", body)
	}
}

func TestSnapshotSaysWhoIsAsking(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	if body := h.send(200, "GET", base, "", cookie).Body.String(); !strings.Contains(body, `"memberId":"`+memberID) {
		t.Errorf("device is missing: %s", body)
	}
	if body := h.send(200, "GET", base, "", "Authorization: Bearer "+token).Body.String(); !strings.Contains(body, `"device":null`) {
		t.Errorf("link alone should have no device: %s", body)
	}
}

func TestClientFiles(t *testing.T) {
	h := newHarness(t, nil)
	for _, path := range []string{"/", "/p/" + partyID} {
		if body := h.send(200, "GET", path, "").Body.String(); !strings.Contains(body, "Spence") {
			t.Errorf("%s: got %s", path, body)
		}
	}
	if got := h.send(200, "GET", "/assets/app.js", "").Header().Get("Cache-Control"); !strings.Contains(got, "immutable") {
		t.Errorf("assets are not cached: %q", got)
	}
	h.send(404, "GET", "/missing.js", "")
	h.send(404, "GET", "/assets/", "")
	h.send(404, "GET", "/api/missing", "")
	if strings.Contains(h.logs.String(), partyID) {
		t.Error("logs contain the party ID")
	}
}

func TestDevices(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	var list struct {
		Current string
		Devices []store.Device
	}
	json.Unmarshal(h.send(200, "GET", base+"/devices", "", cookie).Body.Bytes(), &list)
	if len(list.Devices) != 1 || list.Devices[0].ID != list.Current {
		t.Fatalf("unexpected devices: %+v", list)
	}
	w := h.send(204, "DELETE", base+"/devices/"+list.Current, "", cookie)
	if w.Result().Cookies()[0].MaxAge >= 0 {
		t.Error("cookie was not removed")
	}
	h.send(401, "GET", base, "", cookie)
}

func TestCookieIsScopedAndProtected(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	c := h.send(200, "GET", base, "", cookie).Result().Cookies()[0]
	if c.Path != base || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteStrictMode || c.MaxAge != 90*24*60*60 {
		t.Errorf("unexpected cookie: %+v", c)
	}
	h.send(401, "GET", "/api/parties/party-1111111111", "", cookie)
}

func TestRejectsBadRequests(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	record := base + "/records/" + recordID
	h.send(400, "PUT", record, `{"version":0,"payload":""}`, cookie)
	h.send(400, "PUT", record, `{"version":0,"payload":"x","extra":1}`, cookie)
	h.send(400, "PUT", record, `{"version":0,"payload":"x"} {}`, cookie)
	h.send(400, "PUT", record, `{"version":0,"payload":"`+strings.Repeat("x", maxPayload+1)+`"}`, cookie)
	h.send(413, "PUT", record, `{"version":0,"payload":"`+strings.Repeat("x", maxBody)+`"}`, cookie)
	h.send(400, "PUT", base+"/records/short", `{"version":0,"payload":"x"}`, cookie)
	h.send(403, "PUT", record, `{"version":0,"payload":"x"}`, cookie, "Sec-Fetch-Site: cross-site")
}

func TestRateLimits(t *testing.T) {
	h := newHarness(t, func(c *Config) { c.FailuresPerHour, c.WritesPerMinute = 2, 2 })
	cookie := h.create()
	wrong := "Authorization: Bearer wrong"
	h.send(401, "GET", base, "", wrong)
	h.send(401, "GET", base, "", wrong)
	h.send(429, "GET", base, "", "Authorization: Bearer "+token)
	h.send(200, "GET", base, "", cookie) // signed-in devices are unaffected

	record := base + "/records/" + recordID
	h.send(200, "PUT", record, `{"version":0,"payload":"a"}`, cookie)
	h.send(200, "PUT", record, `{"version":1,"payload":"b"}`, cookie)
	h.send(429, "PUT", record, `{"version":2,"payload":"c"}`, cookie)
}

func TestLogsAndHeadersArePrivate(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	w := h.send(200, "GET", base, "", cookie)
	logs := h.logs.String()
	if !strings.Contains(logs, "{party}") {
		t.Errorf("route is missing from logs: %s", logs)
	}
	for _, secret := range []string{partyID, token, "192.0.2.1", strings.Split(cookie, "=")[1]} {
		if strings.Contains(logs, secret) {
			t.Errorf("logs contain %q", secret)
		}
	}
	for name, want := range map[string]string{
		"Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store",
	} {
		if got := w.Header().Get(name); got != want {
			t.Errorf("%s: got %q, want %q", name, got, want)
		}
	}
}

func TestClientIP(t *testing.T) {
	for _, test := range []struct {
		remote, forwarded string
		trust             bool
		want              string
	}{
		{"192.0.2.1:1", "203.0.113.9", false, "192.0.2.1"},
		{"127.0.0.1:1", "198.51.100.7, 203.0.113.9", true, "203.0.113.9"},
		{"[2001:db8:1:2:3::4]:1", "", false, "2001:db8:1:2::/64"},
		{"[::ffff:192.0.2.1]:1", "", false, "192.0.2.1"},
	} {
		r := httptest.NewRequest("GET", "/", nil)
		r.RemoteAddr = test.remote
		if test.forwarded != "" {
			r.Header.Set("X-Forwarded-For", test.forwarded)
		}
		if got := clientIP(r, test.trust); got != test.want {
			t.Errorf("%+v: got %s", test, got)
		}
	}
}

func TestReset(t *testing.T) {
	h := newHarness(t, nil)
	cookie := h.create()
	fresh := strings.Repeat("n", 43)
	body := func(token string) string {
		return `{"token":"` + token + `","party":{"version":1,"payload":"x"},"members":[{"id":"` + memberID +
			`","version":1,"payload":"y"}],"records":[]}`
	}
	h.send(401, "POST", base+"/reset", body(fresh), "Authorization: Bearer "+token) // the link alone cannot
	h.send(400, "POST", base+"/reset", body("short"), cookie)
	next := cookieHeader(h.send(200, "POST", base+"/reset", body(fresh), cookie))
	h.send(409, "POST", base+"/reset", body(fresh), next)
	h.send(401, "GET", base, "", cookie, "Authorization: Bearer "+token)
	h.send(200, "GET", base, "", next)
	h.send(200, "GET", base, "", "Authorization: Bearer "+fresh)
}

func TestLinkPreviewHasFullAddress(t *testing.T) {
	page := fstest.MapFS{"index.html": {Data: []byte(`<meta property="og:image" content="/preview.png" />`)}}
	for host, want := range map[string]string{
		"spence.example.com": `content="https://spence.example.com/preview.png"`,
		`a"><script>`:        `content="https://a&#34;&gt;&lt;script&gt;/preview.png"`,
	} {
		r := httptest.NewRequest("GET", "/p/"+partyID, nil)
		r.Host = host
		w := httptest.NewRecorder()
		servePage(page)(w, r)
		if !strings.Contains(w.Body.String(), want) {
			t.Errorf("host %q: got %s", host, w.Body)
		}
	}
}
