package server

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"html/template"
	iofs "io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"regexp"
	"strings"
	"syscall"
	noesctmpl "text/template"
	"time"

	"github.com/gorilla/websocket"

	"tmuxtogo/bindata"
	"tmuxtogo/pkg/homedir"
	"tmuxtogo/pkg/launchauth"
	"tmuxtogo/pkg/randomstring"
	"tmuxtogo/pkg/tmux"
	"tmuxtogo/webtty"
)

// Server provides a webtty HTTP endpoint.
type Server struct {
	factory Factory
	options *Options

	upgrader         *websocket.Upgrader
	indexTemplate    *template.Template
	titleTemplate    *noesctmpl.Template
	manifestTemplate *template.Template

	// Tmux support. The layout controller is created PER CONNECTION in the WS
	// handler (see processWSConn) using that connection's session name, so each
	// browser region reflects/controls only its own current window. These fields
	// hold the detected base session + socket used as the default/primary target.
	tmuxSession string
	tmuxSocket  string

	// captureStore is the ONE server-global window-capture cache, constructed with
	// the tmux socket and shared (by pointer) with every connection's WebTTY. Its
	// window_id dedup is what makes "one capture per window across all grouped
	// sessions / connections" hold. nil when tmux mode is off.
	captureStore *tmux.CaptureStore

	// assets is the build's cached path relative to the URL prefix ("b/<id>/",
	// assets.go); the index names it.
	assets string

	// basicSession is this process's sign-in cookie value under Basic auth
	// (basicCookie in middleware.go): random per start, so a restart signs
	// every browser out of the cookie and back onto Basic once.
	basicSession string
	// cookiePath is the URL prefix the sign-in cookie is scoped to (setupHandlers).
	cookiePath string

	// static is the page's file tree (index, scripts, styles, fonts); nil is the
	// embedded one (bindata/static). Tests give two builds their own trees.
	static iofs.FS
}

// New creates a new instance of Server.
// Server will use the New() of the factory provided to handle each request.
func New(factory Factory, options *Options) (*Server, error) {
	indexData, err := bindata.Fs.ReadFile("static/index.html")
	if err != nil {
		panic("index not found") // must be in bindata
	}
	if options.IndexFile != "" {
		path := homedir.Expand(options.IndexFile)
		indexData, err = os.ReadFile(path)
		if err != nil {
			return nil, fmt.Errorf("failed to read custom index file at `%s`: %w", path, err)
		}
	}
	indexTemplate, err := template.New("index").Parse(string(indexData))
	if err != nil {
		panic("index template parse failed") // must be valid
	}

	manifestData, err := bindata.Fs.ReadFile("static/manifest.json")
	if err != nil {
		panic("manifest not found") // must be in bindata
	}
	manifestTemplate, err := template.New("manifest").Parse(string(manifestData))
	if err != nil {
		panic("manifest template parse failed") // must be valid
	}

	titleTemplate, err := noesctmpl.New("title").Parse(options.TitleFormat)
	if err != nil {
		return nil, fmt.Errorf("failed to parse window title format `%s`: %w", options.TitleFormat, err)
	}

	var originChekcer func(r *http.Request) bool
	if options.WSOrigin != "" {
		matcher, err := regexp.Compile(options.WSOrigin)
		if err != nil {
			return nil, fmt.Errorf("failed to compile regular expression of Websocket Origin: %s: %w", options.WSOrigin, err)
		}
		originChekcer = func(r *http.Request) bool {
			return matcher.MatchString(r.Header.Get("Origin"))
		}
	} else {
		// Default: same origin only. This used to accept every origin on the
		// theory that auth protects the socket — but under --no-auth nothing
		// did, and any page the user visited could open a shell here.
		originChekcer = sameOrigin
	}

	server := &Server{
		factory: factory,
		options: options,

		upgrader:         newUpgrader(originChekcer),
		indexTemplate:    indexTemplate,
		titleTemplate:    titleTemplate,
		manifestTemplate: manifestTemplate,
		basicSession:     newBasicSession(),
	}

	// Detect tmux session + socket from env or command
	server.tmuxSession = server.detectTmuxSession()
	server.tmuxSocket = server.detectTmuxSocket()
	if server.tmuxSession != "" {
		log.Printf("Detected tmux session: %s (socket: %q)", server.tmuxSession, server.tmuxSocket)
		// One capture store per server (not per connection): shared by every
		// WebTTY so a window is captured once regardless of how many sessions
		// or split regions read it.
		server.captureStore = tmux.NewCaptureStore(server.tmuxSocket)
	}

	return server, nil
}

