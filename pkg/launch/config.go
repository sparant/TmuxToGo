package launch

// Per-target port and key persistence.
//
// Ports and the sign-in key are generated ONCE per target and reused, so the
// URL never changes and a session cookie stays valid — not just across
// reconnects within one run, but across launcher restarts. Quit the launcher,
// relaunch tomorrow, and an already-open browser tab revives through its own
// --reconnect loop because the URL it is retrying is still the right one and
// the cookie it carries still verifies.
//
// The URL path says what the page carries — /tmux/<session>@<host>/ — and
// nothing about it is secret, which is why it can sit in browser history. The credential is the
// session cookie; see pkg/launchauth.

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"math/big"
	"net"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"

	"tmuxtogo/pkg/launchauth"
)

type targetConfig struct {
	LocalPort int `json:"local_port"`
	// RemotePort is the port the launcher's OWN tmuxtogo listens on, on the
	// target. Never the port of a tmuxtogo it adopted: that one is used for the
	// run and not saved (see adopt). It once was saved, and the next launch
	// then started its own tmuxtogo on the adopted instance's port — e.g. 8090,
	// where a containerised tmuxtogo publishes — blocking that instance's
	// restart for as long as the launcher ran.
	RemotePort int `json:"remote_port"`
	// RemotePortChosen marks a RemotePort the user asked for with
	// --remote-port while launching, which is kept whatever its value.
	// Unmarked values outside the launcher's own range are treated as the
	// leftover of that old bug and replaced (see ensure).
	RemotePortChosen bool `json:"remote_port_chosen,omitempty"`
	// AuthKey (hex) signs login tokens and session cookies. Whoever holds it
	// can sign in to this target's tmuxtogo — hence the 0600 file.
	AuthKey string `json:"auth_key"`
	// RemoteTCP is set once a target has refused to forward to a Unix socket
	// (sshd's AllowStreamLocalForwarding=no, or a non-OpenSSH server). tmuxtogo
	// then listens on 127.0.0.1:RemotePort on the target instead: reachable by
	// that box's other local users, who still need the session cookie.
	RemoteTCP bool `json:"remote_tcp,omitempty"`
	// URLPath is the path of the last launch's URL, saved so --login (which
	// does not probe, so does not know the session) opens the same page.
	URLPath string `json:"url_path,omitempty"`
	// SignedIn (unix seconds) is when the launcher last opened a login with
	// AuthKey. While the cookie it bought lasts, an installed Chrome app is
	// opened without a new login (tmuxtogo-launch/chromeapp.go).
	SignedIn int64 `json:"signed_in,omitempty"`
	// Instance is the last answer to "which tmuxtogo instance?" among several
	// (ports), so a later connect that finds the same ports does not ask.
	Instance *rememberedInstance `json:"instance,omitempty"`
	// LastSession is the tmux session the last start attached tmuxtogo to: the
	// next start takes it again while it exists (no --session given).
	LastSession string `json:"last_session,omitempty"`
	// Adopted is the tmuxtogo the last start adopted, as discovery found it:
	// the next start opens its tunnel straight to it and verifies it with
	// discovery alongside (fastadopt.go). Only evidence removes it: a
	// discovery that finds another server, or none.
	Adopted *adoptedServer `json:"adopted,omitempty"`

	path  string // where this was loaded from; not serialised
	host  string // the machine's name for the URL; not serialised
	local bool   // tmuxtogo runs on this machine: no tunnel, so TCP
}

// configPath sanitises the ssh target into a filename in dir. A target is passed
// verbatim to ssh (so aliases and user@host:port forms work), which means it
// can contain characters a path cannot.
func configPath(dir, target string) string {
	safe := strings.Map(func(r rune) rune {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
			return r
		case r == '-', r == '.', r == '_':
			return r
		default:
			return '_'
		}
	}, target)
	return filepath.Join(dir, safe+".json")
}

