package launchauth

import (
	"strings"
	"testing"
	"time"
)

func mustKey(t *testing.T) Key {
	t.Helper()
	k, err := NewKey()
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func TestLoginTokenIsOneTime(t *testing.T) {
	k := mustKey(t)
	now := time.Now()
	tok, err := k.MintLogin(now, LoginTTL)
	if err != nil {
		t.Fatal(err)
	}
	r := NewRedeemer(k)
	if err := r.Redeem(tok, now); err != nil {
		t.Fatalf("first redeem: %v", err)
	}
	if err := r.Redeem(tok, now); err == nil {
		t.Fatal("a login token must not redeem twice")
	}
}

func TestLoginTokenExpires(t *testing.T) {
	k := mustKey(t)
	now := time.Now()
	tok, _ := k.MintLogin(now, LoginTTL)
	if err := NewRedeemer(k).Redeem(tok, now.Add(LoginTTL+time.Second)); err == nil {
		t.Fatal("an expired login token redeemed")
	}
}

func TestLoginTokenLifetimeIsBounded(t *testing.T) {
	k := mustKey(t)
	now := time.Now()
	tok, _ := k.MintLogin(now, MaxLoginTTL+time.Hour)
	if err := NewRedeemer(k).Redeem(tok, now); err == nil {
		t.Fatal("a token claiming a lifetime past MaxLoginTTL redeemed")
	}
}

func TestTokensAreBoundToKeyAndPurpose(t *testing.T) {
	k, other := mustKey(t), mustKey(t)
	now := time.Now()
	tok, _ := k.MintLogin(now, LoginTTL)
	if err := NewRedeemer(other).Redeem(tok, now); err == nil {
		t.Fatal("a token minted under another key redeemed")
	}
	if k.ValidSession(tok, now) {
		t.Fatal("a login token was accepted as a session cookie")
	}
	sess, _ := k.MintSession(now)
	if err := NewRedeemer(k).Redeem(sess, now); err == nil {
		t.Fatal("a session cookie was accepted as a login token")
	}
}

func TestTamperedTokenRejected(t *testing.T) {
	k := mustKey(t)
	now := time.Now()
	sess, _ := k.MintSession(now)
	if !k.ValidSession(sess, now) {
		t.Fatal("fresh session rejected")
	}
	// Push the expiry out without re-signing.
	exp, rest, _ := strings.Cut(sess, ".")
	forged := exp + "9" + "." + rest
	if k.ValidSession(forged, now) {
		t.Fatal("a session with an edited expiry was accepted")
	}
	if k.ValidSession(sess, now.Add(SessionTTL+time.Minute)) {
		t.Fatal("an expired session was accepted")
	}
}

func TestKeyRoundTrip(t *testing.T) {
	k := mustKey(t)
	back, err := ParseKey(k.Hex())
	if err != nil || back != k {
		t.Fatalf("round trip: %v", err)
	}
	if _, err := ParseKey("abcd"); err == nil {
		t.Fatal("short key accepted")
	}
	if k.CookieName() == mustKey(t).CookieName() {
		t.Fatal("cookie names should differ per key")
	}
}

func TestPageSocketTokenIsPerKeyAndPurpose(t *testing.T) {
	k1, k2 := mustKey(t), mustKey(t)
	if a, b := k1.PageSocketToken(), k1.PageSocketToken(); a != b || len(a) != 43 {
		t.Fatalf("token not stable or wrong length: %q %q", a, b)
	}
	if k1.PageSocketToken() == k2.PageSocketToken() {
		t.Fatal("two keys give one token")
	}
	if k1.ValidSession(k1.PageSocketToken(), time.Now()) {
		t.Fatal("the page socket token passes as a session")
	}
}

// IsCookieName must match every key's CookieName (the launcher relies on it to
// strip an adopted tmuxtogo's session cookie it cannot name) and nothing wider.
func TestIsCookieNameMatchesEveryKeysCookieName(t *testing.T) {
	for i := 0; i < 200; i++ {
		if n := mustKey(t).CookieName(); !IsCookieName(n) {
			t.Fatalf("CookieName %q not matched", n)
		}
	}
	for _, n := range []string{"tmuxtogo_", "tmuxtogo_svc_8888", "tmuxtogo_theme", "tmuxtogo_0123456789ab0",
		"tmuxtogo_0123456789a", "tmuxtogo_0123456789AB", "xtmuxtogo_0123456789ab", "_xsrf", ""} {
		if IsCookieName(n) {
			t.Fatalf("%q matched", n)
		}
	}
}
