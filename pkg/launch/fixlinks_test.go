package launch

import (
	"bytes"
	"compress/gzip"
	"compress/zlib"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"testing"
)

const fixScreen = "<!doctype html>\n<!-- <head> in a comment -->\n<html lang=en><head data-x='a>b'><title>t</title></head><body>hello</body></html>"

var asScreen = []string{"Sec-Fetch-Dest", "iframe", "Sec-Fetch-Mode", "navigate"}

type fixRig struct {
	t    *testing.T
	m    *ServiceManager
	svcs []Service
	got  chan http.Header
	c    *http.Client
	base string
	open string
}

// newFixRig is a private service "nb" whose remote answers by path.
func newFixRig(t *testing.T) *fixRig {
	g := &fixRig{t: t, got: make(chan http.Header, 64)}
	r := newRemoteSvc(t, func(w http.ResponseWriter, q *http.Request) {
		if q.Method != http.MethodHead {
			g.got <- q.Header.Clone()
		}
		h := w.Header()
		h.Set("Content-Type", "text/html; charset=utf-8")
		h.Set("ETag", `"v1"`)
		body := []byte(fixScreen)
		switch q.URL.Path {
		case "/data.json":
			h.Set("Content-Type", "application/json")
		case "/csp-self":
			h.Set("Content-Security-Policy", "default-src 'self'")
		case "/csp-nonce":
			h.Set("Content-Security-Policy", "default-src 'self'; script-src 'nonce-abc'")
		case "/csp-meta":
			body = []byte(`<html><head><meta http-equiv="Content-Security-Policy" content="script-src &#39;none&#39;"></head><body>x</body></html>`)
		case "/gzip", "/deflate":
			var b bytes.Buffer
			var z io.WriteCloser = gzip.NewWriter(&b)
			if q.URL.Path == "/deflate" {
				z = zlib.NewWriter(&b)
			}
			z.Write(body)
			z.Close()
			h.Set("Content-Encoding", q.URL.Path[1:])
			body = b.Bytes()
		case "/br":
			h.Set("Content-Encoding", "br")
		case "/sized":
			h.Set("Content-Length", strconv.Itoa(len(body)))
		}
		w.Write(body)
	})
	g.svcs = []Service{{Name: "nb", Port: held(t)}}
	g.m = newMgr(t, r, &g.svcs)
	g.m.pageOrigins = []string{"http://127.0.0.1:7000", "http://localhost:7000"}
	list, err := g.m.List(context.Background())
	if err != nil || len(list) != 1 || !list[0].CanFixLinks || list[0].FixLinks != nil {
		t.Fatalf("%+v %v", list, err)
	}
	g.base = "http://" + g.m.Addr("nb")
	g.open = list[0].Open
	g.c = &http.Client{Jar: newJar(t), Transport: &http.Transport{DisableCompression: true},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	g.get(g.open)
	return g
}

func (g *fixRig) set(on bool) {
	g.svcs = []Service{{Name: "nb", Port: g.svcs[0].Port, FixLinks: &on}}
	g.m.Sync(g.svcs)
}

func (g *fixRig) get(url string, hdr ...string) (*http.Response, string) {
	g.t.Helper()
	req, _ := http.NewRequest(http.MethodGet, url, nil)
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := g.c.Do(req)
	if err != nil {
		g.t.Fatal(err)
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		g.t.Fatal(err)
	}
	return resp, string(b)
}

func (g *fixRig) screen(path string, hdr ...string) (*http.Response, string) {
	return g.get(g.base+path, append(append([]string{}, asScreen...), hdr...)...)
}

func (g *fixRig) lastSent() http.Header {
	var h http.Header
	for {
		select {
		case h = <-g.got:
		default:
			return h
		}
	}
}

var wantInjected = strings.Replace(fixScreen, "<head data-x='a>b'>", "<head data-x='a>b'>"+fixLinksTag, 1)

// Item 354b: the script is added to a private service's HTML whether or not Fix links is on; Fix
// links only turns its link-rewriting half on (config links:true). A public service gets nothing.
func TestScriptIsAddedWithFixLinksOffAndLinksStayOff(t *testing.T) {
	g := newFixRig(t)
	for _, on := range []*bool{nil, new(bool)} {
		g.svcs[0].FixLinks = on
		g.m.Sync(g.svcs)
		g.lastSent()
		_, body := g.screen("/")
		if body != wantInjected {
			t.Fatalf("off: not injected: %q", body)
		}
		_, script := g.get(g.base + fixLinksPath)
		if !strings.Contains(script, `"links":false`) || strings.Contains(script, `"links":true`) {
			t.Fatalf("off: link-fixing must be off in the config: %q", script[len(script)-200:])
		}
		if _, body := g.screen("/data.json"); body != fixScreen {
			t.Fatalf("not HTML, changed: %q", body)
		}
	}
	g.set(true)
	if _, script := g.get(g.base + fixLinksPath); !strings.Contains(script, `"links":true`) {
		t.Fatalf("on: links must be on")
	}
}

func TestFixLinksAddsOneTagToHTMLScreensOnly(t *testing.T) {
	g := newFixRig(t)
	g.set(true)
	g.lastSent()
	resp, body := g.screen("/", "Accept-Encoding", "gzip, br", "If-None-Match", `"v1"`, "Range", "bytes=0-3")
	if body != wantInjected {
		t.Fatalf("got %q", body)
	}
	if resp.Header.Get("ETag") != "" || resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("a copy with the script could be kept: %v", resp.Header)
	}
	if h := g.lastSent(); h.Get("Accept-Encoding") != "identity" || h.Get("If-None-Match") != "" || h.Get("Range") != "" {
		t.Fatalf("request: %v", h)
	}
	if resp, body := g.screen("/sized"); body != wantInjected || resp.ContentLength != int64(len(wantInjected)) {
		t.Fatalf("sized: %d %q", resp.ContentLength, body)
	}
	if _, body := g.screen("/data.json"); body != fixScreen {
		t.Fatalf("not HTML, changed: %q", body)
	}
	// A script's own fetch of HTML (a fragment) is not a screen.
	if _, body := g.get(g.base+"/", "Sec-Fetch-Dest", "empty", "Sec-Fetch-Mode", "cors"); body != fixScreen {
		t.Fatalf("fetch changed: %q", body)
	}
	for _, p := range []string{"/gzip", "/deflate"} {
		resp, body := g.screen(p)
		if body != wantInjected || resp.Header.Get("Content-Encoding") != "" {
			t.Fatalf("%s: %q %v", p, body, resp.Header)
		}
	}
	if resp, body := g.screen("/br"); body != fixScreen || resp.Header.Get("Content-Encoding") != "br" {
		t.Fatalf("unknown encoding must pass: %q %v", body, resp.Header)
	}
	g.set(false)
	if _, body := g.screen("/"); body != wantInjected {
		t.Fatalf("Fix links off still carries the snapshot script: %q", body)
	}
}

