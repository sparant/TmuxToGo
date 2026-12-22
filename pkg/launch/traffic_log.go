package launch

// The traffic log: the requests behind each traffic line, one per line.
//
// A traffic line says how much moved, not what it was for. With
// --traffic-log, every time the launcher prints one it also rewrites a file
// on the target — the machine tmux runs on — listing each exchange and push
// that line counted: what it was for (a reqReason), when it started, its
// requests and bytes each way, and how fast. The log only ever holds the last
// line's: it is overwritten, never appended to.
//
// The records are taken in the same instant as the line's numbers (traffic.cut),
// so they add up to the line exactly: their requests to its requests, their
// bytes to its bytes. An exchange still going when the line is printed is
// split there — what it carried so far is in this log, the rest in the next,
// marked "continued". Busy times are the exception: exchanges overlap, so
// theirs add up to more than the line's.
//
// What a request was for is read off the bytes the front passes anyway: the
// path of an HTTP request, and on the WebSocket the first byte of each
// message, which names its type (webtty/message_types.go). The parsers only
// track frame and message boundaries; nothing is rewritten or held back.

import (
	"bytes"
	"compress/flate"
	"context"
	"fmt"
	"io"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"
)

// reqReason is what an exchange or a push was for.
type reqReason string

// HTTP requests, by path.
const (
	reasonPage      reqReason = "http:page"     // the page itself
	reasonStatic    reqReason = "http:static"   // js/, css/, icons
	reasonConfig    reqReason = "http:config"   // config.js, auth_token.js, manifest.json
	reasonLogin     reqReason = "http:login"    // the one-time sign-in
	reasonDownload  reqReason = "http:download" // transfer/download
	reasonUpload    reqReason = "http:upload"   // transfer/upload
	reasonWSOpen    reqReason = "http:ws-open"  // the WebSocket's upgrade
	reasonHTTPOther reqReason = "http:other"
)

// WebSocket control frames, and messages that cannot be told apart.
const (
	reasonWSClose   reqReason = "ws:close"
	reasonWSPing    reqReason = "ws:ping-frame"
	reasonWSPong    reqReason = "ws:pong-frame"
	reasonWSUnknown reqReason = "ws:unknown"
	reasonPush      reqReason = "push:unknown"
	// reasonUnknown is bytes the parsers could not place: a request split
	// before its first line ended, a chunked upload, or garbage.
	reasonUnknown reqReason = "unknown"
)

// wsInput is the browser's WebSocket messages, by type byte (the client ->
// server constants in webtty/message_types.go).
var wsInput = map[byte]reqReason{
	'0': "ws:unknown-input",
	'1': "ws:input",
	'2': "ws:ping",
	'3': "ws:resize",
	'4': "ws:set-encoding",
	'5': "ws:select-pane",
	'6': "ws:select-window",
	'7': "ws:split-pane",
	'9': "ws:copy-mode",
	'B': "ws:scroll-up",
	'C': "ws:scroll-down",
	'D': "ws:new-window",
	'E': "ws:switch-session",
	'F': "ws:rename-window",
	'G': "ws:capture-request",
	'H': "ws:move-window",
	'I': "ws:new-session",
	'J': "ws:rename-session",
	'K': "ws:kill-window",
	'L': "ws:kill-session",
	'M': "ws:link-window",
	'N': "ws:unlink-window",
	'O': "ws:save-pane-file",
	'P': "ws:set-state",
	'Q': "ws:refresh",
	'R': "ws:save-info-request",
	'S': "ws:scrollback-request",
	'T': "ws:history-info-request",
	'U': "ws:history-action",
	'V': "ws:settings-request",
	'W': "ws:settings-action",
	'X': "ws:set-session-cmds",
	'Y': "ws:find-request",
	'Z': "ws:find-reveal",
	'a': "ws:reader-request",
	'g': "ws:set-common-state",
	'h': "ws:copy-tap",
}

// wsOutput is tmuxtogo's WebSocket messages, by type byte (the server ->
// client constants in webtty/message_types.go), as pushes.
var wsOutput = map[byte]reqReason{
	'0': "push:unknown-output",
	'1': "push:output",
	'2': "push:pong",
	'3': "push:window-title",
	'4': "push:preferences",
	'5': "push:reconnect",
	'6': "push:buffer-size",
	'7': "push:layout",
	'9': "push:mode",
	'A': "push:capture-data",
	'B': "push:error",
	'C': "push:save-result",
	'D': "push:save-info",
	'E': "push:scrollback-data",
	'F': "push:history-info",
	'G': "push:settings",
	'H': "push:find-data",
	'I': "push:reader-data",
	'J': "push:activity",
}

