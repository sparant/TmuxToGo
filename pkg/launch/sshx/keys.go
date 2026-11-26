package sshx

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/ssh"
)

// Client keys and host keys as a front-end stores them: the private key in
// OpenSSH PEM form (the iPhone app keeps it in the Keychain), host keys and
// public keys in authorized_keys form ("ssh-ed25519 AAAA…"). The private key is
// made on the device and never leaves it; only its public half is shown, to be
// added to the host's authorized_keys.

// KeyPair is an SSH client key.
type KeyPair struct {
	// PrivateKey is the key in OpenSSH PEM form.
	PrivateKey string
	// PublicKey is its authorized_keys line ("ssh-ed25519 AAAA… <comment>").
	PublicKey string
	// Fingerprint is "SHA256:…".
	Fingerprint string
}

// NewKeyPair makes a fresh ed25519 key from crypto/rand; comment names it in
// the host's authorized_keys.
func NewKeyPair(comment string) (*KeyPair, error) {
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return nil, err
	}
	block, err := ssh.MarshalPrivateKey(priv, comment)
	if err != nil {
		return nil, err
	}
	return ParseKeyPair(string(pem.EncodeToMemory(block)), comment)
}

// ParseKeyPair reads a private key (OpenSSH PEM, as NewKeyPair makes) and
// fills in its public half, with comment on the authorized_keys line.
func ParseKeyPair(privateKey, comment string) (*KeyPair, error) {
	s, err := ParseSigner(privateKey)
	if err != nil {
		return nil, err
	}
	pub := AuthorizedLine(s.PublicKey())
	if comment != "" {
		pub += " " + comment
	}
	return &KeyPair{
		PrivateKey:  privateKey,
		PublicKey:   pub,
		Fingerprint: ssh.FingerprintSHA256(s.PublicKey()),
	}, nil
}

// HostKeyFingerprint is the "SHA256:…" fingerprint of a host key in
// authorized_keys form, as a person is asked to confirm it.
func HostKeyFingerprint(hostKey string) (string, error) {
	k, err := ParseHostKey(hostKey)
	if err != nil {
		return "", err
	}
	return ssh.FingerprintSHA256(k), nil
}

// ParseSigner reads a private key for Config.Signer. Its error never quotes the key.
func ParseSigner(privateKey string) (ssh.Signer, error) {
	if strings.TrimSpace(privateKey) == "" {
		return nil, errors.New("no private key")
	}
	s, err := ssh.ParsePrivateKey([]byte(privateKey))
	if err != nil {
		return nil, fmt.Errorf("reading the private key: %v", err)
	}
	return s, nil
}

// ParseHostKey reads a pinned host key (authorized_keys form) for Config.HostKey.
func ParseHostKey(hostKey string) (ssh.PublicKey, error) {
	k, _, _, _, err := ssh.ParseAuthorizedKey([]byte(hostKey))
	if err != nil {
		return nil, fmt.Errorf("reading the host key: %v", err)
	}
	return k, nil
}

// AuthorizedLine is "<type> <base64>" with no comment or newline: the form a
// host key is pinned in.
func AuthorizedLine(k ssh.PublicKey) string {
	return strings.TrimSpace(string(ssh.MarshalAuthorizedKey(k)))
}
