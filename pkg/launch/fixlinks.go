package launch

// Fix links (item 298 step 2) and the snapshot answer (item 354b): the front
// end of every private service adds one script tag to each HTML screen it loads
// and serves the script (fixlinks.js) from the service's own origin. The script's
// snapshot half is passive and always there; its link-rewriting half runs only
// while the person has Fix links on for the service (`fixLinks` in the services
// list; off by default).
//
// The service's security policy is never changed: when its Content-Security-
// Policy (a header, or a <meta> in the head) would refuse the script, the
// screen passes without it. The script's configuration is port numbers and
// tmuxtogo's own origins: no token, ticket or cookie. The script also draws the
// page as a small picture (item 354b) when tmuxtogo's frame asks or the page is
// hidden: it reads the page's content for that, sends it only to tmuxtogo's
// origins, and makes no request but same-origin cache reads (see SECURITY.md).

import (
	"bytes"
	"compress/gzip"
	"compress/zlib"
	_ "embed"
	"encoding/json"
	"html"
	"io"
	"mime"
	"net"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
)

//go:embed fixlinks.js
var fixLinksScript string

const (
	// fixLinksPath is reserved on every private service's origin.
	fixLinksPath        = "/__tmuxtogo/fix-links.js"
	fixLinksTag         = `<script src="` + fixLinksPath + `"></script>`
	fixLinksPlaceholder = "__TMUXTOGO_FIX_CONFIG__"
	// maxHTMLHead bounds how much of a screen is held to find its head; a
	// longer head passes without the script.
	maxHTMLHead = 256 << 10
)

type fixPort struct {
	Remote int  `json:"r"`
	Local  int  `json:"l"`
	Self   bool `json:"self,omitempty"`
	Open   bool `json:"open,omitempty"` // a public service: a plain forward
}

type fixConfig struct {
	// Links says Fix links is on for this service: the link-rewriting half of the script
	// runs only then. The snapshot half (item 354b) runs for every private service.
	Links    bool      `json:"links"`
	Services []fixPort `json:"services"`
	Parents  []string  `json:"parents"`
}

// fixOn says whether f's service has Fix links on now.
func (m *ServiceManager) fixOn(f *serviceForward) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return !f.public && f.svc.FixLinks != nil && *f.svc.FixLinks
}

// injectOn says whether f's service gets the script at all: every private
// service does (item 354b: it answers the page's snapshot request, passively);
// Fix links only decides whether its link-rewriting half runs.
func (m *ServiceManager) injectOn(f *serviceForward) bool { return !f.public }

// fixScript is the script as f's service gets it: every configured service's
// remote and local port, f's own marked.
func (m *ServiceManager) fixScript(f *serviceForward) string {
	links := m.fixOn(f)
	m.mu.Lock()
	cfg := fixConfig{Links: links, Services: []fixPort{}, Parents: append([]string{}, m.pageOrigins...)}
	names := make([]string, 0, len(m.fwd))
	for n := range m.fwd {
		names = append(names, n)
	}
	sort.Strings(names)
	for _, n := range names {
		g := m.fwd[n]
		_, p, err := net.SplitHostPort(g.addr)
		local, err2 := strconv.Atoi(p)
		if err != nil || err2 != nil {
			continue
		}
		cfg.Services = append(cfg.Services, fixPort{Remote: g.port, Local: local, Self: g == f, Open: g.public})
	}
	m.mu.Unlock()
	if !links {
		cfg.Services = []fixPort{} // nothing to rewrite: the other services' ports stay unsaid
	}
	b, _ := json.Marshal(cfg)
	return strings.Replace(fixLinksScript, "})("+fixLinksPlaceholder+");", "})("+string(b)+");", 1)
}

