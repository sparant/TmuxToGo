package webtty

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"sync"
	"sync/atomic"
)

// WebTTY bridges a PTY slave and its PTY master.
// To support text-based streams and side channel commands such as
// terminal resizing, WebTTY uses an original protocol.
type WebTTY struct {
	// afterInit runs once the initializing messages (the first layout among
	// them) are written, before the connection is read (SetAfterInit).
	afterInit func()

	// PTY Master, which probably a connection to browser
	masterConn Master
	// PTY Slave
	slave Slave

	windowTitle []byte
	permitWrite bool
	columns     int
	rows        int
	reconnect   int // in seconds
	decoder     Decoder

	bufferSize int
	writeMutex sync.Mutex

	// blockedMu guards blockedLogged: the set of message types this connection
	// has already refused for want of `-w`. A read-only browser re-sends the same
	// blocked message on every poll/gesture, so logging each one would bury the
	// log; one line per type per connection says everything the operator needs.
	blockedMu     sync.Mutex
	blockedLogged map[byte]bool

	// Tmux controller for tmux-specific operations
	tmuxCtrl TmuxController

	// layoutSent is the layout this client holds, so the poller can send only
	// what changed. See layout_delta.go.
	layoutSent layoutSent
	// viewSent / panned / panWin: see view.go.
	viewSent viewSent
	panned   atomic.Bool
	panWin   atomic.Value // string: the window the pan was made in

	// captures bounds this connection's capture fan-out: one in-flight
	// CaptureWindows call and a rate limit on the TTL bypass. See tmux.go.
	captures captureLimiter
	// captureSent is what this connection last sent of each window's screen,
	// for capture replies that carry only changed rows (capture_delta.go).
	captureSent sentScreens

	// scrollbacks bounds the OTHER capture path: one in-flight full-buffer read
	// per connection. Separate from `captures` on purpose — a scrollback is
	// unbounded in size and must not be coalesced away silently (see
	// handleScrollbackRequest).
	scrollbacks scrollbackLimiter

	// ctxMu guards runCtx, the context Run was given. Capture goroutines read it
	// to stop working for a connection that has already gone. Set once, in Run;
	// nil when a handler is driven directly (tests), which the readers allow for.
	ctxMu  sync.RWMutex
	runCtx context.Context

	// captureProvider is the SERVER-GLOBAL window-capture store, shared by pointer
	// across every connection (set alongside tmuxCtrl). Kept off the per-connection
	// TmuxController so "one capture per window across all connections" is intrinsic.
	captureProvider CaptureProvider

	// ptySize is the size this connection last gave its pty (0×0 = never), for
	// the scrollback reader to wait until tmux has taken it in (reader.go).
	ptySizeMu sync.Mutex
	ptyCols   int
	ptyRows   int
	// stateWrites is this connection's last based write of each state blob
	// ("state", "common"), for a write chained after it (statewrite.go). Touched
	// only by the goroutine that reads the connection.
	stateWrites map[string]stateWritten
}

// DefaultBufferSize bounds a SINGLE client->server message (wsWrapper.Read
// errors, tearing down the connection, if a message exceeds it) and the
// server->client output chunk size. The old 1024 default meant any paste over
// ~760 raw bytes (base64 inflates 4/3) dropped the WebSocket and lost the input.
// The client now chunks input well under this, so this is headroom + fewer output
// frames.
//
// Exported because the SERVER has to arm the same ceiling on the websocket itself
// (SetReadLimit), one layer below this one, and the two must not drift: a
// transport limit under the buffer size would tear down connections carrying
// messages webtty is perfectly willing to accept.
const DefaultBufferSize = 128 * 1024

// New creates a new instance of WebTTY.
// masterConn is a connection to the PTY master,
// typically it's a websocket connection to a client.
// slave is a PTY slave such as a local command with a PTY.
func New(masterConn Master, slave Slave, options ...Option) (*WebTTY, error) {
	wt := &WebTTY{
		masterConn: masterConn,
		slave:      slave,

		permitWrite: false,
		columns:     0,
		rows:        0,

		bufferSize: DefaultBufferSize,
		decoder:    &NullCodec{},
	}

	for _, option := range options {
		option(wt)
	}

	return wt, nil
}

