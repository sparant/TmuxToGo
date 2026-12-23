package sshx

import (
	"strings"
	"testing"
)

// The handshake's authentication round trips, counted by the server: what
// this client can choose is to offer only the one key it has (no failed
// method, no second key) and to ask for the pinned host key's type only
// (hostKeyAlgorithms, so a server with several host keys never presents one
// that fails the pin). The rest is x/crypto/ssh's client, which always asks
// "none" first and queries a key before signing with it: 4 round trips
// (service request, none, the key's query, the signed request), 2 of them
// avoidable only in a client of our own.
func TestHandshakeRoundTrips(t *testing.T) {
	srv, tr := fixture(t, nil)
	connect(t, tr)
	// x/crypto's server logs requests, not key queries: the query before the
	// signed request is the one round trip not listed.
	got := srv.Auths()
	if strings.Join(got, ",") != "none refused,publickey" {
		t.Errorf("want x/crypto's none, then the one key signed and accepted; got %q", got)
	}
}

// The client asks for exactly the pinned key's type, so the server presents
// that key and no other, whatever else it has.
func TestHostKeyAlgorithmsAskForThePinnedType(t *testing.T) {
	srv, _ := fixture(t, nil)
	if got := hostKeyAlgorithms(srv.HostKey.PublicKey()); len(got) != 1 || got[0] != srv.HostKey.PublicKey().Type() {
		t.Errorf("pinned %s: asked for %v", srv.HostKey.PublicKey().Type(), got)
	}
}
