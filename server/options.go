package server

import (
	"errors"
	"fmt"

	"tmuxtogo/pkg/launchauth"
)

type Options struct {
	Address         string `hcl:"address" flagName:"address" flagSName:"a" flagDescribe:"IP address to listen (anything but loopback needs --tls or --allow-insecure-http)" default:"127.0.0.1"`
	Port            string `hcl:"port" flagName:"port" flagSName:"p" flagDescribe:"Port number to liten" default:"8080"`
	Path            string `hcl:"url_path" flagName:"url-path" flagDescribe:"URL path every page is served under, e.g. /s3cret/" default:"/"`
	PermitWrite     bool   `hcl:"permit_write" flagName:"permit-write" flagSName:"w" flagDescribe:"Permit clients to write to the TTY (BE CAREFUL)" default:"false"`
	EnableBasicAuth bool   `hcl:"enable_basic_auth" default:"true"`
	Credential      string `hcl:"credential" flagName:"credential" flagSName:"c" flagDescribe:"Credential for Basic Authentication (ex: user:pass)" default:""`
	NoAuth          bool   `hcl:"no_auth" flagName:"no-auth" flagDescribe:"Disable authentication (NOT RECOMMENDED)" default:"false"`
	// LauncherAuth is how tmuxtogo-launch starts tmuxtogo: browsers sign in with a
	// one-time token the launcher mints, exchanged for a session cookie. The
	// key arrives in the environment (launchauth.EnvVar), never in argv.
	LauncherAuth        bool   `hcl:"launcher_auth" flagName:"launcher-auth" flagDescribe:"Sign browsers in with one-time tokens from tmuxtogo-launch (key read from $TMUXTOGO_LAUNCH_KEY)" default:"false"`
	UnixSocket          string `hcl:"unix_socket" flagName:"unix-socket" flagDescribe:"Listen on this Unix socket (created 0600) instead of a TCP address and port" default:""`
	AllowedHosts        string `hcl:"allowed_hosts" flagName:"allowed-hosts" flagDescribe:"Comma-separated Host header names to accept (default: loopback names when bound to loopback or a Unix socket, anything otherwise)" default:""`
	EnableRandomUrl     bool   `hcl:"enable_random_url" flagName:"random-url" flagSName:"r" flagDescribe:"Add a random string to the URL" default:"false"`
	RandomUrlLength     int    `hcl:"random_url_length" flagName:"random-url-length" flagDescribe:"Random URL length" default:"8"`
	EnableTLS           bool   `hcl:"enable_tls" flagName:"tls" flagSName:"t" flagDescribe:"Enable TLS/SSL" default:"false"`
	TLSCrtFile          string `hcl:"tls_crt_file" flagName:"tls-crt" flagDescribe:"TLS/SSL certificate file path" default:"~/.gotty.crt"`
	TLSKeyFile          string `hcl:"tls_key_file" flagName:"tls-key" flagDescribe:"TLS/SSL key file path" default:"~/.gotty.key"`
	EnableTLSClientAuth bool   `hcl:"enable_tls_client_auth" default:"false"`
	TLSCACrtFile        string `hcl:"tls_ca_crt_file" flagName:"tls-ca-crt" flagDescribe:"TLS/SSL CA certificate file for client certifications" default:"~/.gotty.ca.crt"`
	IndexFile           string `hcl:"index_file" flagName:"index" flagDescribe:"Custom index.html file" default:""`
	TitleFormat         string `hcl:"title_format" flagName:"title-format" flagSName:"" flagDescribe:"Title format of browser window" default:"{{ .command }}@{{ .hostname }}"`
	EnableReconnect     bool   `hcl:"enable_reconnect" flagName:"reconnect" flagDescribe:"Enable reconnection" default:"false"`
	ReconnectTime       int    `hcl:"reconnect_time" flagName:"reconnect-time" flagDescribe:"Time to reconnect" default:"10"`
	MaxConnection       int    `hcl:"max_connection" flagName:"max-connection" flagDescribe:"Maximum connection to gotty" default:"0"`
	Once                bool   `hcl:"once" flagName:"once" flagDescribe:"Accept only one client and exit on disconnection" default:"false"`
	Timeout             int    `hcl:"timeout" flagName:"timeout" flagDescribe:"Timeout seconds for waiting a client(0 to disable)" default:"0"`
	PermitArguments     bool   `hcl:"permit_arguments" flagName:"permit-arguments" flagDescribe:"Permit clients to send command line arguments in URL (e.g. http://example.com:8080/?arg=AAA&arg=BBB)" default:"false"`
	PassHeaders         bool   `hcl:"pass_headers" flagName:"pass-headers" flagDescribe:"Pass HTTP request headers as environment variables (e.g. Cookie becomes HTTP_COOKIE)" default:"false"`
	Width               int    `hcl:"width" flagName:"width" flagDescribe:"Static width of the screen, 0(default) means dynamically resize" default:"0"`
	Height              int    `hcl:"height" flagName:"height" flagDescribe:"Static height of the screen, 0(default) means dynamically resize" default:"0"`
	WSOrigin            string `hcl:"ws_origin" flagName:"ws-origin" flagDescribe:"A regular expression that matches origin URLs to be accepted by WebSocket. No cross origin requests are acceptable by default" default:""`
	WSQueryArgs         string `hcl:"ws_query_args" flagName:"ws-query-args" flagDescribe:"Querystring arguments to append to the websocket instantiation" default:""`
	// Seeds the browser's renderer preference; it does not force it. A client
	// that has already chosen (the choice is persisted in the shared tmux UI
	// state) keeps its choice. Default false: the DOM renderer is the correct
	// one for most people because it does native font fallback and WebGL does
	// not — see the renderer block in resources/js/terminal-unit.js. This flag
	// defaulted to true and was read by nothing at all until it was wired to
	// config.js, so flipping the default changes no observed behaviour.
	EnableWebGL bool `hcl:"enable_webgl" flagName:"enable-webgl" flagDescribe:"Default new clients to the WebGL renderer instead of the DOM one (faster, but no system font fallback)" default:"false"`
	Quiet       bool `hcl:"quiet" flagName:"quiet" flagDescribe:"Don't log" default:"false"`

	// AllowInsecureHTTP is the explicit opt-out from the non-loopback guard in
	// Validate: for a listener whose network is secured by something tmuxtogo
	// cannot see (a container published only on the host's loopback, a
	// Tailscale-only interface, a TLS-terminating proxy).
	AllowInsecureHTTP bool `hcl:"allow_insecure_http" flagName:"allow-insecure-http" flagDescribe:"Serve plain HTTP on a non-loopback address (passwords and keystrokes travel unencrypted unless something else encrypts the network)" default:"false"`

	TitleVariables map[string]interface{}
	// LaunchKey is filled from the environment when LauncherAuth is set.
	LaunchKey *launchauth.Key
}