// detectTmuxSocket returns the `tmux -S` socket path the layout controller must
// talk to. TMUXTOGO_SOCKET wins (needed when the command is a wrapper script that
// hides the tmux args, e.g. our host-socket setup); otherwise parse `-S <path>`
// out of the command. Empty => tmux's default socket.
func (server *Server) detectTmuxSocket() string {
	if s := os.Getenv("TMUXTOGO_SOCKET"); s != "" {
		return s
	}
	_, argv := server.factory.Command()
	for i, arg := range argv {
		if arg == "-S" && i+1 < len(argv) {
			return argv[i+1]
		}
	}
	return ""
}

// detectTmuxSession checks if we're running tmux and extracts the session name
func (server *Server) detectTmuxSession() string {
	// TMUXTOGO_SESSION wins so the layout controller starts even when the command
	// is a wrapper script (which hides the `tmux … -s <name>` args).
	if s := os.Getenv("TMUXTOGO_SESSION"); s != "" {
		return s
	}

	cmd, argv := server.factory.Command()

	// Check if command is tmux
	if !strings.HasSuffix(cmd, "tmux") && cmd != "tmux" {
		return ""
	}

	// Parse argv to find session name
	// Common patterns:
	// tmux new-session -A -s <name>
	// tmux attach -t <name>
	// tmux attach-session -t <name>
	for i, arg := range argv {
		if (arg == "-s" || arg == "-t") && i+1 < len(argv) {
			return argv[i+1]
		}
	}

	// Default session name if not specified
	return "0"
}

// Run starts the main process of the Server.
// The cancelation of ctx will shutdown the server immediately with aborting
// existing connections. Use WithGracefullContext() to support gracefull shutdown.
func (server *Server) Run(ctx context.Context, options ...RunOption) error {
	cctx, cancel := context.WithCancel(ctx)
	opts := &RunOptions{gracefullCtx: context.Background()}
	for _, opt := range options {
		opt(opts)
	}

	// Layout controllers are created per-connection in the WS handler (each
	// targeting that connection's grouped/shared session); nothing to start here.
	if server.tmuxSession != "" {
		log.Printf("Tmux mode enabled; base session %q, per-connection controllers", server.tmuxSession)
	}

	counter := newCounter(time.Duration(server.options.Timeout) * time.Second)

	path := server.options.Path
	if server.options.EnableRandomUrl {
		path = "/" + randomstring.Generate(server.options.RandomUrlLength) + "/"
	}
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	if !strings.HasSuffix(path, "/") {
		path = path + "/"
	}
	handlers := server.setupHandlers(cctx, cancel, path, counter)
	srv, err := server.setupHTTPServer(handlers)
	if err != nil {
		return fmt.Errorf("failed to setup an HTTP server: %w", err)
	}

	if server.options.PermitWrite {
		log.Printf("Permitting clients to write input to the PTY.")
	}
	if server.options.Once {
		log.Printf("Once option is provided, accepting only one client")
	}

	if server.options.Port == "0" {
		log.Printf("Port number configured to `0`, choosing a random port")
	}
	listener, err := server.listen()
	if err != nil {
		return err
	}
	if server.options.UnixSocket != "" {
		defer os.Remove(server.options.UnixSocket)
	}

	scheme := "http"
	if server.options.EnableTLS {
		scheme = "https"
	}
	host, port, _ := net.SplitHostPort(listener.Addr().String())
	if server.options.UnixSocket != "" {
		log.Printf("HTTP server is listening on Unix socket %s", server.options.UnixSocket)
	} else if path == "/" || server.options.LauncherAuth {
		log.Printf("HTTP server is listening at: %s", scheme+"://"+net.JoinHostPort(host, port)+path)
	} else {
		// The full URL would put the secret path in the log; see wrapLogger.
		log.Printf("HTTP server is listening at: %s", scheme+"://"+net.JoinHostPort(host, port)+"/<url-path>/")
	}
	if server.options.servesPlainHTTPOffLoopback() {
		log.Printf("WARNING: --allow-insecure-http: serving plain HTTP on %s; the login and keystrokes are unencrypted unless the network itself is", server.options.Address)
	}
	if server.options.UnixSocket == "" && server.options.Address == "0.0.0.0" {
		for _, address := range listAddresses() {
			log.Printf("Alternative URL: %s", scheme+"://"+net.JoinHostPort(address, port)+path)
		}
	}

	srvErr := make(chan error, 1)
	go func() {
		if server.options.EnableTLS {
			crtFile := homedir.Expand(server.options.TLSCrtFile)
			keyFile := homedir.Expand(server.options.TLSKeyFile)
			log.Printf("TLS crt file: " + crtFile)
			log.Printf("TLS key file: " + keyFile)

			err = srv.ServeTLS(listener, crtFile, keyFile)
		} else {
			err = srv.Serve(listener)
		}
		if err != nil {
			srvErr <- err
		}
	}()

	go func() {
		select {
		case <-opts.gracefullCtx.Done():
			srv.Shutdown(context.Background())
		case <-cctx.Done():
		}
	}()

	select {
	case err = <-srvErr:
		if err == http.ErrServerClosed { // by gracefull ctx
			err = nil
		} else {
			cancel()
		}
	case <-cctx.Done():
		srv.Close()
		err = cctx.Err()
	}

	conn := counter.count()
	if conn > 0 {
		log.Printf("Waiting for %d connections to be closed", conn)
	}
	counter.wait()

	return err
}

