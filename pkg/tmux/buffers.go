package tmux

// tmux paste buffers as the shared clipboard list.
//
// The browser's copy-buffer panel used to keep its clips per tab. They now live in
// tmux's own buffer list, so every browser on the server — and plain tmux's
// paste-buffer / choose-buffer — sees the same clips. Only the LIST (name,
// creation time, size) rides the layout push; a clip's text is fetched on demand
// (TmuxBufferRequest), so a big copy is never re-sent twice a second.

import (
	"fmt"
	"strconv"
	"strings"
)

// BufferRef is one tmux paste buffer, as listed (no contents).
type BufferRef struct {
	Name    string `json:"name"`
	Created int64  `json:"created"`
	Size    int    `json:"size"`
}

// MaxSharedBuffer is the largest clip webtmux WRITES into tmux. set-buffer takes
// the text as one argv element, and Linux caps a single argument at 128 KiB
// (MAX_ARG_STRLEN). Bigger copies stay in the browser tab that made them.
const MaxSharedBuffer = 100 * 1024

// MaxReadBuffer is the largest buffer webtmux READS back for the panel. tmux's own
// yanks can be any size (a whole scrollback); past this the panel skips the buffer
// rather than ship megabytes to every browser. tmux still has it.
const MaxReadBuffer = 1024 * 1024

// The name goes LAST so a buffer named with a tab in it (set-buffer -b allows
// anything) still parses: the first two fields are numbers.
const buffersFormat = "#{buffer_created}\t#{buffer_size}\t#{buffer_name}"

// parseBuffers reads list-buffers output, in tmux's order (most recent first).
// Malformed lines are skipped.
func parseBuffers(out string) []BufferRef {
	refs := make([]BufferRef, 0)
	for _, line := range strings.Split(out, "\n") {
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "\t", 3)
		if len(parts) != 3 || parts[2] == "" {
			continue
		}
		created, err1 := strconv.ParseInt(parts[0], 10, 64)
		size, err2 := strconv.Atoi(parts[1])
		if err1 != nil || err2 != nil {
			continue
		}
		refs = append(refs, BufferRef{Name: parts[2], Created: created, Size: size})
	}
	return refs
}

// ListBuffers returns every paste buffer on the server, most recent first. An
// empty server returns an empty (non-nil) slice; tmux reports "no buffers" as
// success with no output.
func (c *Controller) ListBuffers() ([]BufferRef, error) {
	out, err := c.runTmux("list-buffers", "-F", buffersFormat)
	if err != nil {
		return nil, err
	}
	return parseBuffers(out), nil
}

// ReadBuffer returns one buffer's contents, verbatim.
func (c *Controller) ReadBuffer(name string) (string, error) {
	if name == "" {
		return "", fmt.Errorf("no buffer name")
	}
	return c.runTmux("show-buffer", "-b", name)
}

// SetBuffer stores text in tmux as a new automatic buffer and returns it —
// UNLESS one of the newest few already holds exactly this text, which it returns
// instead. That is not an optimisation: a tmux yank creates its buffer and then
// tells the browser about the copy (OSC 52), and the browser records every copy
// it hears of. Without the check every copy-mode yank would be listed twice.
//
// Always automatic (never `-b name`): a named buffer is exempt from tmux's
// buffer-limit, and webtmux must not make clips that tmux will never trim. The
// panel's "reuse the pasted slot" is a new buffer plus a delete of the old one
// (see the TmuxBufferAction handler), not an overwrite.
func (c *Controller) SetBuffer(text string) (BufferRef, error) {
	if text == "" {
		return BufferRef{}, fmt.Errorf("empty buffer")
	}
	if len(text) > MaxSharedBuffer {
		return BufferRef{}, fmt.Errorf("buffer too large to share (%d bytes, cap %d)", len(text), MaxSharedBuffer)
	}
	if refs, err := c.ListBuffers(); err == nil {
		for i, r := range refs {
			if i >= 3 {
				break
			}
			if r.Size != len(text) {
				continue
			}
			if got, err := c.ReadBuffer(r.Name); err == nil && got == text {
				return r, nil
			}
		}
	}
	// `--` so a clip that starts with "-" is data, not a flag.
	if _, err := c.runTmux("set-buffer", "--", text); err != nil {
		return BufferRef{}, err
	}
	refs, err := c.ListBuffers()
	if err != nil {
		return BufferRef{}, err
	}
	if len(refs) == 0 {
		return BufferRef{}, fmt.Errorf("no buffer after set")
	}
	// A new automatic buffer is the most recent one.
	return refs[0], nil
}

// DeleteBuffer removes one buffer. Deleting one that is already gone is not an
// error: another browser (or tmux's buffer-limit) got there first.
func (c *Controller) DeleteBuffer(name string) error {
	if name == "" {
		return fmt.Errorf("no buffer name")
	}
	refs, err := c.ListBuffers()
	if err == nil {
		found := false
		for _, r := range refs {
			if r.Name == name {
				found = true
				break
			}
		}
		if !found {
			return nil
		}
	}
	_, err = c.runTmux("delete-buffer", "-b", name)
	return err
}