func (options *Options) Validate() error {
	if options.EnableTLSClientAuth && !options.EnableTLS {
		return errors.New("TLS client authentication is enabled, but TLS is not enabled")
	}
	if options.servesPlainHTTPOffLoopback() && !options.AllowInsecureHTTP {
		return fmt.Errorf("refusing to serve plain HTTP on %s: the login and every keystroke would cross the network unencrypted.\n"+
			"  Reach it securely instead: bind loopback (-a 127.0.0.1, the default) and use tmuxtogo-launch or ssh -L,\n"+
			"  or serve HTTPS with --tls --tls-crt FILE --tls-key FILE,\n"+
			"  or, if the network is already encrypted (Tailscale, a loopback-only container publish, a TLS proxy),\n"+
			"  pass --allow-insecure-http", options.Address)
	}
	if options.LauncherAuth && options.LaunchKey == nil {
		return errors.New("--launcher-auth needs the launch key in $" + launchauth.EnvVar)
	}
	return nil
}

// servesPlainHTTPOffLoopback reports a TCP listener without TLS on an address
// other machines can reach. A Unix socket is local by construction.
func (options *Options) servesPlainHTTPOffLoopback() bool {
	return !options.EnableTLS && options.UnixSocket == "" && !isLoopbackAddr(options.Address)
}