// httpReason names a request by its path; the path prefix (/tmux/<session>@<host>/)
// does not matter.
func httpReason(target string, ws bool) reqReason {
	if i := strings.IndexAny(target, "?#"); i >= 0 {
		target = target[:i]
	}
	base := path.Base(target)
	switch {
	case ws || strings.HasSuffix(target, "/ws"):
		return reasonWSOpen
	case base == "config.js" || base == "auth_token.js" || base == "manifest.json":
		return reasonConfig
	case strings.HasSuffix(target, "/transfer/download"):
		return reasonDownload
	case strings.HasSuffix(target, "/transfer/upload"):
		return reasonUpload
	case base == "login":
		return reasonLogin
	case strings.Contains(target, "/js/") || strings.Contains(target, "/css/") ||
		base == "favicon.ico" || base == "icon.svg" || base == "icon_192.png":
		return reasonStatic
	case strings.HasSuffix(target, "/"):
		return reasonPage
	}
	return reasonHTTPOther
}

// maxHead bounds an HTTP request head; past it the connection is not parsed.
const maxHead = 64 << 10

// upParser follows the browser's side of one connection: HTTP requests until
// one asks for a WebSocket, then WebSocket frames.
type upParser struct {
	head   []byte // a request head being collected
	body   int64  // request body bytes still to skip
	ws     bool
	frames wsFrames
	lost   bool // something it could not follow; it says nothing more
}

// feed reads p and returns what each request or message it starts or
// continues is for, and whether the connection has just asked for a
// WebSocket.
func (u *upParser) feed(p []byte) (what []reqReason, upgraded bool) {
	for len(p) > 0 && !u.lost {
		if u.ws {
			return append(what, u.frames.feed(p, wsInput, "ws:")...), upgraded
		}
		if u.body > 0 {
			n := min(u.body, int64(len(p)))
			u.body -= n
			p = p[n:]
			continue
		}
		// The head so far has no blank line, so the one that ends it ends in p.
		had := len(u.head)
		u.head = append(u.head, p...)
		from := max(0, had-3)
		i := bytes.Index(u.head[from:], []byte("\r\n\r\n"))
		if i < 0 {
			if len(u.head) > maxHead {
				u.lost = true
			}
			break
		}
		end := from + i + 4
		u.head = u.head[:end]
		p = p[end-had:]
		r, body, ws, ok := parseRequestHead(u.head)
		u.head = u.head[:0]
		if r != "" {
			what = append(what, r)
		}
		if !ok {
			u.lost = true
			break
		}
		u.body = body
		if ws {
			u.ws, upgraded = true, true
		}
	}
	if u.lost && len(what) == 0 {
		what = []reqReason{reasonUnknown}
	}
	return what, upgraded
}

// parseRequestHead reads one request head: what it is for, the body length
// to skip, and whether it asks for a WebSocket. A chunked body cannot be
// skipped by length, so ok is false.
func parseRequestHead(head []byte) (r reqReason, body int64, ws, ok bool) {
	lines := strings.Split(string(head), "\r\n")
	f := strings.Fields(lines[0])
	if len(f) < 2 {
		return "", 0, false, false
	}
	for _, l := range lines[1:] {
		k, v, found := strings.Cut(l, ":")
		if !found {
			continue
		}
		v = strings.TrimSpace(v)
		switch strings.ToLower(strings.TrimSpace(k)) {
		case "content-length":
			n, err := strconv.ParseInt(v, 10, 64)
			if err != nil || n < 0 {
				return "", 0, false, false
			}
			body = n
		case "transfer-encoding":
			if !strings.EqualFold(v, "identity") {
				return httpReason(f[1], false), 0, false, false
			}
		case "upgrade":
			ws = strings.EqualFold(v, "websocket")
		}
	}
	return httpReason(f[1], ws), body, ws, true
}

