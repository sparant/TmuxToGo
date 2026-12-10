package connlog

import (
	"context"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
)

// Dir is where logs go on the host, under the home directory.
const Dir = ".local/state/tmuxtogo/client-logs"

// Keep is how many logs the host keeps; the exec that writes one deletes older ones.
const Keep = 50

// UploadTimeout bounds one upload: it must never hold anything up.
const UploadTimeout = 8 * time.Second

// Runner runs a remote command with stdin, as a session on the connection that is
// already up: it must not dial and must not close the connection when ctx ends
// (sshx.Transport.RunOnCurrent).
type Runner interface {
	RunQuiet(ctx context.Context, remote string, stdin io.Reader) error
}

var reSlug = regexp.MustCompile(`[^a-z0-9]+`)

// Slug makes a device name file-name safe: lower case, letters and digits, dashes.
func Slug(name string) string {
	s := strings.Trim(reSlug.ReplaceAllString(strings.ToLower(name), "-"), "-")
	if len(s) > 32 {
		s = strings.Trim(s[:32], "-")
	}
	if s == "" {
		s = "device"
	}
	return s
}

var reOutcome = regexp.MustCompile(`[^a-z-]+`)

// FileName is "<yyyyMMdd-HHmmss>-<device slug>-<outcome>.log", the time in now's zone.
func FileName(now time.Time, device, outcome string) string {
	return fmt.Sprintf("%s-%s-%s.log", now.Format("20060102-150405"), Slug(device), reOutcome.ReplaceAllString(outcome, ""))
}

// Command is the remote command that stores stdin as file in the log directory and
// keeps the newest Keep logs. file must come from FileName (letters, digits, dashes
// and one dot: nothing needs quoting). The file is written under a temporary name
// and renamed, so a half-sent log (the connection died) is never left behind under
// a real name.
func Command(file string) (string, error) {
	if !regexp.MustCompile(`^[a-z0-9-]+\.log$`).MatchString(file) {
		return "", fmt.Errorf("connlog: unsafe file name %q", file)
	}
	return fmt.Sprintf(
		`d="$HOME/%[1]s"; mkdir -p "$d" && cat > "$d/.%[2]s.part" && mv "$d/.%[2]s.part" "$d/%[2]s" && `+
			`{ ls -1t "$d"/*.log 2>/dev/null | sed '1,%[3]dd' | while IFS= read -r f; do rm -f -- "$f"; done; true; }`,
		Dir, file, Keep), nil
}

// Upload writes the story to the host through r: a short timeout, and on success
// the story is over (the next starts after it). It returns the file name written.
// A failure leaves the story open, so the next success includes it.
func (r *Recorder) Upload(ctx context.Context, run Runner, device string) (string, error) {
	return r.UploadAs(ctx, run, device, "", false)
}

// UploadAs is Upload with the outcome tag given (file name and header) instead of
// derived from the events; "" derives it. force sends even when saving on the host is
// off (a person pressed "Send Connection Log").
func (r *Recorder) UploadAs(ctx context.Context, run Runner, device, outcome string, force bool) (string, error) {
	if !force && !r.Enabled() {
		return "", errors.New("saving connection logs on the host is off")
	}
	story := r.Story()
	now := r.now()
	if outcome == "" {
		outcome = Outcome(story.Events)
	}
	file := FileName(now, device, outcome)
	cmd, err := Command(file)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, UploadTimeout)
	defer cancel()
	began := time.Now()
	if err := run.RunQuiet(ctx, cmd, strings.NewReader(Format(story, outcome, now))); err != nil {
		r.Addf("upload", "failed after %dms: %v", time.Since(began).Milliseconds(), err)
		r.SetLast(fmt.Sprintf("last save failed at %s: %v", now.Format("15:04:05"), err))
		return "", err
	}
	r.MarkUploaded(story)
	r.Addf("upload", "saved %s in %dms", file, time.Since(began).Milliseconds())
	r.SetLast(fmt.Sprintf("last saved %s", file))
	return file, nil
}
