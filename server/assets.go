package server

// The page's scripts, styles, vendored libraries and fonts are served a second
// time under a path named for the build (`b/<id>/`, id = a hash of every
// embedded file), and those copies are cached for good: a new build has a new
// id, so a stale copy can never be served for it. The index (never cached)
// names the build's path, so a reconnect loads the page's ~200 modules from the
// browser's cache instead of over the network: on a phone through an SSH
// tunnel on cellular that load was 8.4 s of a 15 s connect (2026-12-20).
//
// The plain paths (js/, vendor/, ...) stay as they were, revalidated on every
// load, for a custom index file that names them.

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"sort"
	"strings"
)

// assetsRoute is the build path's first segment, relative to the URL prefix.
const assetsRoute = "b/"

// assetBuildID hashes every file of fsys (path and content, in a fixed order):
// any change to any embedded file gives a new id.
func assetBuildID(fsys fs.FS) (string, error) {
	var paths []string
	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() {
			paths = append(paths, p)
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	sort.Strings(paths)
	h := sha256.New()
	for _, p := range paths {
		b, err := fs.ReadFile(fsys, p)
		if err != nil {
			return "", err
		}
		h.Write([]byte(p))
		h.Write([]byte{0})
		h.Write(b)
		h.Write([]byte{0})
	}
	return hex.EncodeToString(h.Sum(nil))[:12], nil
}

// immutableAssets serves the build's files for good (the path changes with the
// build), with the font types Go's MIME table lacks (as fontFiles does).
func immutableAssets(handler http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		if strings.HasSuffix(r.URL.Path, ".woff2") {
			w.Header().Set("Content-Type", "font/woff2")
		} else if strings.HasSuffix(r.URL.Path, ".txt") {
			w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		}
		handler.ServeHTTP(w, r)
	})
}
