// Package launchauth is the browser login used when tmuxtogo-launch starts
// tmuxtogo. It replaces the old secret URL path, which was a permanent bearer
// credential sitting in `ps`, the request log and the browser's history.
//
// The trust chain:
//
//   - SSH authenticates the user to the target. The launcher sends a per-target
//     key down that connection's stdin; tmuxtogo reads it from its environment
//     (readable only by the same uid) — never argv, never a log.
//   - The launcher mints a one-time login token with the key and hands it to
//     the browser through a 0600 file in a 0700 directory, so it is in no URL
//     and on no command line either.
//   - tmuxtogo redeems the token exactly once, before it expires, for an
//     HttpOnly, SameSite=Strict session cookie signed with the same key.
//
// The key is stable per target (the launcher persists it), so a session cookie
// survives tmuxtogo restarts and launcher restarts — the browser's reconnect
// loop keeps working — while a login token is good for one use within its TTL.
//
// Everything is HMAC-SHA256 under purpose-specific keys derived from the one
// shared key, so a login token can never be presented as a cookie or the
// other way round.
package launchauth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

// EnvVar carries the key from the launcher's remote command into tmuxtogo.
const EnvVar = "TMUXTOGO_LAUNCH_KEY"

const (
	// LoginTTL is how long a login token the launcher opens in the browser
	// stays redeemable. The browser redeems it within a second; the margin is
	// for a slow browser start.
	LoginTTL = 60 * time.Second
	// MaxLoginTTL bounds what the server accepts at all, whatever the token
	// claims: the --no-browser path mints longer ones for a human to open.
	MaxLoginTTL = 15 * time.Minute
	// SessionTTL is the session cookie's lifetime.
	SessionTTL = 30 * 24 * time.Hour
)

// Key is the per-target shared secret.
type Key [32]byte

func NewKey() (Key, error) {
	var k Key
	_, err := rand.Read(k[:])
	return k, err
}

func ParseKey(s string) (Key, error) {
	var k Key
	b, err := hex.DecodeString(strings.TrimSpace(s))
	if err != nil || len(b) != len(k) {
		return k, errors.New("launch key must be 64 hex characters")
	}
	copy(k[:], b)
	return k, nil
}

func (k Key) Hex() string { return hex.EncodeToString(k[:]) }

func (k Key) derive(purpose string) []byte {
	m := hmac.New(sha256.New, k[:])
	m.Write([]byte("tmuxtogo-launch/" + purpose))
	return m.Sum(nil)
}

func (k Key) sign(purpose, payload string) string {
	m := hmac.New(sha256.New, k.derive(purpose))
	m.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

// CookieName is per key, so tmuxtogoes for different targets — all on
// 127.0.0.1, where cookies are shared across ports — do not overwrite each
// other's sessions.
func (k Key) CookieName() string {
	return cookieNamePrefix + hex.EncodeToString(k.derive("cookie-name")[:6])
}

const cookieNamePrefix = "tmuxtogo_"

// IsCookieName reports whether name has the shape of a tmuxtogo session
// cookie under ANY key: "tmuxtogo_" and 12 lowercase hex digits. The launcher
// uses it to keep every tmuxtogo session cookie away from private services
// (cookies on 127.0.0.1 span ports), including an adopted tmuxtogo's, whose
// key the launcher does not know.
func IsCookieName(name string) bool {
	h, ok := strings.CutPrefix(name, cookieNamePrefix)
	if !ok || len(h) != 12 {
		return false
	}
	for _, c := range h {
		if !('0' <= c && c <= '9' || 'a' <= c && c <= 'f') {
			return false
		}
	}
	return true
}

// token is "<expiry unix>.<nonce>.<mac>".
func (k Key) mint(purpose string, expires time.Time) (string, error) {
	var n [16]byte
	if _, err := rand.Read(n[:]); err != nil {
		return "", err
	}
	payload := strconv.FormatInt(expires.Unix(), 10) + "." + hex.EncodeToString(n[:])
	return payload + "." + k.sign(purpose, payload), nil
}

// open checks the MAC and the expiry and returns the nonce and expiry.
func (k Key) open(purpose, tok string, now time.Time) (nonce string, expires time.Time, err error) {
	i := strings.LastIndexByte(tok, '.')
	if i < 0 {
		return "", time.Time{}, errors.New("malformed token")
	}
	payload, mac := tok[:i], tok[i+1:]
	if !hmac.Equal([]byte(mac), []byte(k.sign(purpose, payload))) {
		return "", time.Time{}, errors.New("bad token signature")
	}
	exp, nonce, ok := strings.Cut(payload, ".")
	if !ok {
		return "", time.Time{}, errors.New("malformed token")
	}
	sec, err := strconv.ParseInt(exp, 10, 64)
	if err != nil {
		return "", time.Time{}, errors.New("malformed token")
	}
	expires = time.Unix(sec, 0)
	if !now.Before(expires) {
		return "", time.Time{}, errors.New("token expired")
	}
	return nonce, expires, nil
}

// MintLogin is the launcher's side: a one-time login token valid for ttl.
func (k Key) MintLogin(now time.Time, ttl time.Duration) (string, error) {
	return k.mint("login", now.Add(ttl))
}

// PageSocketToken is the launcher socket's sign-in (tmuxtogo-launch's
// `<prefix>__launch`, README § Launcher socket): a fixed token per key,
// HMAC-SHA256 under its own derived key ("page-socket"), base64url. tmuxtogo
// serves it in config.js only to a signed-in page (config.js sits behind the
// session cookie, which is SameSite=Strict, so a cross-site <script> include
// gets the 401 instead); the page presents it as `?t=` on the launcher socket,
// and the launcher, which holds the same key, compares it. It is never a
// cookie or a login token (another purpose), and it carries no expiry: it
// lives exactly as long as the key, like the session it stands for.
func (k Key) PageSocketToken() string {
	return k.sign("page-socket", "v1")
}

// MintSession is the cookie value a redeemed login token is exchanged for.
func (k Key) MintSession(now time.Time) (string, error) {
	return k.mint("session", now.Add(SessionTTL))
}

// ValidSession reports whether a cookie value is a live session for this key.
func (k Key) ValidSession(v string, now time.Time) bool {
	_, exp, err := k.open("session", v, now)
	return err == nil && exp.Sub(now) <= SessionTTL
}

// Redeemer is the server's side of login tokens: it remembers spent nonces
// until they would have expired anyway, so each token works exactly once.
// The memory is per process; a token redeemed just before a tmuxtogo restart
// could be redeemed once more within its remaining TTL, which still needs the
// token itself.
type Redeemer struct {
	key Key

	mu    sync.Mutex
	spent map[string]time.Time
}

func NewRedeemer(k Key) *Redeemer {
	return &Redeemer{key: k, spent: make(map[string]time.Time)}
}

func (r *Redeemer) Key() Key { return r.key }

func (r *Redeemer) Redeem(tok string, now time.Time) error {
	nonce, exp, err := r.key.open("login", tok, now)
	if err != nil {
		return err
	}
	if exp.Sub(now) > MaxLoginTTL {
		return fmt.Errorf("token lifetime exceeds %v", MaxLoginTTL)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	for n, e := range r.spent {
		if !now.Before(e) {
			delete(r.spent, n)
		}
	}
	if _, used := r.spent[nonce]; used {
		return errors.New("token already used")
	}
	r.spent[nonce] = exp
	return nil
}
