package launch

import (
	"bytes"
	"compress/flate"
	"context"
	"encoding/binary"
	"fmt"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"tmuxtogo/webtty"
)

// Every WebSocket message type webtty defines has a name, so the log never
// calls a real message unknown.
func TestTrafficLogNamesEveryMessageType(t *testing.T) {
	in := []byte{webtty.UnknownInput, webtty.Input, webtty.Ping, webtty.ResizeTerminal, webtty.SetEncoding,
		webtty.TmuxSelectPane, webtty.TmuxSelectWindow, webtty.TmuxSplitPane, webtty.TmuxCopyMode,
		webtty.TmuxScrollUp, webtty.TmuxScrollDown, webtty.TmuxNewWindow, webtty.TmuxSwitchSession,
		webtty.TmuxRenameWindow, webtty.TmuxCaptureRequest, webtty.TmuxMoveWindow, webtty.TmuxNewSession,
		webtty.TmuxRenameSession, webtty.TmuxKillWindow, webtty.TmuxKillSession, webtty.TmuxLinkWindow,
		webtty.TmuxUnlinkWindow, webtty.TmuxSavePaneFile, webtty.TmuxSetState, webtty.TmuxRefresh,
		webtty.TmuxSaveInfoRequest, webtty.TmuxScrollbackRequest, webtty.TmuxHistoryInfoRequest,
		webtty.TmuxHistoryAction, webtty.TmuxSettingsRequest, webtty.TmuxSettingsAction,
		webtty.TmuxSetSessionCmds, webtty.TmuxFindRequest, webtty.TmuxFindReveal, webtty.TmuxReaderRequest,
		webtty.TmuxSetCommonState, webtty.TmuxCopyTap}
	out := []byte{webtty.UnknownOutput, webtty.Output, webtty.Pong, webtty.SetWindowTitle, webtty.SetPreferences,
		webtty.SetReconnect, webtty.SetBufferSize, webtty.TmuxLayoutUpdate, webtty.TmuxModeUpdate,
		webtty.TmuxCaptureData, webtty.TmuxError, webtty.TmuxSaveResult, webtty.TmuxSaveInfo,
		webtty.TmuxScrollbackData, webtty.TmuxHistoryInfo, webtty.TmuxSettings, webtty.TmuxFindData,
		webtty.TmuxReaderData, webtty.TmuxActivityUpdate}
	for _, b := range in {
		if wsInput[b] == "" {
			t.Errorf("input type %q has no name", b)
		}
	}
	for _, b := range out {
		if wsOutput[b] == "" {
			t.Errorf("output type %q has no name", b)
		}
	}
	if len(wsInput) != len(in) || len(wsOutput) != len(out) {
		t.Errorf("names for types webtty does not define: %d inputs for %d, %d outputs for %d",
			len(wsInput), len(in), len(wsOutput), len(out))
	}
}

func TestHTTPReason(t *testing.T) {
	for target, want := range map[string]reqReason{
		"/tmux/main@box/":                     reasonPage,
		"/tmux/main@box/?x=1":                 reasonPage,
		"/tmux/main@box/js/split-manager.js":  reasonStatic,
		"/tmux/main@box/css/index.css":        reasonStatic,
		"/tmux/main@box/favicon.ico":          reasonStatic,
		"/tmux/main@box/config.js":            reasonConfig,
		"/tmux/main@box/auth_token.js":        reasonConfig,
		"/tmux/main@box/manifest.json":        reasonConfig,
		"/tmux/main@box/login?k=abc":          reasonLogin,
		"/tmux/main@box/transfer/download?p=": reasonDownload,
		"/tmux/main@box/transfer/upload":      reasonUpload,
		"/tmux/main@box/ws":                   reasonWSOpen,
		"/tmux/main@box/nope":                 reasonHTTPOther,
	} {
		if got := httpReason(target, false); got != want {
			t.Errorf("httpReason(%q) = %q, want %q", target, got, want)
		}
	}
}

