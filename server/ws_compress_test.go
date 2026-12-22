package server

import (
	"bufio"
	"bytes"
	"compress/flate"
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

// rawFrame is one server frame as it crossed the wire.
type rawFrame struct {
	rsv1    bool
	fin     bool
	op      byte
	payload []byte
}

func readRawFrame(t *testing.T, br *bufio.Reader) rawFrame {
	t.Helper()
	h := make([]byte, 2)
	if _, err := io.ReadFull(br, h); err != nil {
		t.Fatalf("frame header: %v", err)
	}
	n := int64(h[1] & 0x7f)
	switch n {
	case 126:
		b := make([]byte, 2)
		io.ReadFull(br, b)
		n = int64(binary.BigEndian.Uint16(b))
	case 127:
		b := make([]byte, 8)
		io.ReadFull(br, b)
		n = int64(binary.BigEndian.Uint64(b))
	}
	p := make([]byte, n)
	if _, err := io.ReadFull(br, p); err != nil {
		t.Fatalf("frame payload: %v", err)
	}
	return rawFrame{rsv1: h[0]&0x40 != 0, fin: h[0]&0x80 != 0, op: h[0] & 0x0f, payload: p}
}

// readRawMessage joins a message's frames; compressed says whether its first
// frame had RSV1 set.
func readRawMessage(t *testing.T, br *bufio.Reader) (body []byte, compressed bool) {
	t.Helper()
	f := readRawFrame(t, br)
	compressed = f.rsv1
	body = f.payload
	for !f.fin {
		f = readRawFrame(t, br)
		body = append(body, f.payload...)
	}
	if compressed {
		r := flate.NewReader(io.MultiReader(bytes.NewReader(body), bytes.NewReader([]byte{0, 0, 0xff, 0xff, 1, 0, 0, 0xff, 0xff})))
		out, err := io.ReadAll(r)
		if err != nil {
			t.Fatalf("inflate: %v", err)
		}
		body = out
	}
	return body, compressed
}

// dialRaw opens the socket by hand, offering permessage-deflate as a browser
// does, and returns the reader positioned after the 101 and its headers.
func dialRaw(t *testing.T, url string, offer bool) (net.Conn, *bufio.Reader, http.Header) {
	t.Helper()
	c, err := net.Dial("tcp", strings.TrimPrefix(url, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	ext := ""
	if offer {
		ext = "Sec-WebSocket-Extensions: permessage-deflate; client_max_window_bits\r\n"
	}
	fmt.Fprintf(c, "GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
		"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n"+
		"Sec-WebSocket-Protocol: webtty\r\n%s\r\n", ext)
	br := bufio.NewReader(c)
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		t.Fatalf("status %d", resp.StatusCode)
	}
	return c, br, resp.Header
}

// The terminal socket negotiates permessage-deflate with a browser that offers
// it, compresses a layout-sized message and leaves a small one as it is; the
// bytes that arrive inflate to exactly what was written. A client that does not
// offer it gets every message plain.
func TestTerminalSocketCompressesLargeMessages(t *testing.T) {
	big := []byte("7")
	for i := 0; i < 2000; i++ {
		big = fmt.Appendf(big, `{"id":"@%d","name":"window %d","panes":[{"id":"%%%d"}]},`, i, i, i)
	}
	small := []byte("1aGVsbG8=")
	up := newUpgrader(func(*http.Request) bool { return true })
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		ws := newWSWrapper(conn, 1<<20)
		ws.Write(big)
		ws.Write(small)
		time.Sleep(200 * time.Millisecond)
	}))
	defer srv.Close()

	for _, offer := range []bool{true, false} {
		c, br, hdr := dialRaw(t, srv.URL, offer)
		negotiated := strings.Contains(hdr.Get("Sec-WebSocket-Extensions"), "permessage-deflate")
		if negotiated != offer {
			t.Errorf("offer %v: negotiated %v (%q)", offer, negotiated, hdr.Get("Sec-WebSocket-Extensions"))
		}
		b, compressed := readRawMessage(t, br)
		if !bytes.Equal(b, big) || compressed != offer {
			t.Errorf("offer %v: large message compressed=%v, intact=%v", offer, compressed, bytes.Equal(b, big))
		}
		s, compressed := readRawMessage(t, br)
		if !bytes.Equal(s, small) || compressed {
			t.Errorf("offer %v: small message compressed=%v, got %q", offer, compressed, s)
		}
		c.Close()
	}
}

// The read limit counts bytes on the wire. A compressed first message far
// larger than the limit once inflated must be refused before it is buffered
// whole: the connection is still anonymous at that point.
func TestInitMessageIsBoundedAfterInflation(t *testing.T) {
	s := &Server{options: &Options{}, upgrader: newUpgrader(func(*http.Request) bool { return true })}
	done := make(chan error, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := s.upgrader.Upgrade(w, r, nil)
		if err != nil {
			done <- err
			return
		}
		defer conn.Close()
		done <- s.processWSConn(context.Background(), conn, nil)
	}))
	defer srv.Close()
	d := websocket.Dialer{EnableCompression: true}
	c, _, err := d.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	bomb := `{"AuthToken":"` + strings.Repeat(" ", 8<<20) + `"}` // 8 MiB, a few KB on the wire
	_ = c.WriteMessage(websocket.TextMessage, []byte(bomb))
	select {
	case err := <-done:
		if err == nil || !strings.Contains(err.Error(), "too large") {
			t.Fatalf("got %v, want the init message refused as too large", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("processWSConn never returned")
	}
}