func (server *Server) setupHandlers(ctx context.Context, cancel context.CancelFunc, pathPrefix string, counter *counter) http.Handler {
	server.cookiePath = pathPrefix
	fs := server.static
	if fs == nil {
		sub, err := iofs.Sub(bindata.Fs, "static")
		if err != nil {
			log.Fatalf("failed to open static/ subdirectory of embedded filesystem: %v", err)
		}
		fs = sub
	}
	// The embedded assets change on every rebuild but embed.FS has zero modtimes,
	// so http.FileServer sends no Last-Modified/ETag/Cache-Control — browsers then
	// cache the JS heuristically and serve a STALE bundle after a rebuild (the
	// "I rebuilt but still see the old UI" trap). Force revalidation so a fresh
	// container's assets always load.
	staticFileHandler := noStore(http.FileServer(http.FS(fs)))
	// The same files under the build's own path, cached for good (assets.go).
	if id, err := assetBuildID(fs); err != nil {
		log.Printf("Warning: no cached asset path (%v); the page loads its files uncached", err)
	} else {
		server.assets = assetsRoute + id + "/"
	}

	var siteMux = http.NewServeMux()
	siteMux.HandleFunc(pathPrefix, server.handleIndex)
	siteMux.Handle(pathPrefix+"js/", http.StripPrefix(pathPrefix, staticFileHandler))
	siteMux.Handle(pathPrefix+"favicon.ico", http.StripPrefix(pathPrefix, staticFileHandler))
	siteMux.Handle(pathPrefix+"icon.svg", http.StripPrefix(pathPrefix, staticFileHandler))
	siteMux.Handle(pathPrefix+"css/", http.StripPrefix(pathPrefix, staticFileHandler))
	// The bundled libraries (resources/vendor, built by scripts/vendor-libs.sh): the
	// import map and the xterm stylesheet links point here instead of at a CDN.
	siteMux.Handle(pathPrefix+"vendor/", http.StripPrefix(pathPrefix, staticFileHandler))
	siteMux.Handle(pathPrefix+"icon_192.png", http.StripPrefix(pathPrefix, staticFileHandler))
	if server.assets != "" {
		siteMux.Handle(pathPrefix+server.assets, http.StripPrefix(pathPrefix+server.assets, immutableAssets(http.FileServer(http.FS(fs)))))
	}
	// Another build's path (a page from before an upgrade, or a cached link) is not
	// found: never this build's files under an old name, nor the index in their place.
	siteMux.Handle(pathPrefix+assetsRoute, http.NotFoundHandler())
	// The bundled terminal face (resources/fonts). Unlike the JS these may be
	// cached: a stale copy of a font is harmless, and re-fetching it on every page
	// load would hold up the first paint (the page waits for it — tmuxtogo.js).
	siteMux.Handle(pathPrefix+"fonts/", http.StripPrefix(pathPrefix, fontFiles(http.FileServer(http.FS(fs)))))

	siteMux.HandleFunc(pathPrefix+"manifest.json", server.handleManifest)
	siteMux.HandleFunc(pathPrefix+"auth_token.js", server.handleAuthToken)
	siteMux.HandleFunc(pathPrefix+"config.js", server.handleConfig)

	// File transfer between the browser's machine and the machine tmux runs on
	// (see server/handler_transfer.go). Registered HERE, on siteMux, so they
	// inherit the Basic auth wrapped around it below — the websocket mux does its
	// own token check and would leave these two open.
	siteMux.HandleFunc(pathPrefix+"transfer/download", server.handleTransferDownload)
	siteMux.HandleFunc(pathPrefix+"transfer/upload", server.handleTransferUpload)
	// Image paste (server/handler_pasteimage.go): the clipboard image becomes a
	// file on the machine tmux runs on, and its path is what gets pasted.
	siteMux.HandleFunc(pathPrefix+"paste/image", server.handlePasteImage)

	siteHandler := http.Handler(siteMux)

	wsHandler := http.Handler(server.generateHandleWS(ctx, cancel, counter))

	switch {
	case server.options.LauncherAuth:
		log.Printf("Using launcher sign-in (one-time token, then a session cookie)")
		siteHandler = server.wrapSessionAuth(siteHandler)
		// The WebSocket mux below bypasses siteHandler, so it needs the same
		// guard of its own — before the upgrade, so a refused client gets a
		// plain 401 rather than a socket.
		wsHandler = server.wrapSessionAuth(wsHandler)
		// The one route that must work without a session.
		withLogin := http.NewServeMux()
		withLogin.Handle("/", siteHandler)
		withLogin.HandleFunc(pathPrefix+loginPath, server.handleLogin(pathPrefix, launchauth.NewRedeemer(*server.options.LaunchKey)))
		siteHandler = withLogin
	case server.options.EnableBasicAuth:
		log.Printf("Using Basic Authentication")
		siteHandler = server.wrapBasicAuth(siteHandler, server.options.Credential)
	}

	withGz := gzipHandler(server.wrapHeaders(siteHandler))
	// Under --launcher-auth the path is the target's name, not a secret, and
	// is worth seeing in the log.
	logPrefix := pathPrefix
	if server.options.LauncherAuth {
		logPrefix = "/"
	}
	siteHandler = server.wrapLogger(withGz, logPrefix)

	wsMux := http.NewServeMux()
	wsMux.Handle("/", siteHandler)
	wsMux.Handle(pathPrefix+"ws", wsHandler)

	// Outermost, so it covers the WebSocket and the login too.
	return server.wrapHostCheck(wsMux)
}