// wsFrame is one WebSocket frame, masked as a browser sends it or not.
func wsFrame(op byte, payload []byte, masked bool) []byte {
	f := []byte{0x80 | op}
	mbit := byte(0)
	if masked {
		mbit = 0x80
	}
	switch n := len(payload); {
	case n < 126:
		f = append(f, mbit|byte(n))
	case n < 1<<16:
		f = append(f, mbit|126, byte(n>>8), byte(n))
	default:
		f = append(f, mbit|127)
		f = binary.BigEndian.AppendUint64(f, uint64(n))
	}
	if !masked {
		return append(f, payload...)
	}
	mask := [4]byte{0x12, 0x34, 0x56, 0x78}
	f = append(f, mask[:]...)
	for i, b := range payload {
		f = append(f, b^mask[i%4])
	}
	return f
}

func get(path string, extra string) []byte {
	return []byte("GET " + path + " HTTP/1.1\r\nHost: 127.0.0.1\r\n" + extra + "\r\n")
}

// The browser's side: requests on a kept-alive connection, a body skipped by
// its length, then an upgrade and masked messages, split anywhere.
func TestUpParser(t *testing.T) {
	var stream []byte
	stream = append(stream, get("/tmux/s@h/", "")...)
	stream = append(stream, []byte("POST /tmux/s@h/transfer/upload HTTP/1.1\r\nContent-Length: 5\r\n\r\nGET /")...)
	stream = append(stream, get("/tmux/s@h/js/a.js", "")...)
	stream = append(stream, get("/tmux/s@h/ws", "Upgrade: websocket\r\nConnection: Upgrade\r\n")...)
	stream = append(stream, wsFrame(1, []byte("1ls\r"), true)...)
	stream = append(stream, wsFrame(1, append([]byte("G"), make([]byte, 300)...), true)...)
	stream = append(stream, wsFrame(9, nil, true)...)
	want := []reqReason{reasonPage, reasonUpload, reasonStatic, reasonWSOpen, "ws:input", "ws:capture-request", reasonWSPing}

	for _, size := range []int{1, 2, 3, 7, 64, len(stream)} {
		var u upParser
		var got []reqReason
		upgraded := 0
		for p := stream; len(p) > 0; {
			n := min(size, len(p))
			what, ws := u.feed(p[:n])
			if ws {
				upgraded++
			}
			for _, r := range what {
				if len(got) == 0 || got[len(got)-1] != r {
					got = append(got, r)
				}
			}
			p = p[n:]
		}
		if fmt.Sprint(got) != fmt.Sprint(want) || upgraded != 1 {
			t.Errorf("in %d-byte reads: %v (upgraded %d), want %v", size, got, upgraded, want)
		}
	}
}