func loadTargetConfig(dir, target string) *targetConfig {
	return loadTargetConfigFrom(configPath(dir, target))
}

func loadTargetConfigFrom(p string) *targetConfig {
	c := &targetConfig{path: p}
	b, err := os.ReadFile(p)
	if err != nil {
		return c
	}
	_ = json.Unmarshal(b, c)
	c.path = p
	return c
}

func (c *targetConfig) save() error {
	if err := os.MkdirAll(filepath.Dir(c.path), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	// 0600: the key in here is shell-equivalent for anyone who can reach the
	// tunnel.
	return os.WriteFile(c.path, append(b, '\n'), 0o600)
}

// ensure fills in whatever is missing and validates what was stored. A stored
// local port that has since been taken falls back to a fresh allocation.
//
// --remote-port is deliberately NOT applied here: in adopt mode it selects
// which running instance to connect to, and saving it would make that
// instance's port the launcher's own. launch applies it (useRemotePort).
//
// It returns a note when it replaced a saved remote port, for the caller to
// show when it starts its own tmuxtogo.
func (c *targetConfig) ensure(localOverride int) (note string, err error) {
	if localOverride > 0 {
		c.LocalPort = localOverride
	}
	if c.LocalPort == 0 || !localPortFree(c.LocalPort) {
		p, err := freeLocalPort()
		if err != nil {
			return "", err
		}
		c.LocalPort = p
	}
	if c.RemotePort != 0 && !c.RemotePortChosen && !inRandomRange(c.RemotePort) {
		note = fmt.Sprintf("remote port %d in %s was not one this launcher picked or you asked for "+
			"(most likely saved from a tmuxtogo it connected to); replacing it", c.RemotePort, c.path)
		c.RemotePort = 0
	}
	if c.RemotePort == 0 {
		p, err := randomHighPort()
		if err != nil {
			return "", err
		}
		c.RemotePort = p
		if note != "" {
			note += fmt.Sprintf(" with %d", p)
		}
	}
	if _, err := launchauth.ParseKey(c.AuthKey); err != nil {
		k, err := launchauth.NewKey()
		if err != nil {
			return "", err
		}
		c.AuthKey = k.Hex()
		c.SignedIn = 0 // no cookie is signed with the new key
	}
	return note, nil
}

// useRemotePort applies an explicit --remote-port when the launcher starts its
// own tmuxtogo, and marks it as chosen so ensure never replaces it.
func (c *targetConfig) useRemotePort(p int) {
	if p > 0 {
		c.RemotePort, c.RemotePortChosen = p, true
	}
}

// freeLocalPort asks the kernel for one: bind 127.0.0.1:0, read the port, close.
func freeLocalPort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, fmt.Errorf("cannot allocate a local port: %v", err)
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func localPortFree(p int) bool {
	l, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", p))
	if err != nil {
		return false
	}
	l.Close()
	return true
}

// randomHighPort picks a remote port blind — tmuxtogo has no --port 0, and we
// cannot bind on the far side to find out. A collision is handled where it
// surfaces: the supervisor sees the child die with "address already in use" and
// reallocates.
// The launcher's own remote ports come from [randomPortLow, randomPortLow+
// randomPortSpan): high enough to stay clear of ports software conventionally
// claims (8080, 8090, …), below the usual ephemeral range.
const (
	randomPortLow  = 30000
	randomPortSpan = 20000
)

func randomHighPort() (int, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(randomPortSpan))
	if err != nil {
		return 0, err
	}
	return randomPortLow + int(n.Int64()), nil
}

func inRandomRange(p int) bool { return p >= randomPortLow && p < randomPortLow+randomPortSpan }

func (c *targetConfig) key() launchauth.Key {
	k, _ := launchauth.ParseKey(c.AuthKey) // ensure made it valid
	return k
}

// urlPath is what tmuxtogo's --url-path wants and what the browser opens.
func (c *targetConfig) urlPath() string {
	if c.URLPath == "" {
		return "/tmux/"
	}
	return c.URLPath
}

