package server

// Browser sign-in for --launcher-auth (see pkg/launchauth for the trust chain),
// plus the request checks that hold whatever the auth mode: the Host header
// (DNS rebinding) and the WebSocket Origin (cross-site WebSocket hijacking).

import (
	"html/template"
	"log"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"webtmux/pkg/launchauth"
)

// loginPath is relative to the URL path prefix.
const loginPath = "login"

// hasSession reports whether the request carries a live session cookie.
func (server *Server) hasSession(r *http.Request) bool {
	k := server.options.LaunchKey
	c, err := r.Cookie(k.CookieName())
	return err == nil && k.ValidSession(c.Value, time.Now())
}

// wrapSessionAuth guards every page, asset and transfer endpoint. An
// unauthenticated page load gets a 401 that says how to sign in; 401 is also
// what the launcher's health check counts as "up".
func (server *Server) wrapSessionAuth(handler http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if server.hasSession(r) {
			handler.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusUnauthorized)
		w.Write([]byte(signedOutPage))
	})
}

const signedOutPage = `<!doctype html><meta charset="utf-8"><title>webtmux — not signed in</title>
<body style="font:16px system-ui;margin:3em;max-width:40em">
<h1>Not signed in</h1>
<p>This webtmux was started by <code>webtmux-launch</code>, which signs the browser in with a
one-time login when it opens it. Press <b>Enter</b> in the terminal running
<code>webtmux-launch</code> to open a new login.</p>`

// loginRedirect continues to the terminal from a page on our own origin. A 303
// would not do: the login POST comes from the launcher's file:// page, so the
// redirected request is cross-site and a SameSite=Strict cookie would not be
// sent on it. A navigation started by this page is same-site, so it is.
var loginRedirect = template.Must(template.New("login").Parse(`<!doctype html><meta charset="utf-8">
<meta http-equiv="refresh" content="0;url={{.}}"><title>webtmux</title>
<script>location.replace({{.}})</script>`))

// handleLogin redeems a one-time token from the launcher's login page for a
// session cookie. It is the one endpoint reachable without a session.
//
// Failures deliberately do NOT feed the basic-auth rate limiter. A token is an
// HMAC-SHA256 under a 256-bit key, so there is nothing to brute-force — but
// any web page the user visits can POST here, and counting its garbage would
// let that page lock the user out of their own terminal.
func (server *Server) handleLogin(pathPrefix string, redeemer *launchauth.Redeemer) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", http.MethodPost)
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 4096)
		now := time.Now()
		if err := redeemer.Redeem(r.PostFormValue("token"), now); err != nil {
			log.Printf("Launcher login refused from %s: %v", r.RemoteAddr, err)
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.WriteHeader(http.StatusUnauthorized)
			w.Write([]byte(signedOutPage))
			return
		}
		val, err := redeemer.Key().MintSession(now)
		if err != nil {
			http.Error(w, "Internal Server Error", http.StatusInternalServerError)
			return
		}
		http.SetCookie(w, &http.Cookie{
			Name:     redeemer.Key().CookieName(),
			Value:    val,
			Path:     "/",
			MaxAge:   int(launchauth.SessionTTL.Seconds()),
			HttpOnly: true,
			SameSite: http.SameSiteStrictMode,
			Secure:   server.options.EnableTLS,
		})
		log.Printf("Launcher login succeeded: %s", r.RemoteAddr)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		loginRedirect.Execute(w, pathPrefix)
	}
}

// loopbackHosts are the names a browser uses for a loopback-bound webtmux.
var loopbackHosts = []string{"127.0.0.1", "localhost", "::1"}

// allowedHosts is the Host header policy: nil means accept any.
//
// A loopback-only webtmux is only ever reached as 127.0.0.1/localhost, so any
// other Host is a DNS-rebinding page (evil.example resolving to 127.0.0.1)
// trying to read it as same-origin. On a public bind the names it is reached
// by are unknowable, so nothing is enforced unless --allowed-hosts says so.
func (server *Server) allowedHosts() []string {
	if h := strings.TrimSpace(server.options.AllowedHosts); h != "" {
		var out []string
		for _, n := range strings.Split(h, ",") {
			if n = strings.TrimSpace(n); n != "" {
				out = append(out, strings.ToLower(n))
			}
		}
		return out
	}
	if server.options.UnixSocket != "" || isLoopbackAddr(server.options.Address) {
		return loopbackHosts
	}
	return nil
}

func isLoopbackAddr(a string) bool {
	if strings.EqualFold(a, "localhost") {
		return true
	}
	ip := net.ParseIP(a)
	return ip != nil && ip.IsLoopback()
}

// hostName strips the port (and IPv6 brackets) from a Host header.
func hostName(hostport string) string {
	if h, _, err := net.SplitHostPort(hostport); err == nil {
		return strings.ToLower(h)
	}
	return strings.ToLower(strings.Trim(hostport, "[]"))
}

func (server *Server) wrapHostCheck(handler http.Handler) http.Handler {
	allowed := server.allowedHosts()
	if allowed == nil {
		return handler
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := hostName(r.Host)
		for _, a := range allowed {
			if h == a {
				handler.ServeHTTP(w, r)
				return
			}
		}
		log.Printf("Rejected request from %s for unexpected Host %q", r.RemoteAddr, r.Host)
		http.Error(w, "Misdirected Request", http.StatusMisdirectedRequest)
	})
}

// sameOrigin is the default WebSocket origin check: the page that opens the
// socket must have been served by this webtmux. Browsers always send Origin on
// a WebSocket handshake, so a missing one is a non-browser client — not a
// cross-site page — and is left to authentication.
func sameOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		return true
	}
	u, err := url.Parse(o)
	if err != nil {
		return false
	}
	return strings.EqualFold(u.Host, r.Host)
}
