package server

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// rateLimiter provides brute force protection for authentication
type rateLimiter struct {
	// Per-IP tracking
	attempts map[string]*attemptInfo

	// Global tracking (sliding window)
	globalFailures    []time.Time
	globalLockedUntil time.Time

	mu sync.RWMutex
}

type attemptInfo struct {
	failCount   int
	lockedUntil time.Time
}

// Per-IP lockout thresholds
var ipLockoutRules = []struct {
	attempts int
	duration time.Duration
}{
	{5, 1 * time.Minute},
	{10, 5 * time.Minute},
	{20, 15 * time.Minute},
}

// Global lockout thresholds (higher initial threshold)
var globalLockoutRules = []struct {
	failures int
	duration time.Duration
}{
	{100, 2 * time.Minute},
	{200, 10 * time.Minute},
	{500, 30 * time.Minute},
}

const globalWindowDuration = 5 * time.Minute

func newRateLimiter() *rateLimiter {
	rl := &rateLimiter{
		attempts:       make(map[string]*attemptInfo),
		globalFailures: make([]time.Time, 0),
	}

	// Start cleanup goroutine
	go rl.cleanupLoop()

	return rl
}

// cleanupLoop periodically removes old entries
func (rl *rateLimiter) cleanupLoop() {
	ticker := time.NewTicker(5 * time.Minute)
	for range ticker.C {
		rl.cleanup()
	}
}

// cleanup removes expired entries
func (rl *rateLimiter) cleanup() {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := time.Now()
	cutoff := now.Add(-30 * time.Minute)

	// Clean up per-IP entries
	for ip, info := range rl.attempts {
		if info.lockedUntil.Before(cutoff) && info.failCount == 0 {
			delete(rl.attempts, ip)
		}
	}

	// Clean up global failures outside window
	rl.pruneGlobalFailures(now)
}

// pruneGlobalFailures removes failures outside the sliding window
func (rl *rateLimiter) pruneGlobalFailures(now time.Time) {
	cutoff := now.Add(-globalWindowDuration)
	newFailures := make([]time.Time, 0, len(rl.globalFailures))
	for _, t := range rl.globalFailures {
		if t.After(cutoff) {
			newFailures = append(newFailures, t)
		}
	}
	rl.globalFailures = newFailures
}

// checkLocked returns lockout duration if IP or global is locked
func (rl *rateLimiter) checkLocked(ip string) (bool, time.Duration, string) {
	rl.mu.RLock()
	defer rl.mu.RUnlock()

	now := time.Now()

	// Check global lockout first
	if now.Before(rl.globalLockedUntil) {
		remaining := rl.globalLockedUntil.Sub(now)
		return true, remaining, "global"
	}

	// Check per-IP lockout
	if info, exists := rl.attempts[ip]; exists {
		if now.Before(info.lockedUntil) {
			remaining := info.lockedUntil.Sub(now)
			return true, remaining, "ip"
		}
	}

	return false, 0, ""
}

// recordFailure records a failed login attempt
func (rl *rateLimiter) recordFailure(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	now := time.Now()

	// Record per-IP failure
	info, exists := rl.attempts[ip]
	if !exists {
		info = &attemptInfo{}
		rl.attempts[ip] = info
	}

	// Reset if lockout expired
	if now.After(info.lockedUntil) && info.failCount > 0 {
		// Keep some history but allow attempts
	}

	info.failCount++

	// Apply per-IP lockout
	for _, rule := range ipLockoutRules {
		if info.failCount >= rule.attempts {
			info.lockedUntil = now.Add(rule.duration)
		}
	}

	// Record global failure
	rl.globalFailures = append(rl.globalFailures, now)
	rl.pruneGlobalFailures(now)

	// Check global lockout
	failureCount := len(rl.globalFailures)
	for _, rule := range globalLockoutRules {
		if failureCount >= rule.failures {
			rl.globalLockedUntil = now.Add(rule.duration)
		}
	}

	log.Printf("Auth failure from %s (IP attempts: %d, global failures: %d)", ip, info.failCount, failureCount)
}

// recordSuccess resets the per-IP counter on successful login
func (rl *rateLimiter) recordSuccess(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()

	if info, exists := rl.attempts[ip]; exists {
		info.failCount = 0
		info.lockedUntil = time.Time{}
	}
}

// Global rate limiter instance
var authRateLimiter = newRateLimiter()

// clientIP is the rate limiter's key: the peer address, never a client-sent
// header. Trusting X-Forwarded-For let any client pick a fresh "IP" per guess
// and walk straight past the per-IP lockout. (Behind a reverse proxy every
// client shares the proxy's address, so the lockout is coarser, not weaker.)
func clientIP(r *http.Request) string {
	if h, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return h
	}
	return r.RemoteAddr
}

// wrapLogger logs each request. A non-root URL path is a secret for anyone
// still using --url-path/--random-url as their protection, so it is logged as
// "/<url-path>/…" rather than written into a log file other users may read.
func (server *Server) wrapLogger(handler http.Handler, pathPrefix string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rw := &logResponseWriter{w, 200}
		handler.ServeHTTP(rw, r)
		// tmuxtogo-launch checks its tunnel every few seconds; logging each
		// check would make them most of this log.
		if r.Header.Get("X-TmuxToGo-Probe") != "" {
			return
		}
		log.Printf("%s %d %s %s", r.RemoteAddr, rw.status, r.Method, redactPath(r.URL.Path, pathPrefix))
	})
}

