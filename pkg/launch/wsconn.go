package launch

// A minimal WebSocket (RFC 6455) for the launcher socket (pages.go): the
// handshake, text messages, ping, pong and close. pkg/launch imports only the
// standard library (selfcontained_test.go: the iPhone app vendors it alone),
// so gorilla/websocket, which tmuxtogo's server uses, is not available here.
// No extensions, no subprotocols; a client's frames must be masked, ours are
// not (the test client in pages_test.go masks, through mask).

import (
	"bufio"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const wsGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

const (
	wsContinuation = 0x0
	wsText         = 0x1
	wsBinary       = 0x2
	wsClose        = 0x8
	wsPing         = 0x9
	wsPong         = 0xA
)

// wsConn is one WebSocket connection.
type wsConn struct {
	c         net.Conn
	br        *bufio.Reader
	mask      bool  // our frames are masked (the client side; tests only)
	readLimit int64 // the largest message accepted
	wmu       sync.Mutex
}

func headerHas(h http.Header, name, token string) bool {
	for _, v := range h.Values(name) {
		for _, t := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(t), token) {
				return true
			}
		}
	}
	return false
}

func wsAcceptKey(key string) string {
	sum := sha1.Sum([]byte(key + wsGUID))
	return base64.StdEncoding.EncodeToString(sum[:])
}

// wsAccept completes a WebSocket handshake on w, or answers 400 and returns
// an error when r is not one.
func wsAccept(w http.ResponseWriter, r *http.Request, readLimit int64) (*wsConn, error) {
	key := r.Header.Get("Sec-WebSocket-Key")
	if r.Method != http.MethodGet || !headerHas(r.Header, "Connection", "upgrade") ||
		!headerHas(r.Header, "Upgrade", "websocket") || r.Header.Get("Sec-WebSocket-Version") != "13" || key == "" {
		http.Error(w, "the launcher socket is a WebSocket", http.StatusBadRequest)
		return nil, errors.New("not a WebSocket handshake")
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "cannot take over the connection", http.StatusInternalServerError)
		return nil, errors.New("no hijacker")
	}
	c, brw, err := hj.Hijack()
	if err != nil {
		return nil, err
	}
	_ = c.SetDeadline(time.Time{}) // the HTTP server's read-header bound ends with the handshake
	resp := "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + wsAcceptKey(key) + "\r\n\r\n"
	if _, err := brw.WriteString(resp); err != nil {
		c.Close()
		return nil, err
	}
	if err := brw.Flush(); err != nil {
		c.Close()
		return nil, err
	}
	return &wsConn{c: c, br: brw.Reader, readLimit: readLimit}, nil
}

// ReadMessage returns the next text or binary message, answering pings on
// the way. A close from the other side returns io.EOF.
func (w *wsConn) ReadMessage() ([]byte, error) {
	var msg []byte
	started := false
	for {
		fin, op, payload, err := w.readFrame()
		if err != nil {
			return nil, err
		}
		switch op {
		case wsClose:
			code := payload
			if len(code) > 2 {
				code = code[:2]
			}
			_ = w.writeFrame(wsClose, code, time.Now().Add(time.Second))
			return nil, io.EOF
		case wsPing:
			if err := w.writeFrame(wsPong, payload, time.Now().Add(pageWriteWait)); err != nil {
				return nil, err
			}
		case wsPong:
		case wsText, wsBinary, wsContinuation:
			if (op == wsContinuation) != started {
				return nil, errors.New("websocket: bad fragment")
			}
			started = true
			msg = append(msg, payload...)
			if int64(len(msg)) > w.readLimit {
				return nil, errors.New("websocket: message too long")
			}
			if fin {
				return msg, nil
			}
		default:
			return nil, fmt.Errorf("websocket: opcode %d", op)
		}
	}
}

func (w *wsConn) readFrame() (fin bool, op byte, payload []byte, err error) {
	var h [2]byte
	if _, err = io.ReadFull(w.br, h[:]); err != nil {
		return
	}
	fin, op = h[0]&0x80 != 0, h[0]&0x0f
	masked := h[1]&0x80 != 0
	n := uint64(h[1] & 0x7f)
	switch n {
	case 126:
		var b [2]byte
		if _, err = io.ReadFull(w.br, b[:]); err != nil {
			return
		}
		n = uint64(binary.BigEndian.Uint16(b[:]))
	case 127:
		var b [8]byte
		if _, err = io.ReadFull(w.br, b[:]); err != nil {
			return
		}
		n = binary.BigEndian.Uint64(b[:])
	}
	if n > uint64(w.readLimit) {
		return false, 0, nil, errors.New("websocket: frame too long")
	}
	if masked == w.mask {
		return false, 0, nil, errors.New("websocket: wrong masking") // a client masks, a server does not
	}
	var key [4]byte
	if masked {
		if _, err = io.ReadFull(w.br, key[:]); err != nil {
			return
		}
	}
	payload = make([]byte, n)
	if _, err = io.ReadFull(w.br, payload); err != nil {
		return
	}
	if masked {
		for i := range payload {
			payload[i] ^= key[i%4]
		}
	}
	return
}

// WriteText sends one text message, within deadline.
func (w *wsConn) WriteText(p []byte, deadline time.Time) error {
	return w.writeFrame(wsText, p, deadline)
}

func (w *wsConn) writeFrame(op byte, p []byte, deadline time.Time) error {
	w.wmu.Lock()
	defer w.wmu.Unlock()
	hdr := []byte{0x80 | op, 0}
	switch n := len(p); {
	case n < 126:
		hdr[1] = byte(n)
	case n <= 0xffff:
		hdr[1] = 126
		hdr = binary.BigEndian.AppendUint16(hdr, uint16(n))
	default:
		hdr[1] = 127
		hdr = binary.BigEndian.AppendUint64(hdr, uint64(n))
	}
	body := p
	if w.mask {
		hdr[1] |= 0x80
		var key [4]byte
		_, _ = rand.Read(key[:])
		hdr = append(hdr, key[:]...)
		body = make([]byte, len(p))
		for i := range p {
			body[i] = p[i] ^ key[i%4]
		}
	}
	_ = w.c.SetWriteDeadline(deadline)
	_, err := w.c.Write(append(hdr, body...))
	return err
}

// Close sends a close frame (best effort) and closes the connection.
// A write in progress (to a page that stopped reading) is not waited for.
func (w *wsConn) Close() error {
	if w.wmu.TryLock() {
		_ = w.c.SetWriteDeadline(time.Now().Add(100 * time.Millisecond))
		_, _ = w.c.Write([]byte{0x80 | wsClose, 2, 0x03, 0xe8})
		w.wmu.Unlock()
	}
	return w.c.Close()
}
