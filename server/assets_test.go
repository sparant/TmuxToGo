package server

import (
	"context"
	"encoding/json"
	"html/template"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
	noesctmpl "text/template"

	"tmuxtogo/bindata"
	"tmuxtogo/pkg/launchauth"
)

// pageServer is a server with the real index template, as New makes it.
func pageServer(t *testing.T, basic bool) (*Server, http.Handler) {
	t.Helper()
	idx, err := bindata.Fs.ReadFile("static/index.html")
	if err != nil {
		t.Fatal(err)
	}
	s := &Server{
		options:       &Options{Address: "127.0.0.1", EnableBasicAuth: basic, Credential: "u:p"},
		indexTemplate: template.Must(template.New("index").Parse(string(idx))),
		titleTemplate: noesctmpl.Must(noesctmpl.New("title").Parse("t")),
		basicSession:  newBasicSession(),
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	return s, s.setupHandlers(ctx, cancel, "/box/", newCounter(0))
}

func get(h http.Handler, path string, set func(*http.Request)) *httptest.ResponseRecorder {
	r := httptest.NewRequest(http.MethodGet, path, nil)
	r.Host = "127.0.0.1:4000"
	if set != nil {
		set(r)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

// Any change to any embedded file is a new build id; the same files, the same id.
func TestTheBuildIDFollowsEveryFile(t *testing.T) {
	a := fstest.MapFS{"js/a.js": {Data: []byte("1")}, "vendor/b.js": {Data: []byte("2")}}
	b := fstest.MapFS{"js/a.js": {Data: []byte("1")}, "vendor/b.js": {Data: []byte("3")}}
	c := fstest.MapFS{"js/a.js": {Data: []byte("1")}, "vendor/c.js": {Data: []byte("2")}}
	ia, _ := assetBuildID(a)
	ia2, _ := assetBuildID(fstest.MapFS{"vendor/b.js": {Data: []byte("2")}, "js/a.js": {Data: []byte("1")}})
	ib, _ := assetBuildID(b)
	ic, _ := assetBuildID(c)
	if ia == "" || ia != ia2 {
		t.Fatalf("same files, ids %q %q", ia, ia2)
	}
	if ia == ib || ia == ic {
		t.Fatalf("a changed or renamed file kept the id: %q %q %q", ia, ib, ic)
	}
}

// The index names the build's path for every script, style, library and font, and
// everything under that path is served and cached for good; the index itself never is.
func TestTheIndexLoadsEveryFileFromTheCachedBuildPath(t *testing.T) {
	s, h := pageServer(t, false)
	if !regexp.MustCompile(`^b/[0-9a-f]{12}/$`).MatchString(s.assets) {
		t.Fatalf("assets path %q", s.assets)
	}
	w := get(h, "/box/", nil)
	if w.Code != 200 {
		t.Fatalf("index: %d", w.Code)
	}
	if cc := w.Header().Get("Cache-Control"); !strings.Contains(cc, "no-store") {
		t.Errorf("the index must never be cached: %q", cc)
	}
	page := w.Body.String()
	pre := "./" + s.assets
	for _, want := range []string{pre + "js/tmuxtogo.js", pre + "vendor/xterm.css", pre + "vendor/tailwind.css", pre + "fonts/monaspace-argon-latin-400-normal.woff2"} {
		if !strings.Contains(page, want) {
			t.Errorf("the index does not load %s", want)
		}
	}
	if strings.Contains(page, `"./vendor/`) || strings.Contains(page, `src="./js/`) || strings.Contains(page, `url(fonts/`) {
		t.Errorf("the index still loads a file from an uncached path")
	}
	// Code that imports a page module by name (the verify drivers) reads the same path.
	m0 := regexp.MustCompile(`window\.TTG_ASSETS = ("[^"]*");`).FindStringSubmatch(page)
	var named string
	if m0 == nil || json.Unmarshal([]byte(m0[1]), &named) != nil || named != pre {
		t.Errorf("the index does not name its asset path %q for module imports: %v", pre, m0)
	}
	// The import map is still JSON, with every library under the build's path.
	m := regexp.MustCompile(`(?s)<script type="importmap">(.*?)</script>`).FindStringSubmatch(page)
	if m == nil {
		t.Fatal("no import map")
	}
	var im struct{ Imports map[string]string }
	if err := json.Unmarshal([]byte(m[1]), &im); err != nil {
		t.Fatalf("the import map is not JSON after rendering: %v\n%s", err, m[1])
	}
	if len(im.Imports) < 6 {
		t.Fatalf("import map: %v", im.Imports)
	}
	for k, v := range im.Imports {
		if !strings.HasPrefix(v, pre+"vendor/") {
			t.Errorf("import %s -> %s, not under %s", k, v, pre)
		}
		f := get(h, "/box/"+strings.TrimPrefix(v, "./"), nil)
		if f.Code != 200 || !strings.Contains(f.Header().Get("Cache-Control"), "immutable") {
			t.Errorf("GET %s: %d %q, want 200 immutable", v, f.Code, f.Header().Get("Cache-Control"))
		}
	}
	for _, p := range []string{"js/tmuxtogo.js", "js/terminal-unit.js", "vendor/xterm.css", "fonts/monaspace-argon-latin-400-normal.woff2"} {
		f := get(h, "/box/"+s.assets+p, nil)
		if f.Code != 200 || !strings.Contains(f.Header().Get("Cache-Control"), "immutable") {
			t.Errorf("GET %s: %d %q", p, f.Code, f.Header().Get("Cache-Control"))
		}
		if strings.HasPrefix(f.Header().Get("Content-Type"), "text/html") {
			t.Errorf("GET %s answered with the index page", p)
		}
	}
	if ct := get(h, "/box/"+s.assets+"fonts/monaspace-argon-latin-400-normal.woff2", nil).Header().Get("Content-Type"); ct != "font/woff2" {
		t.Errorf("font type %q", ct)
	}
	// The old paths still work, revalidated (a custom index file names them).
	if f := get(h, "/box/js/tmuxtogo.js", nil); f.Code != 200 || !strings.Contains(f.Header().Get("Cache-Control"), "no-store") {
		t.Errorf("plain js/ path: %d %q", f.Code, f.Header().Get("Cache-Control"))
	}
}

// One Basic answer, then the cookie alone admits the next requests (no challenge
// round trip each); a wrong or another server's cookie does not.
func TestBasicSignInHandsOutACookieThatAdmitsLaterRequests(t *testing.T) {
	s, h := pageServer(t, true)
	asset := "/box/" + s.assets + "js/tmuxtogo.js"
	if w := get(h, asset, nil); w.Code != http.StatusUnauthorized {
		t.Fatalf("no credentials: %d, want 401", w.Code)
	}
	w := get(h, asset, func(r *http.Request) { r.SetBasicAuth("u", "p") })
	if w.Code != 200 {
		t.Fatalf("Basic: %d", w.Code)
	}
	var ck *http.Cookie
	for _, c := range w.Result().Cookies() {
		if strings.HasPrefix(c.Name, "tmuxtogo_") {
			ck = c
		}
	}
	if ck == nil {
		t.Fatal("no sign-in cookie after a Basic answer")
	}
	// The session cookie's shape: the service proxy never hands it to a service.
	if !launchauth.IsCookieName(ck.Name) {
		t.Errorf("cookie %q does not have the shape the service proxy drops", ck.Name)
	}
	if !ck.HttpOnly || ck.SameSite != http.SameSiteStrictMode || ck.Path != "/box/" {
		t.Errorf("cookie attributes: %+v", ck)
	}
	if w := get(h, asset, func(r *http.Request) { r.AddCookie(ck) }); w.Code != 200 {
		t.Errorf("the cookie alone: %d, want 200", w.Code)
	}
	if w := get(h, "/box/", func(r *http.Request) { r.AddCookie(ck) }); w.Code != 200 {
		t.Errorf("the index with the cookie: %d", w.Code)
	}
	bad := &http.Cookie{Name: ck.Name, Value: strings.Repeat("0", len(ck.Value))}
	if w := get(h, asset, func(r *http.Request) { r.AddCookie(bad) }); w.Code != http.StatusUnauthorized {
		t.Errorf("a wrong cookie: %d, want 401", w.Code)
	}
	other, oh := pageServer(t, true)
	if other.basicCookieName() == s.basicCookieName() {
		t.Errorf("two servers share a cookie name")
	}
	if w := get(oh, "/box/"+other.assets+"js/tmuxtogo.js", func(r *http.Request) { r.AddCookie(ck) }); w.Code != http.StatusUnauthorized {
		t.Errorf("another server's cookie: %d, want 401", w.Code)
	}
	if w := get(h, asset, func(r *http.Request) { r.SetBasicAuth("u", "wrong") }); w.Code != http.StatusUnauthorized {
		t.Errorf("a wrong password: %d", w.Code)
	}
}