func TestFixLinksNeverWeakensTheServicePolicy(t *testing.T) {
	g := newFixRig(t)
	g.set(true)
	resp, body := g.screen("/csp-self")
	if body != wantInjected || resp.Header.Get("Content-Security-Policy") != "default-src 'self'" {
		t.Fatalf("self allows it: %q %v", body, resp.Header)
	}
	resp, body = g.screen("/csp-nonce")
	if body != fixScreen || resp.Header.Get("Content-Security-Policy") != "default-src 'self'; script-src 'nonce-abc'" || resp.Header.Get("ETag") == "" {
		t.Fatalf("refusing policy: %q %v", body, resp.Header)
	}
	if _, body = g.screen("/csp-meta"); strings.Contains(body, fixLinksPath) {
		t.Fatalf("meta policy ignored: %q", body)
	}
}

func TestCSPAllowsScript(t *testing.T) {
	for _, c := range []struct {
		csp  string
		want bool
	}{
		{"", true}, {"img-src 'none'", true}, {"default-src 'self'", true}, {"script-src *", true},
		{"script-src http://127.0.0.1:5000", true}, {"default-src 'none'; script-src 'self'", true},
		{"default-src 'none'", false}, {"script-src 'none'", false}, {"script-src 'unsafe-inline'", false},
		{"script-src 'self' 'strict-dynamic' 'nonce-x'", false}, {"script-src 'self'; script-src-elem 'none'", false},
		{"default-src 'self', script-src 'none'", false}, {"sandbox allow-forms", false}, {"script-src https://cdn.example", false},
	} {
		if got := cspAllowsScript([]string{c.csp}, "127.0.0.1:5000"); got != c.want {
			t.Errorf("%q: %v, want %v", c.csp, got, c.want)
		}
	}
}