// Run starts the main process of the WebTTY.
// This method blocks until the context is canceled.
// Note that the master and slave are left intact even
// after the context is canceled. Closing them is caller's
// responsibility.
// If the connection to one end gets closed, returns ErrSlaveClosed or ErrMasterClosed.
func (wt *WebTTY) Run(ctx context.Context) error {
	wt.ctxMu.Lock()
	wt.runCtx = ctx
	wt.ctxMu.Unlock()

	err := wt.sendInitializeMessage()
	if err != nil {
		return fmt.Errorf("failed to send initializing message: %w", err)
	}
	if wt.afterInit != nil {
		wt.afterInit()
	}

	errs := make(chan error, 2)

	go func() {
		errs <- func() error {
			buffer := make([]byte, wt.bufferSize)
			for {
				//base64 length
				effectiveBufferSize := wt.bufferSize - 1
				//max raw data length
				maxChunkSize := int(effectiveBufferSize/4) * 3

				n, err := wt.slave.Read(buffer[:maxChunkSize])
				if err != nil {
					return ErrSlaveClosed
				}

				err = wt.handleSlaveReadEvent(buffer[:n])
				if err != nil {
					return err
				}
			}
		}()
	}()

	go func() {
		errs <- func() error {
			buffer := make([]byte, wt.bufferSize)
			for {
				n, err := wt.masterConn.Read(buffer)
				if err != nil {
					return ErrMasterClosed
				}

				err = wt.handleMasterReadEvent(buffer[:n])
				if err != nil {
					return err
				}
			}
		}()
	}()

	select {
	case <-ctx.Done():
		err = ctx.Err()
	case err = <-errs:
	}

	return err
}

func (wt *WebTTY) sendInitializeMessage() error {
	err := wt.masterWrite(append([]byte{SetWindowTitle}, wt.windowTitle...))
	if err != nil {
		return fmt.Errorf("failed to send window title: %w", err)
	}

	bufSizeMsg, _ := json.Marshal(wt.bufferSize)
	err = wt.masterWrite(append([]byte{SetBufferSize}, bufSizeMsg...))
	if err != nil {
		return fmt.Errorf("failed to send buffer size: %w", err)
	}

	if wt.reconnect > 0 {
		reconnect, _ := json.Marshal(wt.reconnect)
		err := wt.masterWrite(append([]byte{SetReconnect}, reconnect...))
		if err != nil {
			return fmt.Errorf("failed to set reconnect: %w", err)
		}
	}

	// The preferences frame carries this connection's `permitWrite`: the browser
	// has to learn its authority to grey out the controls it may not use. A
	// read-only viewer that is not told is a viewer clicking things that silently
	// do nothing.
	permit, _ := json.Marshal(wt.permitWrite)
	prefs := []byte(`{"permitWrite":` + string(permit) + `}`)
	if err := wt.masterWrite(append([]byte{SetPreferences}, prefs...)); err != nil {
		return fmt.Errorf("failed to set preferences: %w", err)
	}

	// Send the initial tmux layout. The controller read it as it started
	// (tmux.Controller.StartWith), moments ago, so it goes as it is: a second
	// refresh here was the connect's longest step before the first layout. What
	// changed since is the layout watcher's to send, and it only starts once
	// this one is out (AfterInit), with a refresh of its own as it attaches.
	if wt.tmuxCtrl != nil {
		if wt.tmuxCtrl.GetLayout() == nil {
			wt.tmuxCtrl.RefreshLayout()
		}
		if err := wt.SendTmuxLayout(); err != nil {
			// Non-fatal: log and continue
		}
	}

	return nil
}

// connCtx is the context this connection is running under, or nil when Run has
// not been entered (a handler driven directly, as the tests do). Background work
// started per-request uses it to give up when the connection does.
func (wt *WebTTY) connCtx() context.Context {
	wt.ctxMu.RLock()
	defer wt.ctxMu.RUnlock()
	return wt.runCtx
}

func (wt *WebTTY) handleSlaveReadEvent(data []byte) error {
	safeMessage := base64.StdEncoding.EncodeToString(data)
	err := wt.masterWrite(append([]byte{Output}, []byte(safeMessage)...))
	if err != nil {
		return fmt.Errorf("failed to send message to master: %w", err)
	}

	return nil
}