// tmuxtogo's side: nothing before the upgrade, then the 101's head is skipped
// and each message named, a large one across reads.
func TestDownParser(t *testing.T) {
	var d downParser
	if what := d.feed([]byte("HTTP/1.1 200 OK\r\n\r\nhello"), false); what != nil {
		t.Errorf("plain HTTP named %v", what)
	}
	stream := []byte("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
	stream = append(stream, wsFrame(1, append([]byte("7"), make([]byte, 70000)...), false)...)
	stream = append(stream, wsFrame(1, []byte("1x"), false)...)
	var got []reqReason
	for p := stream; len(p) > 0; {
		n := min(1000, len(p))
		for _, r := range d.feed(p[:n], true) {
			if len(got) == 0 || got[len(got)-1] != r {
				got = append(got, r)
			}
		}
		p = p[n:]
	}
	if want := []reqReason{"push:layout", "push:output"}; fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

// An exchange is per connection: two connections waiting at once are two
// requests, and pushes count none.
func TestTrafficExchangesPerConnection(t *testing.T) {
	c := &fakeClock{t: time.Unix(1000, 0)}
	tr := &traffic{now: c.now, keep: true}
	a, b := tr.newConn(), tr.newConn()
	b.ws = true
	tr.addOn(a, 400, true, []reqReason{reasonPage})
	tr.addOn(b, 20, true, []reqReason{"ws:input"})
	c.step(30 * time.Millisecond)
	tr.addOn(b, 5, false, []reqReason{"push:output"})
	tr.addOn(a, 9000, false, nil)
	c.step(time.Second) // past burstGap: what comes now on the socket is a push
	tr.addOn(b, 700, false, []reqReason{"push:layout"})
	s, recs := tr.cut()
	if s.requests != 2 || len(recs) != 3 {
		t.Fatalf("%d requests, %d records: %+v", s.requests, len(recs), recs)
	}
	lines := strings.Split(strings.TrimSpace(string(formatTrafficLog(c.t, "x", recs))), "\n")[4:]
	for i, want := range []string{
		"http:page ", "ws:input ", "push:layout ",
	} {
		if !strings.HasPrefix(lines[i], want) {
			t.Errorf("line %d: %q, want it to start %q", i, lines[i], want)
		}
	}
	if !strings.Contains(lines[1], "conn 2: 1 request, 5 B down, 20 B up") || !strings.Contains(lines[1], "answered in 30ms by output") {
		t.Errorf("exchange: %q", lines[1])
	}
	if !strings.Contains(lines[2], ": 0 requests, 700 B down, 0 B up") {
		t.Errorf("push: %q", lines[2])
	}
}

// An exchange still going at a cut is split there, and its rest is marked as
// continued in the next.
func TestTrafficCutSplitsAnExchange(t *testing.T) {
	c := &fakeClock{t: time.Unix(1000, 0)}
	tr := &traffic{now: c.now, keep: true}
	conn := tr.newConn()
	tr.addOn(conn, 100, true, []reqReason{reasonDownload})
	tr.addOn(conn, 1000, false, nil)
	_, first := tr.cut()
	c.step(time.Second)
	tr.addOn(conn, 3000, false, nil)
	s, second := tr.cut()
	if len(first) != 1 || len(second) != 1 || first[0].requests != 1 || second[0].requests != 0 {
		t.Fatalf("first %+v, second %+v", first, second)
	}
	if second[0].down != 3000 || s.down != 4000 || !strings.Contains(second[0].line(), "; continued, began ") {
		t.Errorf("rest: %q", second[0].line())
	}
	if _, none := tr.cut(); len(none) != 0 {
		t.Errorf("a quiet interval kept %d records", len(none))
	}
}

// The log written with each line carries that line verbatim, and its records
// add up to the line's requests and bytes — whatever moves while it prints.
func TestTrafficLogLinesUpWithTheConsole(t *testing.T) {
	var out syncBuffer
	var mu sync.Mutex
	var files []string
	tr := &traffic{keep: true}
	debug := newTrafficLog(nil)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		reportTraffic(ctx, &out, tr, 40*time.Millisecond, 20*time.Millisecond, time.Hour, debug)
	}()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case f := <-debug.pending:
				mu.Lock()
				files = append(files, string(f))
				mu.Unlock()
			}
		}
	}()
	stop := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			c := tr.newConn()
			for n := 1; ; n++ {
				select {
				case <-stop:
					return
				default:
				}
				tr.addOn(c, 10+i, true, []reqReason{"ws:input"})
				tr.addOn(c, 100*n, false, nil)
				time.Sleep(time.Millisecond)
			}
		}(i)
	}
	waitFor(t, func() bool { mu.Lock(); defer mu.Unlock(); return len(files) >= 4 })
	close(stop)
	wg.Wait()
	cancel()
	<-done

	console := strings.ReplaceAll(out.String(), "\r", "")
	mu.Lock()
	defer mu.Unlock()
	for _, f := range files {
		lines := strings.Split(strings.TrimSpace(f), "\n")
		line := strings.SplitN(lines[2], " ", 4)[3] // "# <date> <time> <line>"
		if !strings.Contains(console, line+pad+"\n") {
			t.Errorf("log's line is not one the console printed: %q", line)
		}
		var req, down, up int64
		for _, l := range lines[4:] {
			var r int64
			rest := l[strings.Index(l, ": ")+2:]
			if _, err := fmt.Sscanf(rest, "%d request", &r); err != nil {
				t.Fatalf("%q: %v", l, err)
			}
			req += r
		}
		if _, err := fmt.Sscanf(lines[3][strings.Index(lines[3], "down (")+6:], "%d B", &down); err != nil {
			t.Fatal(err)
		}
		if _, err := fmt.Sscanf(lines[3][strings.Index(lines[3], "up (")+4:], "%d B", &up); err != nil {
			t.Fatal(err)
		}
		wantLine := fmt.Sprintf("%s, %s down, %s up;", requests(req), humanBytes(down), humanBytes(up))
		if !strings.Contains(line, ": "+wantLine) {
			t.Errorf("records add up to %q, the line says %q", wantLine, line)
		}
	}
}