func TestScanHead(t *testing.T) {
	for _, c := range []struct{ in, before string }{
		{"<!DOCTYPE html><html><head><meta charset=utf-8></head>", "<meta charset=utf-8></head>"},
		{"<!doctype html><title>t</title><p>x", "<title>t</title><p>x"},
		{"<!doctype html><p>x</p>", "<p>x</p>"},
		{"<script>var s='<head>';</script><body>", "<script>var s='<head>';</script><body>"},
		{"plain", "plain"},
		{"<html><HEAD ><script>1</script></HEAD>", "<script>1</script></HEAD>"},
	} {
		at, _, done := scanHead([]byte(c.in), true)
		if !done || c.in[at:] != c.before {
			t.Errorf("%q: at %d (%q) %v", c.in, at, c.in[at:], done)
		}
	}
	if _, _, done := scanHead([]byte("<html><head><meta "), false); done {
		t.Error("a cut head is not done")
	}
	_, p, _ := scanHead([]byte(`<head><script>"</head>"</script><meta http-equiv=content-security-policy content="default-src 'none'">`), true)
	if len(p) != 1 || p[0] != "default-src 'none'" {
		t.Errorf("policies %q", p)
	}
}

// The script's configuration is ports and tmuxtogo's own origins: no token,
// ticket or cookie, in it or in what the front adds.
func TestFixLinksScriptHoldsNoSecret(t *testing.T) {
	g := newFixRig(t)
	g.set(true)
	other := freePort(t)
	g.svcs = append(g.svcs, Service{Name: "web", Port: other})
	g.m.Sync(g.svcs)
	resp, script := g.get(g.base + fixLinksPath)
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/javascript") || strings.Contains(script, "})("+fixLinksPlaceholder) {
		t.Fatalf("script: %d %v", resp.StatusCode, resp.Header)
	}
	i := strings.LastIndex(script, "})(")
	var cfg fixConfig
	if err := json.Unmarshal([]byte(strings.TrimSuffix(strings.TrimSpace(script[i+3:]), ");")), &cfg); err != nil {
		t.Fatal(err)
	}
	local := portOf(t, g.m.Addr("nb"))
	want := []fixPort{{Remote: g.svcs[0].Port, Local: local, Self: true}, {Remote: other, Local: other}}
	if len(cfg.Services) != 2 || cfg.Services[0] != want[0] || cfg.Services[1] != want[1] || len(cfg.Parents) != 2 {
		t.Fatalf("config %+v, want %+v", cfg, want)
	}
	_, page := g.screen("/")
	secrets := []string{testPageToken, g.m.mac("ticket", g.m.Addr("nb")), g.m.mac("cookie", g.m.Addr("nb")),
		g.m.mac("ticket", g.m.Addr("web")), g.m.mac("cookie", g.m.Addr("web")), "ticket=", serviceCookiePrefix}
	for _, s := range secrets {
		if strings.Contains(script, s) || strings.Contains(page, s) {
			t.Fatalf("a secret (%q) reached the service", s)
		}
	}
	// Without the cookie there is no script either.
	if code, _ := httpGet(t, g.base+fixLinksPath); code != 403 {
		t.Fatalf("no cookie: %d", code)
	}
}

// The location answer counts the frame's navigations of any kind, so a frame
// load that moved nothing is one the launcher never saw.
func TestLocationCountsFrameNavigations(t *testing.T) {
	g := newFixRig(t)
	s := &supervisor{frontHandler: g.m.Handler(), launchToken: testPageToken}
	front, _ := startHTTPFront(t, s)
	loads := func() int {
		code, body := httpGet(t, "http://"+front+locationPath+"?name=nb&t="+testPageToken)
		var v struct{ Loads int }
		if code != 200 || json.Unmarshal([]byte(body), &v) != nil {
			t.Fatalf("%d %q", code, body)
		}
		return v.Loads
	}
	n := loads()
	resp, _ := g.screen("/")
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("a frame screen may be shown again unseen: %v", resp.Header)
	}
	g.screen("/data.json")
	g.get(g.base+"/data.json", "Sec-Fetch-Dest", "empty")
	if got := loads(); got != n+2 {
		t.Fatalf("loads %d, want %d", got, n+2)
	}
	g.get(g.base+"/sw.js", "Service-Worker", "script")
	if got := loads(); got != 0 {
		t.Fatalf("with a service worker nothing is claimed: %d", got)
	}
}