func (wt *WebTTY) masterWrite(data []byte) error {
	wt.writeMutex.Lock()
	defer wt.writeMutex.Unlock()

	_, err := wt.masterConn.Write(data)
	if err != nil {
		return fmt.Errorf("failed to write to master: %w", err)
	}

	return nil
}

func (wt *WebTTY) handleMasterReadEvent(data []byte) error {
	if len(data) == 0 {
		return errors.New("unexpected zero length read from master")
	}

	// The write-authority gate. Enforced HERE, once, before any handler runs, so
	// that no future message type can reach tmux or the filesystem by being added
	// to handleTmuxMessage and nowhere else. See authority.go for the matrix.
	//
	// Blocked messages are dropped, not fatal: returning an error from here unwinds
	// Run -> processWSConn, whose `defer slave.Close()` SIGHUPs the pane's tmux
	// client ([lost tty]). A read-only browser whose optimistic UI sends one
	// forbidden click must not lose its terminal over it — it is told the mode at
	// init and greys those controls out anyway.
	if !wt.permitWrite && requiresWrite(data[0]) {
		wt.logBlocked(data[0])
		return nil
	}

	switch data[0] {
	case Input:
		if len(data) <= 1 {
			return nil
		}

		var decodedBuffer = make([]byte, len(data))
		n, err := wt.decoder.Decode(decodedBuffer, data[1:])
		if err != nil {
			return fmt.Errorf("failed to decode received data: %w", err)
		}

		_, err = wt.slave.Write(decodedBuffer[:n])
		if err != nil {
			return fmt.Errorf("failed to write received data to slave: %w", err)
		}
		// Typing ends a pan: the view follows the cursor again (view.go).
		wt.unpanOnInput()

	case Ping:
		err := wt.masterWrite([]byte{Pong})
		if err != nil {
			return fmt.Errorf("failed to return Pong message to master: %w", err)
		}

	case SetEncoding:
		switch string(data[1:]) {
		case "base64":
			wt.decoder = base64.StdEncoding
		case "null":
			wt.decoder = NullCodec{}
		}

	case ResizeTerminal:
		if wt.columns != 0 && wt.rows != 0 {
			break
		}

		if len(data) <= 1 {
			return errors.New("received malformed remote command for terminal resize: empty payload")
		}

		var args argResizeTerminal
		err := json.Unmarshal(data[1:], &args)
		if err != nil {
			return fmt.Errorf("received malformed data for terminal resize: %w", err)
		}
		rows := wt.rows
		if rows == 0 {
			rows = int(args.Rows)
		}

		columns := wt.columns
		if columns == 0 {
			columns = int(args.Columns)
		}

		wt.slave.ResizeTerminal(columns, rows)
		wt.ptySizeMu.Lock()
		wt.ptyCols, wt.ptyRows = columns, rows
		wt.ptySizeMu.Unlock()

	default:
		// Check if it's a tmux message
		if isTmuxMessage(data[0]) {
			return wt.handleTmuxMessage(data[0], data[1:])
		}
		return fmt.Errorf("unknown message type `%c`", data[0])
	}

	return nil
}

// logBlocked reports the first refusal of each message type on this connection.
//
// Input is deliberately silent: it arrives once per keystroke, so a read-only
// viewer resting a finger on a key would write the log a line at a time, and
// "clients cannot type" is what the flag has always meant — it needs no notice.
// Everything else is a control the browser offered and the server refused, which
// is worth exactly one line saying which flag turns it on.
func (wt *WebTTY) logBlocked(msgType byte) {
	if msgType == Input {
		return
	}
	wt.blockedMu.Lock()
	defer wt.blockedMu.Unlock()
	if wt.blockedLogged == nil {
		wt.blockedLogged = map[byte]bool{}
	}
	if wt.blockedLogged[msgType] {
		return
	}
	wt.blockedLogged[msgType] = true
	log.Printf("read-only server: refusing %q messages from this client (start tmuxtogo with -w to permit writes)", msgType)
}

type argResizeTerminal struct {
	Columns float64
	Rows    float64
}
