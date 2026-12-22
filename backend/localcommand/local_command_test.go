package localcommand

import (
	"bytes"
	"reflect"
	"testing"
	"time"

	"tmuxtogo/server"
	"tmuxtogo/webtty"
)

func TestNewFactory(t *testing.T) {
	factory, err := NewFactory("/bin/false", []string{}, &Options{CloseSignal: 123, CloseTimeout: 321})
	if err != nil {
		t.Errorf("NewFactory() returned error")
		return
	}
	if factory.command != "/bin/false" {
		t.Errorf("factory.command = %v, expected %v", factory.command, "/bin/false")
	}
	if !reflect.DeepEqual(factory.argv, []string{}) {
		t.Errorf("factory.argv = %v, expected %v", factory.argv, []string{})
	}
	if !reflect.DeepEqual(factory.options, &Options{CloseSignal: 123, CloseTimeout: 321}) {
		t.Errorf("factory.options = %v, expected %v", factory.options, &Options{})
	}

	slave, _ := factory.New(nil, nil, server.TermSize{})
	lcmd := slave.(*LocalCommand)
	if lcmd.closeSignal != 123 {
		t.Errorf("lcmd.closeSignal = %v, expected %v", lcmd.closeSignal, 123)
	}
	if lcmd.closeTimeout != time.Second*321 {
		t.Errorf("lcmd.closeTimeout = %v, expected %v", lcmd.closeTimeout, time.Second*321)
	}
}

func TestFactoryNew(t *testing.T) {
	factory, err := NewFactory("/bin/cat", []string{}, &Options{})
	if err != nil {
		t.Errorf("NewFactory() returned error")
		return
	}

	slave, err := factory.New(nil, nil, server.TermSize{})
	if err != nil {
		t.Errorf("factory.New() returned error")
		return
	}

	writeBuf := []byte("foobar\n")
	n, err := slave.Write(writeBuf)
	if err != nil {
		t.Errorf("write() failed: %v", err)
		return
	}
	if n != 7 {
		t.Errorf("Unexpected write length. n = %d, expected n = %d", n, 7)
		return
	}

	// Local echo is on, so we get the output twice:
	// Once because we're "typing" it, and once more
	// repeated back to us by `cat`. Also, \r\n
	// because we're a terminal.
	expectedBuf := []byte("foobar\r\nfoobar\r\n")
	readBuf := make([]byte, 1024)
	var totalRead int
	for totalRead < 16 {
		n, err = slave.Read(readBuf[totalRead:])
		if err != nil {
			t.Errorf("read() failed: %v", err)
			return
		}
		totalRead += n
	}
	if totalRead != 16 {
		t.Errorf("Unexpected read length. totalRead = %d, expected totalRead = %d", totalRead, 16)
		return
	}
	if !bytes.Equal(readBuf[:totalRead], expectedBuf) {
		t.Errorf("unexpected output from slave: got %v, expected %v", readBuf[:totalRead], expectedBuf)
	}
	err = slave.Close()
	if err != nil {
		t.Errorf("close() failed: %v", err)
		return
	}

}

// The server type-asserts its slave to webtty.SizeReasserter; a renamed or
// re-signatured method would silently turn the window-switch resize off.
var _ webtty.SizeReasserter = (*LocalCommand)(nil)

// ReassertSize must reach the pty's foreground process even though the size it
// sets is the one the pty already has (which on its own raises no SIGWINCH).
func TestReassertSizeSignalsTheForegroundProcess(t *testing.T) {
	lcmd, err := New("/bin/sh", []string{"-c",
		`trap 'echo GOT-WINCH' WINCH; echo READY; while :; do sleep 0.05; done`}, nil)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	defer lcmd.Close()

	chunks := make(chan []byte, 64)
	go func() {
		for {
			buf := make([]byte, 256)
			n, err := lcmd.Read(buf)
			if n > 0 {
				chunks <- buf[:n]
			}
			if err != nil {
				close(chunks)
				return
			}
		}
	}()
	var out bytes.Buffer
	waitFor := func(marker string) bool {
		timeout := time.After(5 * time.Second)
		for !bytes.Contains(out.Bytes(), []byte(marker)) {
			select {
			case c, ok := <-chunks:
				if !ok {
					return false
				}
				out.Write(c)
			case <-timeout:
				return false
			}
		}
		return true
	}
	if !waitFor("READY\r\n") {
		t.Fatalf("shell never got ready: %q", out.String())
	}
	if err := lcmd.ResizeTerminal(80, 24); err != nil {
		t.Fatalf("ResizeTerminal: %v", err)
	}
	out.Reset()
	if err := lcmd.ReassertSize(); err != nil {
		t.Fatalf("ReassertSize: %v", err)
	}
	if !waitFor("GOT-WINCH") {
		t.Fatalf("no SIGWINCH reached the shell: %q", out.String())
	}
}