func (m *ServiceManager) serveFixScript(w http.ResponseWriter, f *serviceForward) {
	w.Header().Set("Cache-Control", "no-store")
	if !m.injectOn(f) {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	io.WriteString(w, m.fixScript(f))
}

// isScreenRequest says whether req asks for a screen (a document), not a
// subresource or a script's own fetch. Without fetch metadata (an older web
// view), one that accepts HTML.
func isScreenRequest(req *http.Request) bool {
	if (req.Method != http.MethodGet && req.Method != http.MethodPost) || isUpgrade(req) {
		return false
	}
	switch req.Header.Get("Sec-Fetch-Dest") {
	case "iframe", "document", "frame":
		return true
	case "":
		return strings.Contains(req.Header.Get("Accept"), "text/html")
	}
	return false
}

// askPlain changes a screen request so that the answer can take the script: not
// compressed, whole, and not "unchanged" from a copy without it.
func askPlain(h http.Header) {
	h.Set("Accept-Encoding", "identity")
	for _, k := range []string{"Range", "If-Range", "If-None-Match", "If-Modified-Since"} {
		h.Del(k)
	}
}

// cspAllowsScript says whether every policy in values lets a screen on host
// (127.0.0.1:<port>) load a script from its own origin. Anything it cannot
// tell counts as refused.
func cspAllowsScript(values []string, host string) bool {
	for _, v := range values {
		for _, policy := range strings.Split(v, ",") {
			dirs := map[string][]string{}
			for _, d := range strings.Split(policy, ";") {
				f := strings.Fields(strings.ToLower(d))
				if len(f) == 0 {
					continue
				}
				if _, seen := dirs[f[0]]; !seen { // the first one counts
					dirs[f[0]] = f[1:]
				}
			}
			if sb, ok := dirs["sandbox"]; ok && !(slices.Contains(sb, "allow-scripts") && slices.Contains(sb, "allow-same-origin")) {
				return false
			}
			src, ok := dirs["script-src-elem"]
			if !ok {
				src, ok = dirs["script-src"]
			}
			if !ok {
				src, ok = dirs["default-src"]
			}
			if !ok {
				continue
			}
			if slices.Contains(src, "'strict-dynamic'") {
				return false
			}
			h := strings.ToLower(host)
			allowed := false
			for _, s := range src {
				switch s {
				case "'self'", "*", "http:", h, "http://" + h, "127.0.0.1:*", "http://127.0.0.1:*":
					allowed = true
				}
			}
			if !allowed {
				return false
			}
		}
	}
	return true
}

// headElements may stand in a document's head; any other tag ends it.
var headElements = map[string]bool{"html": true, "head": true, "meta": true, "title": true, "link": true,
	"script": true, "style": true, "base": true, "noscript": true, "template": true}

// scanHead reads the start of an HTML document. done: the head's end was seen
// (or eof); at is then where the script tag goes (just inside <head>, else
// before the head's first element) and policies the head's own
// Content-Security-Policy metas. Not done: more bytes are needed.
func scanHead(b []byte, eof bool) (at int, policies []string, done bool) {
	i := 0
	if bytes.HasPrefix(b, []byte("\xef\xbb\xbf")) {
		i = 3
	}
	at = -1
	place := func(p int) {
		if at < 0 {
			at = p
		}
	}
	end := func(p int) (int, []string, bool) {
		place(p)
		return at, policies, true
	}
	short := func() (int, []string, bool) {
		if eof {
			return end(len(b))
		}
		return 0, nil, false
	}
	for {
		for i < len(b) && strings.IndexByte(" \t\r\n\f", b[i]) >= 0 {
			i++
		}
		if i >= len(b) {
			return short()
		}
		if b[i] != '<' {
			return end(i) // text: the head is over
		}
		if len(b)-i < 4 && !eof {
			return 0, nil, false
		}
		rest := b[i:]
		if bytes.HasPrefix(rest, []byte("<!--")) {
			j := bytes.Index(rest[2:], []byte("-->"))
			if j < 0 {
				return short()
			}
			i += 2 + j + 3
			continue
		}
		if len(rest) > 1 && (rest[1] == '!' || rest[1] == '?') {
			j := bytes.IndexByte(rest, '>')
			if j < 0 {
				return short()
			}
			i += j + 1
			continue
		}
		name, attrs, n, ok := readTag(rest)
		if !ok {
			return short()
		}
		switch {
		case name == "/head":
			return end(i)
		case strings.HasPrefix(name, "/"):
			if name != "/script" && name != "/style" && name != "/title" && name != "/noscript" && name != "/template" {
				return end(i)
			}
		case !headElements[name]:
			return end(i)
		case name == "head":
			if at < 0 {
				at = i + n
			}
		case name != "html":
			place(i)
		}
		if name == "meta" && strings.EqualFold(strings.TrimSpace(attrs["http-equiv"]), "content-security-policy") {
			policies = append(policies, attrs["content"])
		}
		i += n
		if name == "script" || name == "style" || name == "title" || name == "noscript" || name == "template" {
			j := indexFold(b[i:], "</"+name)
			if j < 0 {
				return short()
			}
			i += j
		}
	}
}

func indexFold(b []byte, s string) int {
	for i := 0; i+len(s) <= len(b); i++ {
		if b[i] == '<' && strings.EqualFold(string(b[i:i+len(s)]), s) {
			return i
		}
	}
	return -1
}

// readTag reads the tag at b[0] == '<': its lower-case name ("/x" for a closing
// one), attributes and length; ok is false when b ends inside it.
func readTag(b []byte) (name string, attrs map[string]string, n int, ok bool) {
	space := func(c byte) bool { return strings.IndexByte(" \t\r\n\f", c) >= 0 }
	i := 1
	for i < len(b) && !space(b[i]) && b[i] != '>' && !(b[i] == '/' && i > 1) {
		i++
	}
	name = strings.ToLower(string(b[1:i]))
	attrs = map[string]string{}
	for {
		for i < len(b) && (space(b[i]) || b[i] == '/') {
			i++
		}
		if i >= len(b) {
			return "", nil, 0, false
		}
		if b[i] == '>' {
			return name, attrs, i + 1, true
		}
		k := i
		i++
		for i < len(b) && !space(b[i]) && b[i] != '=' && b[i] != '>' && b[i] != '/' {
			i++
		}
		key := strings.ToLower(string(b[k:i]))
		for i < len(b) && space(b[i]) {
			i++
		}
		val := ""
		if i < len(b) && b[i] == '=' {
			i++
			for i < len(b) && space(b[i]) {
				i++
			}
			if i < len(b) && (b[i] == '"' || b[i] == '\'') {
				j := bytes.IndexByte(b[i+1:], b[i])
				if j < 0 {
					return "", nil, 0, false
				}
				val = string(b[i+1 : i+1+j])
				i += j + 2
			} else {
				v := i
				for i < len(b) && !space(b[i]) && b[i] != '>' {
					i++
				}
				val = string(b[v:i])
			}
		}
		if _, seen := attrs[key]; !seen {
			attrs[key] = html.UnescapeString(val)
		}
	}
}

type readCloser struct {
	io.Reader
	io.Closer
}

// addFixScript adds the script tag to resp when it is an HTML screen whose
// security policy allows it. A gzip or deflate answer is decompressed; another
// encoding passes as it came.
func addFixScript(resp *http.Response) error {
	req := resp.Request
	if req == nil || !isScreenRequest(req) {
		return nil
	}
	if code := resp.StatusCode; code < 200 || code == http.StatusNoContent || code == http.StatusPartialContent ||
		(code >= 300 && code < 400) {
		return nil
	}
	mt, params, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil || mt != "text/html" || strings.HasPrefix(strings.ToLower(params["charset"]), "utf-16") {
		return nil
	}
	if d, _, err := mime.ParseMediaType(resp.Header.Get("Content-Disposition")); err == nil && d == "attachment" {
		return nil
	}
	if !cspAllowsScript(resp.Header.Values("Content-Security-Policy"), req.Host) {
		return nil
	}
	body := resp.Body
	var src io.Reader = body
	decoded := false
	switch strings.ToLower(strings.TrimSpace(resp.Header.Get("Content-Encoding"))) {
	case "", "identity":
	case "gzip", "x-gzip":
		z, err := gzip.NewReader(body)
		if err != nil {
			return err
		}
		src, decoded = z, true
	case "deflate":
		z, err := zlib.NewReader(body)
		if err != nil {
			return err
		}
		src, decoded = z, true
	default:
		return nil
	}
	var head []byte
	chunk := make([]byte, 16<<10)
	at, policies, done := 0, []string(nil), false
	for !done && len(head) <= maxHTMLHead {
		n, err := src.Read(chunk)
		head = append(head, chunk[:n]...)
		if err != nil && err != io.EOF {
			return err
		}
		eof := err == io.EOF
		if n > 0 || eof {
			at, policies, done = scanHead(head, eof)
		}
		if eof {
			break
		}
	}
	utf16 := bytes.HasPrefix(head, []byte("\xff\xfe")) || bytes.HasPrefix(head, []byte("\xfe\xff"))
	add := done && !utf16 && len(head) > 0 && cspAllowsScript(policies, req.Host)
	if add {
		out := make([]byte, 0, len(head)+len(fixLinksTag))
		head = append(append(append(out, head[:at]...), fixLinksTag...), head[at:]...)
		// A copy with the script is never kept: turning it off removes it.
		for _, k := range []string{"ETag", "Last-Modified", "Accept-Ranges", "Content-MD5", "Digest"} {
			resp.Header.Del(k)
		}
		resp.Header.Set("Cache-Control", "no-store")
	}
	resp.Body = readCloser{io.MultiReader(bytes.NewReader(head), src), body}
	switch {
	case decoded:
		resp.Header.Del("Content-Encoding")
		resp.Header.Del("Content-Length")
		resp.ContentLength = -1
	case add && resp.ContentLength >= 0:
		resp.ContentLength += int64(len(fixLinksTag))
		resp.Header.Set("Content-Length", strconv.FormatInt(resp.ContentLength, 10))
	}
	return nil
}