// Under traffic on many connections at once, each cut's records add up to
// exactly the difference between its snap and the last, to the byte.
func TestTrafficCutIsExact(t *testing.T) {
	tr := &traffic{keep: true}
	stop := make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			c := tr.newConn()
			for n := 1; ; n++ {
				select {
				case <-stop:
					return
				default:
				}
				tr.addOn(c, 1+i, true, nil)
				tr.addOn(c, n%977, false, nil)
			}
		}(i)
	}
	var last trafficSnap
	for k := 0; k < 200; k++ {
		time.Sleep(200 * time.Microsecond)
		s, recs := tr.cut()
		var sum trafficSnap
		for _, r := range recs {
			sum.down += r.down
			sum.up += r.up
			sum.requests += r.requests
		}
		d := s.sub(last)
		if sum.down != d.down || sum.up != d.up || sum.requests != d.requests {
			t.Fatalf("cut %d: records %+v, line %+v", k, sum, d)
		}
		last = s
	}
	close(stop)
	wg.Wait()
}

// Through the front itself: an upgrade, a keystroke and its echo, then a push.
func TestPipeFrontNamesRequests(t *testing.T) {
	fwd, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer fwd.Close()
	go func() {
		c, err := fwd.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		buf := make([]byte, 4096)
		_, _ = c.Read(buf) // the upgrade
		_, _ = c.Write([]byte("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n"))
		_, _ = c.Read(buf) // the keystroke
		_, _ = c.Write(wsFrame(1, []byte("1x"), false))
		time.Sleep(3 * burstGap)
		_, _ = c.Write(wsFrame(1, []byte(`7{"layout":1}`), false))
	}()
	s := &supervisor{}
	s.traffic.keep = true
	s.cur.Store(&liveAttempt{dialTo(fwd.Addr().(*net.TCPAddr).Port)})
	front, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer front.Close()
	go func() {
		if c, err := front.Accept(); err == nil {
			s.pipeFront(context.Background(), c)
		}
	}()
	browser, err := net.Dial("tcp", front.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer browser.Close()
	_, _ = browser.Write(get("/tmux/s@h/ws", "Upgrade: websocket\r\n"))
	waitFor(t, func() bool { return s.traffic.snap().requests == 1 })
	_, _ = browser.Write(wsFrame(1, []byte("1x"), true))
	waitFor(t, func() bool { n := s.traffic.snap(); return n.requests == 2 })
	waitFor(t, func() bool {
		s.traffic.mu.Lock()
		defer s.traffic.mu.Unlock()
		return len(s.traffic.touched) == 3
	})
	_, recs := s.traffic.cut()
	var got []string
	for _, r := range recs {
		got = append(got, r.reason()+"/"+string(r.answer))
	}
	if want := "[http:ws-open/ ws:input/push:output push:layout/]"; fmt.Sprint(got) != want {
		t.Errorf("got %v, want %s", got, want)
	}
}

// deflateMessage is a message as permessage-deflate sends it (RFC 7692 7.2.1):
// raw DEFLATE, flushed, with the 00 00 ff ff tail dropped, cut into frames of at
// most frameSize payload bytes; RSV1 on the first frame only.
func deflateMessage(t *testing.T, payload []byte, frameSize int, masked bool) [][]byte {
	t.Helper()
	var z bytes.Buffer
	fw, err := flate.NewWriter(&z, flate.BestSpeed)
	if err != nil {
		t.Fatal(err)
	}
	fw.Write(payload)
	fw.Flush()
	body := bytes.TrimSuffix(z.Bytes(), []byte{0, 0, 0xff, 0xff})
	var frames [][]byte
	for i := 0; i == 0 || len(body) > 0; i++ {
		n := min(frameSize, len(body))
		op := byte(0)
		if i == 0 {
			op = 1
		}
		f := wsFrame(op, body[:n], masked)
		body = body[n:]
		if len(body) > 0 {
			f[0] &^= 0x80 // not the last frame
		}
		if i == 0 {
			f[0] |= 0x40 // RSV1: compressed
		}
		frames = append(frames, f)
	}
	return frames
}

// With permessage-deflate on (server/server.go), a message's type byte is inside
// its DEFLATE stream. The parser still names every message, compressed or not,
// across frames, with a ping between two frames of one message, in any read size.
func TestParsersNameCompressedMessages(t *testing.T) {
	layout := []byte("7")
	for i := 0; i < 3000; i++ {
		layout = fmt.Appendf(layout, `{"id":"@%d","name":"w%x","act":%d},`, i, i*7919, i*i%9973)
	}
	down := []byte("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n\r\n")
	lf := deflateMessage(t, layout, 1000, false)
	if len(lf) < 2 {
		t.Fatalf("the layout must take several frames, took %d", len(lf))
	}
	down = append(down, lf[0]...)
	down = append(down, wsFrame(0xA, nil, false)...) // a pong between two frames of one message
	for _, f := range lf[1:] {
		down = append(down, f...)
	}
	down = append(down, wsFrame(1, []byte("1x"), false)...) // uncompressed: small
	for _, f := range deflateMessage(t, []byte("A"+strings.Repeat("capture ", 400)), 1<<20, false) {
		down = append(down, f...)
	}
	wantDown := []reqReason{"push:layout", reasonWSPong, "push:layout", "push:output", "push:capture-data"}

	up := get("/tmux/s@h/ws", "Upgrade: websocket\r\nConnection: Upgrade\r\n")
	for _, f := range deflateMessage(t, []byte(`P{"state":"`+strings.Repeat("x", 2000)+`"}`), 64, true) {
		up = append(up, f...)
	}
	up = append(up, wsFrame(1, []byte("1ls\r"), true)...)
	wantUp := []reqReason{reasonWSOpen, "ws:set-state", "ws:input"}

	for _, size := range []int{1, 3, 64, 1000, len(down)} {
		var d downParser
		var got []reqReason
		for p := down; len(p) > 0; {
			n := min(size, len(p))
			for _, r := range d.feed(p[:n], true) {
				if len(got) == 0 || got[len(got)-1] != r {
					got = append(got, r)
				}
			}
			p = p[n:]
		}
		if fmt.Sprint(got) != fmt.Sprint(wantDown) {
			t.Errorf("down, %d-byte reads: %v, want %v", size, got, wantDown)
		}
		var u upParser
		got = nil
		for p := up; len(p) > 0; {
			n := min(size, len(p))
			what, _ := u.feed(p[:n])
			for _, r := range what {
				if len(got) == 0 || got[len(got)-1] != r {
					got = append(got, r)
				}
			}
			p = p[n:]
		}
		if fmt.Sprint(got) != fmt.Sprint(wantUp) {
			t.Errorf("up, %d-byte reads: %v, want %v", size, got, wantUp)
		}
	}
}

// A compressed message whose stream is not DEFLATE is named unknown, not held
// open: the next message is still named.
func TestParserGivesUpOnABadCompressedMessage(t *testing.T) {
	down := []byte("HTTP/1.1 101 Switching Protocols\r\n\r\n")
	bad := wsFrame(1, []byte{0xff, 0xff, 0xff, 0xff, 0xff}, false)
	bad[0] |= 0x40
	down = append(down, bad...)
	down = append(down, wsFrame(1, []byte("1x"), false)...)
	var d downParser
	if got := fmt.Sprint(d.feed(down, true)); got != "[push:unknown push:output]" {
		t.Errorf("got %v", got)
	}
}