// downParser follows tmuxtogo's side of one connection. Plain HTTP answers
// are not parsed: they belong to the request they answer. Once the
// connection has asked for a WebSocket, it skips the 101's head and then
// follows frames, so a push can be named.
type downParser struct {
	inWS   bool
	tail   []byte // the last bytes of the 101's head, while looking for its end
	frames wsFrames
}

func (d *downParser) feed(p []byte, ws bool) []reqReason {
	if !ws {
		return nil
	}
	if !d.inWS {
		joined := append(d.tail, p...)
		i := bytes.Index(joined, []byte("\r\n\r\n"))
		if i < 0 {
			d.tail = append(d.tail[:0], joined[max(0, len(joined)-3):]...)
			return nil
		}
		d.inWS = true
		p = joined[i+4:]
		d.tail = nil
	}
	return d.frames.feed(p, wsOutput, "push:")
}

// wsFrames follows WebSocket frames (RFC 6455), reading only the first
// payload byte of each message: tmuxtogo's message type.
//
// A message sent with permessage-deflate (RFC 7692: RSV1 set on its first
// frame) carries its type byte compressed. tmuxtogo negotiates it without
// context takeover, so every compressed message is a raw DEFLATE stream of its
// own: the parser keeps the message's first payload bytes (at most
// maxDeflateHead) and inflates them until the first byte comes out. The bytes
// still pass through untouched; only this copy is read.
type wsFrames struct {
	head    []byte // a frame header being collected
	left    int64  // payload bytes of the current frame still to come
	masked  bool
	mask    [4]byte
	off     int64 // payload bytes of the current frame already seen
	control bool  // the current frame is a control frame
	fin     bool  // the current frame ends its message
	wantTyp bool  // the next payload byte is a message's type
	deflate bool  // the current message is compressed (its type is inside zhead)
	zhead   []byte
	msg     reqReason
}

// maxDeflateHead bounds what the parser keeps of a compressed message while
// it looks for the type byte. A DEFLATE block's code tables come first and are
// a few hundred bytes at most; a stream that yields nothing by then is named
// unknown.
const maxDeflateHead = 4096

// inflateFirst is the first byte the DEFLATE stream z begins decodes to, and
// whether z was long enough to tell (more is false once it is clear more bytes
// cannot help).
func inflateFirst(z []byte) (b byte, ok, more bool) {
	r := flate.NewReader(bytes.NewReader(z))
	defer r.Close()
	var one [1]byte
	n, err := r.Read(one[:])
	if n == 1 {
		return one[0], true, false
	}
	return 0, false, err == io.ErrUnexpectedEOF || err == nil
}

// feed returns what each message p starts or continues is for, at most one
// entry per message.
func (w *wsFrames) feed(p []byte, names map[byte]reqReason, prefix string) []reqReason {
	var what []reqReason
	note := func(r reqReason) {
		if len(what) == 0 || what[len(what)-1] != r {
			what = append(what, r)
		}
	}
	named := func(b byte) {
		w.msg = names[b]
		if w.msg == "" {
			w.msg = reqReason(prefix + "unknown")
		}
		w.wantTyp, w.zhead = false, nil
		note(w.msg)
	}
	if w.left > 0 && w.msg != "" && !w.wantTyp && !w.control {
		note(w.msg) // a message already under way
	}
	for len(p) > 0 {
		if w.left > 0 {
			n := min(w.left, int64(len(p)))
			if w.wantTyp && !w.control {
				if !w.deflate {
					b := p[0]
					if w.masked {
						b ^= w.mask[w.off%4]
					}
					named(b)
				} else {
					take := min(n, int64(maxDeflateHead-len(w.zhead)))
					for i := int64(0); i < take; i++ {
						b := p[i]
						if w.masked {
							b ^= w.mask[(w.off+i)%4]
						}
						w.zhead = append(w.zhead, b)
					}
					if b, ok, more := inflateFirst(w.zhead); ok {
						named(b)
					} else if !more || len(w.zhead) >= maxDeflateHead {
						named(0) // not a stream we can read: unknown
					}
				}
			}
			w.left -= n
			w.off += n
			p = p[n:]
			if w.left == 0 && w.wantTyp && w.deflate && w.fin && !w.control {
				named(0) // the message ended before its type came out
			}
			continue
		}
		w.head = append(w.head, p[0])
		p = p[1:]
		need, ok := frameHeaderLen(w.head)
		if !ok || len(w.head) < need {
			continue
		}
		w.startFrame(need)
		if w.control {
			switch w.head[0] & 0x0f {
			case 0x8:
				note(reasonWSClose)
			case 0x9:
				note(reasonWSPing)
			default:
				note(reasonWSPong)
			}
		} else if w.left == 0 && w.wantTyp && (!w.deflate || w.fin) {
			named(0) // an empty message
		} else if !w.wantTyp && w.msg != "" {
			note(w.msg) // a continuation frame
		}
		w.head = w.head[:0]
	}
	return what
}