// The stored answer survives parsing; the list reports it.
func TestFixLinksSetting(t *testing.T) {
	l, err := ParseServices(`[{"name":"a","port":1,"fixLinks":true},{"name":"b","port":2,"fixLinks":false},{"name":"c","port":3}]`)
	if err != nil || l[0].FixLinks == nil || !*l[0].FixLinks || l[1].FixLinks == nil || *l[1].FixLinks || l[2].FixLinks != nil {
		t.Fatalf("%+v %v", l, err)
	}
	yes := true
	svcs := []Service{{Name: "pub", Port: freePort(t), Public: true, FixLinks: &yes}}
	m := newMgr(t, okRemote(t), &svcs)
	list, _ := m.List(context.Background())
	if len(list) != 1 || list[0].CanFixLinks || list[0].FixLinks == nil {
		t.Fatalf("public: %+v", list)
	}
}

// Item 354b: the served script answers the page's snapshot request, for tmuxtogo's origins only.
func TestFixLinksScriptCarriesTheSnapshotAnswer(t *testing.T) {
	g := newFixRig(t)
	g.set(true)
	_, script := g.get(g.base + fixLinksPath)
	for _, want := range []string{"snapshot-request", "e.source !== w.parent", "cfg.parents", "image/jpeg", "SHOT_GAP = 2000", "pagehide"} {
		if !strings.Contains(script, want) {
			t.Errorf("script lacks %q", want)
		}
	}
	for _, bad := range []string{"'*'", `"*"`, "XMLHttpRequest", "sendBeacon", "WebSocket", "localStorage", "document.cookie"} {
		if strings.Contains(script, bad) {
			t.Errorf("script must not contain %q", bad)
		}
	}
	// Served with Fix links off; absent from non-HTML.
	g.set(false)
	if r, body := g.get(g.base + fixLinksPath); r.StatusCode != 200 || !strings.Contains(body, "snapshot-request") {
		t.Fatalf("off: %d", r.StatusCode)
	}
	if _, body := g.screen("/data.json"); strings.Contains(body, "snapshot") {
		t.Fatalf("%q", body)
	}
}

// The location-only reporter: with Fix links off the injected script still tells the page where it
// is, in "location only" mode. It is added to HTML screens of a private service (never a public
// one), its config says links:false with no other service's port, and its link job (click
// handling) is guarded by that flag, so it never alters a link.
func TestLocationOnlyModeWithFixLinksOff(t *testing.T) {
	g := newFixRig(t)
	g.svcs[0].FixLinks = new(bool)
	g.m.Sync(g.svcs)
	g.lastSent()
	if _, body := g.screen("/"); body != wantInjected {
		t.Fatalf("not injected with Fix links off: %q", body)
	}
	_, script := g.get(g.base + fixLinksPath)
	if !strings.Contains(script, `"links":false`) || !strings.Contains(script, `"services":[]`) {
		t.Fatalf("config must say links:false and name no service: %q", script[len(script)-200:])
	}
	for _, want := range []string{"tmuxtogo: 'location'", "'hashchange'", "'popstate'", "pushState"} {
		if !strings.Contains(script, want) {
			t.Fatalf("script lacks the location report %q", want)
		}
	}
	// Link handling is registered only inside `if (cfg.links)`; the reporter has none.
	i := strings.Index(script, "addEventListener('click'")
	j := strings.LastIndex(script[:i], "if (cfg.links)")
	if i < 0 || j < 0 || strings.Contains(script[j:i], "}") {
		t.Fatalf("the click handler must be guarded by cfg.links")
	}
	if strings.Count(script, "addEventListener('click'")+strings.Count(script, "addEventListener('auxclick'") != 2 {
		t.Fatalf("unexpected click listeners")
	}
}