func (server *Server) wrapHeaders(handler http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Server", "TmuxToGo")
		handler.ServeHTTP(w, r)
	})
}

// noStore forces the browser to revalidate a response every load. The embedded
// static assets change on every rebuild but embed.FS gives them no modtime/ETag,
// so without this browsers heuristically cache and serve a stale bundle.
func noStore(handler http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		handler.ServeHTTP(w, r)
	})
}

// fontFiles serves the bundled fonts with a week's caching and the right type:
// Go's built-in MIME table has no entry for .woff2, so without this the type
// would depend on the host's /etc/mime.types.
func fontFiles(handler http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=604800")
		if strings.HasSuffix(r.URL.Path, ".woff2") {
			w.Header().Set("Content-Type", "font/woff2")
		} else if strings.HasSuffix(r.URL.Path, ".txt") {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		}
		handler.ServeHTTP(w, r)
	})
}

func (server *Server) wrapBasicAuth(handler http.Handler, credential string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := clientIP(r)

		// Check if locked out
		if locked, remaining, lockType := authRateLimiter.checkLocked(ip); locked {
			w.Header().Set("Retry-After", fmt.Sprintf("%d", int(remaining.Seconds())+1))
			if lockType == "global" {
				log.Printf("Global lockout active, rejected %s (retry in %v)", ip, remaining)
				http.Error(w, "Too many failed login attempts. Service temporarily locked.", http.StatusTooManyRequests)
			} else {
				log.Printf("IP %s locked out (retry in %v)", ip, remaining)
				http.Error(w, "Too many failed login attempts. Try again later.", http.StatusTooManyRequests)
			}
			return
		}

		// A browser signed in by Basic once this run carries the cookie (basicCookie):
		// its next requests need no challenge round trip each.
		if server.hasBasicCookie(r) {
			handler.ServeHTTP(w, r)
			return
		}

		token := strings.SplitN(r.Header.Get("Authorization"), " ", 2)

		if len(token) != 2 || strings.ToLower(token[0]) != "basic" {
			w.Header().Set("WWW-Authenticate", `Basic realm="TmuxToGo"`)
			http.Error(w, "Bad Request", http.StatusUnauthorized)
			return
		}

		payload, err := base64.StdEncoding.DecodeString(token[1])
		if err != nil {
			http.Error(w, "Internal Server Error", http.StatusInternalServerError)
			return
		}

		if subtle.ConstantTimeCompare([]byte(credential), payload) != 1 {
			authRateLimiter.recordFailure(ip)
			w.Header().Set("WWW-Authenticate", `Basic realm="TmuxToGo"`)
			http.Error(w, "Authorization failed", http.StatusUnauthorized)
			return
		}

		// Success - reset IP counter
		authRateLimiter.recordSuccess(ip)
		log.Printf("Basic Authentication Succeeded: %s", r.RemoteAddr)
		server.setBasicCookie(w, r)
		handler.ServeHTTP(w, r)
	})
}

func redactPath(p, pathPrefix string) string {
	if pathPrefix == "/" || !strings.HasPrefix(p, pathPrefix) {
		return p
	}
	return "/<url-path>/" + strings.TrimPrefix(p, pathPrefix)
}

// The Basic sign-in cookie. A browser that answered the Basic challenge once is
// handed a cookie holding this run's random session value, and the cookie admits
// its later requests without the Authorization header. A browser that does not
// send Basic credentials up front (iOS's web view answers every request's
// challenge anew) otherwise paid two round trips per file: on a page of ~200
// modules through an SSH tunnel that was 186 extra round trips per load
// (2026-12-20). The value is random per start and compared in constant time; the
// cookie is HttpOnly, SameSite=Strict, scoped to the URL prefix, and Secure over
// TLS. Its name carries a hash of the value, so two servers on one host (the
// same 127.0.0.1, other ports) never overwrite each other's, and it has the session
// cookie's shape, so no private service is ever handed it (SECURITY.md).
func newBasicSession() string {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "" // no cookie: every request is challenged, as before
	}
	return hex.EncodeToString(b)
}

func (server *Server) basicCookieName() string {
	// The session cookie's shape (launchauth.IsCookieName): the launcher's service proxy
	// drops every cookie of that shape before a request reaches a service's front end, which
	// shares 127.0.0.1 and so receives this host's cookies.
	h := sha256.Sum256([]byte(server.basicSession))
	return "tmuxtogo_" + hex.EncodeToString(h[:6])
}

func (server *Server) hasBasicCookie(r *http.Request) bool {
	if server.basicSession == "" {
		return false
	}
	c, err := r.Cookie(server.basicCookieName())
	return err == nil && subtle.ConstantTimeCompare([]byte(c.Value), []byte(server.basicSession)) == 1
}

func (server *Server) setBasicCookie(w http.ResponseWriter, r *http.Request) {
	if server.basicSession == "" {
		return
	}
	path := server.cookiePath
	if path == "" {
		path = "/"
	}
	http.SetCookie(w, &http.Cookie{
		Name:     server.basicCookieName(),
		Value:    server.basicSession,
		Path:     path,
		HttpOnly: true,
		Secure:   r.TLS != nil,
		SameSite: http.SameSiteStrictMode,
	})
}