// frameHeaderLen is how long the header that h begins is, once h has
// enough of it to tell.
func frameHeaderLen(h []byte) (int, bool) {
	if len(h) < 2 {
		return 0, false
	}
	n := 2
	switch h[1] & 0x7f {
	case 126:
		n += 2
	case 127:
		n += 8
	}
	if h[1]&0x80 != 0 {
		n += 4
	}
	return n, true
}

// startFrame takes the complete header in w.head.
func (w *wsFrames) startFrame(n int) {
	h := w.head
	op := h[0] & 0x0f
	w.masked = h[1]&0x80 != 0
	var length int64
	switch l := h[1] & 0x7f; l {
	case 126:
		length = int64(h[2])<<8 | int64(h[3])
	case 127:
		for _, b := range h[2:10] {
			length = length<<8 | int64(b)
		}
	default:
		length = int64(l)
	}
	if w.masked {
		copy(w.mask[:], h[n-4:n])
	}
	w.left, w.off = length, 0
	w.control = op&0x8 != 0
	if !w.control {
		w.fin = h[0]&0x80 != 0
	}
	if !w.control && op != 0 { // a text or binary frame starts a message
		w.wantTyp, w.msg = true, ""
		w.deflate, w.zhead = h[0]&0x40 != 0, nil
	}
}

// trafficEntry is one exchange (the browser asked, tmuxtogo answered) or one
// push (tmuxtogo sent unasked) on one connection.
type trafficEntry struct {
	conn       int64
	push       bool
	reasons    []reqReason // what it was for, in order; a few at most
	answer     reqReason   // what came back first, on a WebSocket
	began      time.Time   // its first byte
	lastByte   time.Time   // its latest byte
	continued  bool        // it began before the last cut
	answeredIn time.Duration

	// Since the last cut: what it carried, and when (first..last).
	down, up, requests int64
	touched            bool
	first, last        time.Time
}

// maxReasons bounds an entry's reasons: messages the browser sends together
// before an answer join one exchange, and a few names say enough.
const maxReasons = 4

func (e *trafficEntry) addReason(r reqReason) {
	for _, have := range e.reasons {
		if have == r {
			return
		}
	}
	if len(e.reasons) < maxReasons {
		e.reasons = append(e.reasons, r)
	}
}

// trafficRecord is what one entry carried between two cuts.
type trafficRecord struct {
	trafficEntry
}

func (e *trafficEntry) record() trafficRecord {
	r := trafficRecord{*e}
	r.reasons = append([]reqReason(nil), e.reasons...)
	return r
}

func (r trafficRecord) reason() string {
	if len(r.reasons) == 0 {
		if r.push {
			return string(reasonPush)
		}
		return string(reasonUnknown)
	}
	parts := make([]string, len(r.reasons))
	for i, x := range r.reasons {
		parts[i] = string(x)
	}
	return strings.Join(parts, "+")
}

// logStamp is the console's stamp to the millisecond.
const logStamp = "01-02 15:04:05.000"

// line is the record as the log prints it: what it was for, then the
// console's traffic line format for this one entry.
func (r trafficRecord) line() string {
	busy := r.last.Sub(r.first) + readQuantum
	s := trafficSnap{r.down, r.up, r.requests, busy}
	var b strings.Builder
	fmt.Fprintf(&b, "%-28s %s conn %d: %s, %s down, %s up; %s",
		r.reason(), r.first.Format(logStamp), r.conn, requests(r.requests),
		humanBytes(r.down), humanBytes(r.up), activeRate(s))
	if r.requests > 0 {
		fmt.Fprintf(&b, "; answered in %s", roundMillis(r.answeredIn))
		if r.answer != "" {
			fmt.Fprintf(&b, " by %s", strings.TrimPrefix(string(r.answer), "push:"))
		}
	} else if !r.push && r.down == 0 {
		b.WriteString("; no answer yet")
	}
	if r.continued {
		fmt.Fprintf(&b, "; continued, began %s", r.began.Format(logStamp))
	}
	return b.String()
}

