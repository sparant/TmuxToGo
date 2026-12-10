package server

import (
	"context"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"tmuxtogo/bindata"
)

// The libraries the interface loads are bundled in static/vendor. A file there
// that the server does not route comes back as the index page (or a 404), which
// blanks the whole UI at import time; so every file must be served, under any
// base path, with its own type.
func TestEveryVendoredLibraryIsServed(t *testing.T) {
	s := &Server{options: &Options{Address: "127.0.0.1"}}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	h := s.setupHandlers(ctx, cancel, "/box/", newCounter(0))

	static, err := fs.Sub(bindata.Fs, "static")
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	err = fs.WalkDir(static, "vendor", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		n++
		r := httptest.NewRequest(http.MethodGet, "/box/"+p, nil)
		r.Host = "127.0.0.1:4000"
		w := httptest.NewRecorder()
		func() {
			// A path with no route falls through to the index handler, which this bare
			// server cannot render: that is a failure of the route, not a crash.
			defer func() {
				if e := recover(); e != nil {
					t.Errorf("GET %s fell through to the index page handler: %v", p, e)
				}
			}()
			h.ServeHTTP(w, r)
		}()
		if w.Code != http.StatusOK {
			t.Errorf("GET %s: %d, want 200", p, w.Code)
		}
		if ct := w.Header().Get("Content-Type"); strings.HasPrefix(ct, "text/html") {
			t.Errorf("GET %s answered with the index page (%s)", p, ct)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if n < 8 {
		t.Errorf("only %d vendored files embedded", n)
	}
}
