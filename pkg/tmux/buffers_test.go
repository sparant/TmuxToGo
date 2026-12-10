package tmux

import (
	"fmt"
	"strings"
	"testing"
)

// fakeBuffers is a tiny in-memory tmux paste-buffer server behind the runner
// seam: list-buffers / show-buffer / set-buffer / delete-buffer, newest first.
type fakeBuffers struct {
	bufs  []BufferRef
	text  map[string]string
	next  int
	clock int64
	calls [][]string
	opts  map[string]string // server options, for the ring
}

func newFakeBuffers() *fakeBuffers { return &fakeBuffers{text: map[string]string{}} }

func (f *fakeBuffers) run(args ...string) (string, error) {
	// A command list (`a ; b ; c`): run each and join the output, as tmux does.
	for i, a := range args {
		if a == ";" {
			first, err := f.run(args[:i]...)
			if err != nil {
				return first, err
			}
			rest, err := f.run(args[i+1:]...)
			return first + rest, err
		}
	}
	f.calls = append(f.calls, args)
	if f.opts == nil {
		f.opts = map[string]string{}
	}
	switch args[0] {
	case "show-options":
		if v, ok := f.opts[args[len(args)-1]]; ok {
			return v + "\n", nil
		}
		return "", nil
	case "set-option":
		name := args[len(args)-1]
		if args[1] == "-su" {
			delete(f.opts, name)
			return "", nil
		}
		f.opts[args[len(args)-2]] = name
		return "", nil
	case "display-message":
		return args[len(args)-1] + "\n", nil
	case "list-buffers":
		var b strings.Builder
		for _, r := range f.bufs {
			fmt.Fprintf(&b, "%d\t%d\t%s\n", r.Created, r.Size, r.Name)
		}
		return b.String(), nil
	case "show-buffer":
		t, ok := f.text[args[2]]
		if !ok {
			return "", fmt.Errorf("no buffer")
		}
		return t, nil
	case "set-buffer":
		name, text := "", ""
		for i := 1; i < len(args); i++ {
			if args[i] == "-b" {
				name = args[i+1]
				i++
				continue
			}
			if args[i] == "--" {
				text = args[i+1]
				break
			}
		}
		f.clock++
		if name == "" {
			name = fmt.Sprintf("buffer%d", f.next)
			f.next++
		}
		for i, r := range f.bufs {
			if r.Name == name {
				f.bufs = append(f.bufs[:i], f.bufs[i+1:]...)
				break
			}
		}
		f.bufs = append([]BufferRef{{Name: name, Created: f.clock, Size: len(text)}}, f.bufs...)
		f.text[name] = text
		return "", nil
	case "delete-buffer":
		for i, r := range f.bufs {
			if r.Name == args[2] {
				f.bufs = append(f.bufs[:i], f.bufs[i+1:]...)
				delete(f.text, args[2])
				return "", nil
			}
		}
		return "", fmt.Errorf("no buffer")
	}
	return "", fmt.Errorf("unexpected %v", args)
}

func (f *fakeBuffers) count(cmd string) int {
	n := 0
	for _, c := range f.calls {
		if c[0] == cmd {
			n++
		}
	}
	return n
}

func TestParseBuffers(t *testing.T) {
	got := parseBuffers("10\t5\tbuffer1\n9\t3\tname\twith tab\nbad line\nx\t1\tb\n\n")
	if len(got) != 2 || got[0] != (BufferRef{"buffer1", 10, 5}) || got[1] != (BufferRef{"name\twith tab", 9, 3}) {
		t.Fatalf("parseBuffers = %#v", got)
	}
	if empty := parseBuffers(""); empty == nil || len(empty) != 0 {
		t.Fatalf("no buffers must parse to an empty, non-nil list: %#v", empty)
	}
}

func TestSetBufferMakesAnAutomaticBuffer(t *testing.T) {
	f := newFakeBuffers()
	c := newControllerWithRunner("s", false, "", f.run)
	ref, err := c.SetBuffer("-starts with a dash")
	if err != nil || ref.Name != "buffer0" || f.text["buffer0"] != "-starts with a dash" {
		t.Fatalf("new buffer: %v %#v %#v", err, ref, f.text)
	}
	for _, call := range f.calls {
		if call[0] == "set-buffer" {
			for _, a := range call {
				if a == "-b" {
					t.Fatalf("tmuxtogo must only make automatic buffers (tmux trims those): %v", call)
				}
			}
		}
	}
}

// A tmux yank makes its buffer, then the browser hears the copy over OSC 52 and
// stores it: that second write must find the yank's buffer, not make a twin.
func TestSetBufferReusesARecentIdenticalBuffer(t *testing.T) {
	f := newFakeBuffers()
	c := newControllerWithRunner("s", false, "", f.run)
	f.run("set-buffer", "--", "yanked text")
	sets := f.count("set-buffer")
	ref, err := c.SetBuffer("yanked text")
	if err != nil || ref.Name != "buffer0" || len(f.bufs) != 1 || f.count("set-buffer") != sets {
		t.Fatalf("duplicate was written: %v %#v %#v", err, ref, f.bufs)
	}
	// Different text of the same size is still a new buffer.
	ref, _ = c.SetBuffer("yanked TEXT")
	if ref.Name != "buffer1" || len(f.bufs) != 2 {
		t.Fatalf("same-size different text must be new: %#v %#v", ref, f.bufs)
	}
}

func TestSetBufferRefusesEmptyAndOversize(t *testing.T) {
	c := newControllerWithRunner("s", false, "", newFakeBuffers().run)
	if _, err := c.SetBuffer(""); err == nil {
		t.Fatal("empty text must be refused")
	}
	if _, err := c.SetBuffer(strings.Repeat("x", MaxSharedBuffer+1)); err == nil {
		t.Fatal("text over the argv-safe cap must be refused")
	}
}

func TestDeleteBufferToleratesAlreadyGone(t *testing.T) {
	f := newFakeBuffers()
	c := newControllerWithRunner("s", false, "", f.run)
	f.run("set-buffer", "--", "a")
	if err := c.DeleteBuffer("buffer0"); err != nil || len(f.bufs) != 0 {
		t.Fatalf("delete: %v %#v", err, f.bufs)
	}
	if err := c.DeleteBuffer("buffer0"); err != nil {
		t.Fatalf("deleting a buffer that is already gone must not fail: %v", err)
	}
}
