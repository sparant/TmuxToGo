package tmux

// Captures as tmux paste buffers.
//
// A capture (the scrollback reader's copy of a window's whole buffer) lives in a
// NAMED tmux paste buffer, so it survives a page refresh, is the same in every
// browser (and the iPhone app) on the server, and shows in plain tmux's
// choose-buffer. The name carries everything the page needs to list it:
//
//	tmuxtogo-cap-w<window number>-<unix milliseconds>-<window name, sanitized>
//
// for example `tmuxtogo-cap-w12-1731942000123-build-logs`. The window number is
// the digits of tmux's window id (@12), so captures group per window; the
// milliseconds make the name unique and order captures; the trailing slug is
// only a label for people using tmux (and the title of a capture whose window
// has since closed). The BROWSER chooses the name, so it can refer to the
// capture (a mark's `cap`) before tmux has made the buffer; the server only
// checks that a name has this shape.
//
// Named buffers are exempt from tmux's buffer-limit, so they are never evicted;
// only a forget (delete-buffer) removes one. Their text is -e (colours) and -J
// (logical lines), exactly what the reader draws.

import (
	"regexp"
	"strconv"
	"strings"
)

// CapturePrefix starts every capture buffer's name; the copy-buffer panel hides
// buffers that carry it.
const CapturePrefix = "tmuxtogo-cap-"

var captureNamePattern = regexp.MustCompile(`^tmuxtogo-cap-w([0-9]{1,9})-([0-9]{10,16})-([A-Za-z0-9._-]{0,40})$`)

// IsCaptureName says whether name is a capture buffer's.
func IsCaptureName(name string) bool {
	return strings.HasPrefix(name, CapturePrefix)
}

// ParseCaptureName splits a capture name into its window id ("@12"), creation
// time (unix milliseconds) and label. ok is false for any other name.
func ParseCaptureName(name string) (windowID string, ms int64, slug string, ok bool) {
	m := captureNamePattern.FindStringSubmatch(name)
	if m == nil {
		return "", 0, "", false
	}
	ms, err := strconv.ParseInt(m[2], 10, 64)
	if err != nil {
		return "", 0, "", false
	}
	return "@" + m[1], ms, m[3], true
}

// CaptureName builds a capture's name from a window id, a time and a window name.
func CaptureName(windowID string, ms int64, title string) (string, bool) {
	num := strings.TrimPrefix(windowID, "@")
	if _, err := strconv.ParseUint(num, 10, 32); err != nil || len(num) > 9 {
		return "", false
	}
	return CapturePrefix + "w" + num + "-" + strconv.FormatInt(ms, 10) + "-" + CaptureSlug(title), true
}

// CaptureSlug turns a window name into the label of a capture name: letters,
// digits, '.' and '_' kept, anything else a '-', runs of '-' collapsed, trimmed
// and cut to 40 characters.
func CaptureSlug(title string) string {
	var b strings.Builder
	dash := false
	for _, r := range title {
		ok := r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '.' || r == '_'
		if ok {
			b.WriteRune(r)
			dash = false
		} else if !dash && b.Len() > 0 {
			b.WriteByte('-')
			dash = true
		}
	}
	s := strings.TrimRight(b.String(), "-")
	if len(s) > 40 {
		s = strings.TrimRight(s[:40], "-")
	}
	return s
}