func (server *Server) setupHTTPServer(handler http.Handler) (*http.Server, error) {
	srv := &http.Server{
		Handler: handler,
	}

	if server.options.EnableTLSClientAuth {
		tlsConfig, err := server.tlsConfig()
		if err != nil {
			return nil, fmt.Errorf("failed to setup TLS configuration: %w", err)
		}
		srv.TLSConfig = tlsConfig
	}

	return srv, nil
}

func (server *Server) tlsConfig() (*tls.Config, error) {
	caFile := homedir.Expand(server.options.TLSCACrtFile)
	caCert, err := os.ReadFile(caFile)
	if err != nil {
		return nil, errors.New("could not open CA crt file " + caFile)
	}
	caCertPool := x509.NewCertPool()
	if !caCertPool.AppendCertsFromPEM(caCert) {
		return nil, errors.New("could not parse CA crt file data in " + caFile)
	}
	tlsConfig := &tls.Config{
		ClientCAs:  caCertPool,
		ClientAuth: tls.RequireAndVerifyClientCert,
	}
	return tlsConfig, nil
}

// listen opens the TCP address and port, or the Unix socket.
//
// The socket is how tmuxtogo-launch runs it on a remote target: the SSH tunnel
// forwards to the socket file, so only its owner — through SSH — can reach it,
// where a loopback TCP port would be open to every local user on the box. It is
// created 0600 (under umask 077), and a stale file left by a killed tmuxtogo is
// replaced only when nothing answers on it: a live one yields "address already
// in use", the error the launcher's port-collision handling recognises.
func (server *Server) listen() (net.Listener, error) {
	sock := server.options.UnixSocket
	if sock == "" {
		hostPort := net.JoinHostPort(server.options.Address, server.options.Port)
		l, err := net.Listen("tcp", hostPort)
		if err != nil {
			return nil, fmt.Errorf("failed to listen at `%s`: %w", hostPort, err)
		}
		return l, nil
	}
	if fi, err := os.Lstat(sock); err == nil {
		if fi.Mode()&os.ModeSocket == 0 {
			return nil, fmt.Errorf("failed to listen on `%s`: it exists and is not a socket", sock)
		}
		if c, err := net.DialTimeout("unix", sock, time.Second); err == nil {
			c.Close()
			return nil, fmt.Errorf("failed to listen on `%s`: address already in use", sock)
		}
		os.Remove(sock)
	}
	old := syscall.Umask(0o077)
	l, err := net.Listen("unix", sock)
	syscall.Umask(old)
	if err != nil {
		return nil, fmt.Errorf("failed to listen on `%s`: %w", sock, err)
	}
	if err := os.Chmod(sock, 0o600); err != nil {
		l.Close()
		return nil, fmt.Errorf("failed to restrict `%s`: %w", sock, err)
	}
	return l, nil
}

// newUpgrader is the terminal socket's upgrader.
func newUpgrader(checkOrigin func(*http.Request) bool) *websocket.Upgrader {
	return &websocket.Upgrader{
		ReadBufferSize:  1024,
		WriteBufferSize: 1024,
		Subprotocols:    webtty.Protocols,
		CheckOrigin:     checkOrigin,
		// permessage-deflate (RFC 7692), when the browser offers it (every
		// current one does, WKWebView included). A layout is tens of KB of
		// JSON that deflates about 14 times; on a phone's cellular link it
		// was the first layout's whole wait. Only large messages are
		// compressed (wsWrapper.Write); gorilla negotiates no context
		// takeover, so each message is a stream of its own.
		EnableCompression: true,
	}
}
