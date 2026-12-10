package sshx

import (
	"reflect"
	"strings"
	"testing"

	"tmuxtogo/pkg/launch/sshx/sshtest"
)

func TestKeyPair(t *testing.T) {
	kp, err := NewKeyPair("tmuxtogo-test")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(kp.PrivateKey, "-----BEGIN OPENSSH PRIVATE KEY-----") {
		t.Fatalf("private key is not OpenSSH PEM: %.40q", kp.PrivateKey)
	}
	if !strings.HasPrefix(kp.PublicKey, "ssh-ed25519 AAAA") || !strings.HasSuffix(kp.PublicKey, " tmuxtogo-test") {
		t.Fatalf("public key = %q", kp.PublicKey)
	}
	again, err := ParseKeyPair(kp.PrivateKey, "tmuxtogo-test")
	if err != nil || !reflect.DeepEqual(again, kp) {
		t.Fatalf("ParseKeyPair = %+v, %v; want %+v", again, err, kp)
	}
	other, err := NewKeyPair("tmuxtogo-test")
	if err != nil || other.PrivateKey == kp.PrivateKey {
		t.Fatalf("a second key equals the first (err %v)", err)
	}
	fp, err := HostKeyFingerprint(kp.PublicKey)
	if err != nil || fp != kp.Fingerprint || !strings.HasPrefix(fp, "SHA256:") {
		t.Fatalf("HostKeyFingerprint = %q, %v; want %q", fp, err, kp.Fingerprint)
	}
	if _, err := ParseKeyPair("not a key", ""); err == nil {
		t.Fatal("ParseKeyPair accepted garbage")
	}
	if _, err := ParseSigner("  "); err == nil {
		t.Fatal("ParseSigner accepted an empty key")
	}
	if _, err := HostKeyFingerprint("ssh-ed25519 nope"); err == nil {
		t.Fatal("HostKeyFingerprint accepted garbage")
	}
}

// A parse error never quotes the key it could not read.
func TestKeyErrorsNeverQuoteTheKey(t *testing.T) {
	kp, err := NewKeyPair("")
	if err != nil {
		t.Fatal(err)
	}
	broken := strings.Replace(kp.PrivateKey, "\n", "\nXX", 3)
	_, err = ParseSigner(broken)
	if err == nil {
		t.Fatal("a damaged key parsed")
	}
	for _, line := range strings.Split(kp.PrivateKey, "\n")[1:3] {
		if len(line) > 8 && strings.Contains(err.Error(), line[:8]) {
			t.Fatalf("error quotes key material: %v", err)
		}
	}
}

func TestAuthorizedLineRoundTrips(t *testing.T) {
	k := sshtest.NewKey(t).PublicKey()
	line := AuthorizedLine(k)
	if strings.ContainsAny(line, "\n") || strings.Count(line, " ") != 1 {
		t.Fatalf("AuthorizedLine = %q", line)
	}
	back, err := ParseHostKey(line)
	if err != nil || AuthorizedLine(back) != line {
		t.Fatalf("ParseHostKey(%q) = %v, %v", line, back, err)
	}
}
