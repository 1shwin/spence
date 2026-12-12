package api

import (
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

// limiter allows a number of events per key in each fixed window. Counts are kept
// in memory only, so IP addresses are never written to disk.
type limiter struct {
	max    int
	window time.Duration

	mu     sync.Mutex
	ends   time.Time
	counts map[string]int
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{max: max, window: window}
}

// allow counts an event and reports whether it is within the limit.
func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.reset()
	if l.counts[key] >= l.max {
		return false
	}
	l.counts[key]++
	return true
}

// blocked reports whether the limit is used up, without counting an event.
func (l *limiter) blocked(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.reset()
	return l.counts[key] >= l.max
}

func (l *limiter) reset() {
	if now := time.Now(); now.After(l.ends) {
		l.ends = now.Add(l.window)
		l.counts = map[string]int{}
	}
}

// clientIP returns the address to limit by. IPv6 users usually control a whole /64,
// so those addresses are grouped.
func clientIP(r *http.Request, trustProxy bool) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if trustProxy {
		// Only the last entry was added by our own proxy; earlier ones can be forged.
		if values := r.Header.Values("X-Forwarded-For"); len(values) > 0 {
			entries := strings.Split(values[len(values)-1], ",")
			host = strings.TrimSpace(entries[len(entries)-1])
		}
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return "unknown"
	}
	addr = addr.Unmap().WithZone("")
	if addr.Is6() {
		prefix, _ := addr.Prefix(64)
		return prefix.String()
	}
	return addr.String()
}
