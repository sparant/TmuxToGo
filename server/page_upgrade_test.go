package server

import (
	"context"
	"html/template"
	"net/http"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
	noesctmpl "text/template"

	"tmuxtogo/bindata"
)

// The real index template over a page tree of our own: the build as the server
// embeds it, with one module whose text names its version.
func buildTree(t *testing.T, module string) fstest.MapFS {
	t.Helper()
	idx, err := bindata.Fs.ReadFile("static/index.html")
	if err != nil {
		t.Fatal(err)
	}
	return fstest.MapFS{
		"index.html":       {Data: idx},
		"js/tmuxtogo.js":   {Data: []byte(module)},
		"vendor/xterm.css": {Data: []byte("/* css */")},
	}
}

func upgradeServer(t *testing.T, tree fstest.MapFS, commit string) http.Handler {
	t.Helper()
	old := BuildCommit
	BuildCommit = commit
	t.Cleanup(func() { BuildCommit = old })
	s := &Server{
		options:       &Options{Address: "127.0.0.1", Port: "4000", EnableBasicAuth: true, Credential: "u:p"},
		indexTemplate: template.Must(template.New("index").Parse(string(tree["index.html"].Data))),
		titleTemplate: noesctmpl.Must(noesctmpl.New("title").Parse("t")),
		basicSession:  newBasicSession(),
		static:        tree,
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	return s.setupHandlers(ctx, cancel, "/", newCounter(0))
}

var moduleSrc = regexp.MustCompile(`<script type="module" src="\./(b/[0-9a-f]{12}/)js/tmuxtogo\.js"></script>`)

// A server upgrade (v1.0.19, then the next release with other page code) never runs
// the old code: the browser kept v1.0.19's files for good under v1.0.19's build path,
// the new index names another path, and the new server answers the old path with
// 404, never with old or new files under the old name. The index itself is never
// cached and carries the new build's config inline (no config.js fetched before the
// code runs), so the page that loads is the new one throughout.
func TestAServerUpgradeNeverRunsTheOldPageCode(t *testing.T) {
	auth := func(r *http.Request) { r.SetBasicAuth("u", "p") }
	v19 := upgradeServer(t, buildTree(t, "export const version = 'v1.0.19';"), "b6e8b8fe")
	i19 := get(v19, "/", auth)
	m19 := moduleSrc.FindStringSubmatch(i19.Body.String())
	if i19.Code != 200 || m19 == nil {
		t.Fatalf("v1.0.19 index: %d, module path %v", i19.Code, m19)
	}
	if f := get(v19, "/"+m19[1]+"js/tmuxtogo.js", auth); !strings.Contains(f.Body.String(), "v1.0.19") || !strings.Contains(f.Header().Get("Cache-Control"), "immutable") {
		t.Fatalf("v1.0.19 module: %q %q", f.Body.String(), f.Header().Get("Cache-Control"))
	}

	next := upgradeServer(t, buildTree(t, "export const version = 'next';"), "c0ffee12")
	in := get(next, "/", auth)
	if cc := in.Header().Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Fatalf("the index may be cached (%q): a browser could keep naming the old build", cc)
	}
	mn := moduleSrc.FindStringSubmatch(in.Body.String())
	if mn == nil || mn[1] == m19[1] {
		t.Fatalf("the next release's index names %v, v1.0.19's was %s: a browser would run the cached old module", mn, m19[1])
	}
	if f := get(next, "/"+mn[1]+"js/tmuxtogo.js", auth); !strings.Contains(f.Body.String(), "'next'") {
		t.Fatalf("next module: %q", f.Body.String())
	}
	if !strings.Contains(in.Body.String(), "var tmuxtogo_build = 'c0ffee12';") || strings.Contains(in.Body.String(), "b6e8b8fe") {
		t.Errorf("the next index does not carry its own build inline")
	}
	for _, p := range []string{"/" + m19[1] + "js/tmuxtogo.js", "/" + m19[1] + "vendor/xterm.css"} {
		w := get(next, p, auth)
		if w.Code != http.StatusNotFound || strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
			t.Errorf("the next server answers the old build's %s with %d %q, want a plain 404", p, w.Code, w.Header().Get("Cache-Control"))
		}
	}
}

// The index carries config.js and auth_token.js inline, so the page's code needs no
// fetch of its own before it runs; the files are still served, with the same text,
// for a custom index that names them. A value that could end the string or the
// <script> element is escaped.
func TestTheIndexCarriesTheConfigInline(t *testing.T) {
	s, h := pageServer(t, false)
	s.options.Credential = `u:p'</script><b>`
	page := get(h, "/box/", nil).Body.String()
	if strings.Contains(page, `src="./config.js"`) || strings.Contains(page, `src="./auth_token.js"`) {
		t.Fatal("the index still fetches config.js or auth_token.js before the code runs")
	}
	for _, f := range []string{"/box/config.js", "/box/auth_token.js"} {
		body := strings.TrimSpace(get(h, f, nil).Body.String())
		if body == "" || !strings.Contains(page, body) {
			t.Errorf("%s (%q) is not in the index as served", f, body)
		}
	}
	if !strings.Contains(page, "var tmuxtogo_launch_token = '';") || !strings.Contains(page, "var tmuxtogo_instance = ") {
		t.Errorf("config lines missing from the index")
	}
	if strings.Contains(page, `'</script>`) || strings.Count(page, "</script>") != strings.Count(page, "<script") {
		t.Errorf("a credential ended the inline script")
	}
	if !strings.Contains(page, `var gotty_auth_token = 'u:p\'\u003c/script\u003e\u003cb\u003e';`) {
		t.Errorf("credential not quoted: %s", regexp.MustCompile(`var gotty_auth_token = [^\n]*`).FindString(page))
	}
}