// setSession fixes the URL path for the session this launch serves:
// /tmux/<session>@<host>/ — what the connection carries, and from where.
func (c *targetConfig) setSession(session string) {
	c.LastSession = session
	c.URLPath = "/tmux/" + pathSegment(session, false) + "@" + pathSegment(c.host, true) + "/"
}

// targetHost is the machine part of an ssh target: no user, scheme or port.
// "dev@linuxbox" → "linuxbox", "ssh://you@[2001:db8::5]:38242" → "2001:db8::5".
func targetHost(target string) string {
	h := strings.TrimPrefix(target, "ssh://")
	if i := strings.LastIndexByte(h, '@'); i >= 0 {
		h = h[i+1:]
	}
	if strings.HasPrefix(h, "[") {
		if i := strings.IndexByte(h, ']'); i > 0 {
			return h[1:i]
		}
	}
	if strings.Count(h, ":") == 1 { // host:port; more colons is a bare IPv6
		h, _, _ = strings.Cut(h, ":")
	}
	return h
}

// pathSegment reduces a name to characters a URL path segment needs no
// escaping for; anything else becomes "-".
func pathSegment(name string, lower bool) string {
	if lower {
		name = strings.ToLower(name)
	}
	b := []byte(name)
	for i, ch := range b {
		switch {
		case ch >= 'a' && ch <= 'z', ch >= 'A' && ch <= 'Z', ch >= '0' && ch <= '9', ch == '.', ch == '_':
		default:
			b[i] = '-'
		}
	}
	if l := strings.Trim(string(b), "-."); l != "" {
		return l
	}
	return "unnamed"
}

// maxSocketPath stays under the smallest sun_path (104 bytes on macOS and the
// BSDs; Linux has 108) with room for the terminating NUL.
const maxSocketPath = 100

// socketPath is where the launcher's own tmuxtogo listens on a remote target,
// or "" for TCP: always in local mode (the browser connects to it directly),
// and remotely when the target refused a socket forward or the path would not
// fit in a sockaddr. Named by RemotePort so the port-collision handling, which
// moves RemotePort, moves the socket too.
func (c *targetConfig) socketPath(dep *deployment) string {
	if c.local || c.RemoteTCP {
		return ""
	}
	p := path.Join(dep.CacheDir, "run", fmt.Sprintf("tmuxtogo-%d.sock", c.RemotePort))
	if len(p) > maxSocketPath {
		return ""
	}
	return p
}

// forwardTo is the right-hand side of ssh -L: the socket, or the TCP port.
func (c *targetConfig) forwardTo(dep *deployment) string {
	if s := c.socketPath(dep); s != "" {
		return s
	}
	return fmt.Sprintf("127.0.0.1:%d", c.RemotePort)
}

func (c *targetConfig) url() string {
	return fmt.Sprintf("http://127.0.0.1:%d%s", c.LocalPort, c.urlPath())
}

// loginURL is where a browser redeems a login token for this target.
func (c *targetConfig) loginURL() string {
	return fmt.Sprintf("http://127.0.0.1:%d%s%s", c.LocalPort, c.urlPath(), "login")
}

// signInRequest is a sign-in to this target's tmuxtogo with its saved key. A
// browser handed the login is recorded in the config (SignedIn).
func (c *targetConfig) signInRequest(noBrowser, explicit bool) SignInRequest {
	return SignInRequest{
		URL:      c.url(),
		LoginURL: c.loginURL(),
		Mint: func(ttl time.Duration) (string, error) {
			return c.key().MintLogin(time.Now(), ttl)
		},
		SignedIn: c.SignedIn,
		MarkSignedIn: func() {
			c.SignedIn = time.Now().Unix()
			_ = c.save()
		},
		NoBrowser: noBrowser,
		Explicit:  explicit,
	}
}