func roundMillis(d time.Duration) string {
	if d < time.Second {
		return fmt.Sprintf("%dms", d.Milliseconds())
	}
	return roundDuration(d)
}

// formatTrafficLog is the whole file for one traffic line.
func formatTrafficLog(at time.Time, line string, recs []trafficRecord) []byte {
	sort.SliceStable(recs, func(i, j int) bool { return recs[i].first.Before(recs[j].first) })
	var sum trafficSnap
	for _, r := range recs {
		sum.down += r.down
		sum.up += r.up
		sum.requests += r.requests
	}
	var b bytes.Buffer
	b.WriteString("# tmuxtogo-launch traffic log: what the traffic line below counted, one exchange or push a line.\n")
	b.WriteString("# Rewritten at each traffic line. Busy times overlap, so they add up to more than the line's.\n")
	fmt.Fprintf(&b, "# %s %s\n", at.Format(logStamp), line)
	fmt.Fprintf(&b, "# %d lines: %s, %s down (%d B), %s up (%d B)\n",
		len(recs), requests(sum.requests), humanBytes(sum.down), sum.down, humanBytes(sum.up), sum.up)
	for _, r := range recs {
		b.WriteString(r.line())
		b.WriteByte('\n')
	}
	return b.Bytes()
}

// trafficLog writes the file. record formats it at once, in step with the
// line; run writes the newest one, so a slow write never holds up the
// console and a backlog never builds.
type trafficLog struct {
	write   func(ctx context.Context, content []byte) error
	pending chan []byte
}

func newTrafficLog(write func(ctx context.Context, content []byte) error) *trafficLog {
	return &trafficLog{write: write, pending: make(chan []byte, 1)}
}

// record is called by the reporter alone, so dropping a waiting file and
// putting the newer one in its place cannot race another sender.
func (l *trafficLog) record(at time.Time, line string, recs []trafficRecord) {
	content := formatTrafficLog(at, line, recs)
	select {
	case <-l.pending:
	default:
	}
	l.pending <- content
}

// run writes each file as it comes until ctx ends, and says once on out if
// writing fails.
func (l *trafficLog) run(ctx context.Context, out io.Writer, where string) {
	failed := false
	for {
		select {
		case <-ctx.Done():
			return
		case content := <-l.pending:
			if err := l.write(ctx, content); err != nil && ctx.Err() == nil && !failed {
				failed = true
				fmt.Fprintf(out, "\rtraffic log: cannot write %s: %v%s\n", where, err, pad)
			} else if err == nil && failed {
				failed = false
				fmt.Fprintf(out, "\rtraffic log: writing %s again%s\n", where, pad)
			}
		}
	}
}

// trafficLogPath is the log on the target, relative to the home directory
// ssh starts in: beside tmuxtogo's own log, one per remote port.
func trafficLogPath(port int) string {
	return path.Join(".cache", "tmuxtogo", "logs", fmt.Sprintf("traffic-%d.log", port))
}

// writeTrafficLog writes content to dest on the target over the existing
// ssh connection, through a temporary file renamed into place, so a reader
// never sees half of one.
func writeTrafficLog(r Transport, dest string) func(ctx context.Context, content []byte) error {
	return func(ctx context.Context, content []byte) error {
		tmp := ShellQuote(path.Join(path.Dir(dest), ".tmp-"+path.Base(dest)+".")) + "$$"
		cmd := fmt.Sprintf("set -e; mkdir -p %s; cat > %s; mv -f %s %s",
			ShellQuote(path.Dir(dest)), tmp, tmp, ShellQuote(dest))
		_, err := r.RunWithStdin(ctx, cmd, bytes.NewReader(content))
		return err
	}
}

// setTrafficLog has s keep the traffic log on the target, if on. Local mode
// has no front, so no traffic and no log.
func (s *supervisor) setTrafficLog(on bool) {
	if !on || s.ssh.Local() {
		return
	}
	port := s.remote
	if port == 0 {
		port = s.local
	}
	dest := trafficLogPath(port)
	s.trafficLogWhere = s.ssh.Target() + ":~/" + dest
	s.trafficLogTo = writeTrafficLog(s.ssh, dest)
}
