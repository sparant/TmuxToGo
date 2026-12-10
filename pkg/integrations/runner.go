package integrations

import (
	"archive/tar"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"sort"
	"strings"
	"time"

	intfs "tmuxtogo/integrations"
	"tmuxtogo/pkg/launch"
)

// Transport is how the runner reaches a machine: any launch.Transport.
type Transport = launch.Transport

// State is what detect says about a machine.
type State string

const (
	Missing       State = "missing"        // not set up
	Current       State = "current"        // set up, this version
	Outdated      State = "outdated"       // set up, an older payload
	Modified      State = "modified"       // set up, then edited by the user
	Broken        State = "broken"         // set up, but not working (or a file we cannot parse)
	Newer         State = "newer"          // the machine has a newer payload than this launcher carries
	NotApplicable State = "not-applicable" // a required tool is missing, or the manifest's applies test is false
)

var states = map[State]bool{Missing: true, Current: true, Outdated: true, Modified: true, Broken: true, Newer: true, NotApplicable: true}

// Result is one integration's state on one machine.
type Result struct {
	ID, Name  string
	State     State
	Carried   string   // the version this launcher carries
	Installed string   // the payload version on the machine, "" if none
	Detail    []string // detect's detail lines
	Declined  bool     // the user said "never on this machine"
	Skipped   string   // Apply: why nothing was run ("already current", "machine has a newer version")
	Err       error    // the check itself failed (timeout, bad answer, script error)
}

// Errors the runner returns.
var (
	ErrUnknown       = errors.New("unknown integration")
	ErrNotApplicable = errors.New("integration does not apply to this machine")
	ErrNewer         = errors.New("the machine has a newer version; not downgrading")
	ErrNoVerify      = errors.New("integration has no verify.sh")
)

// StepError is a failed step with the tail of what the script said on stderr.
type StepError struct {
	ID, Step string
	Err      error
	Stderr   string
}

func (e *StepError) Error() string {
	s := fmt.Sprintf("%s: %s failed: %v", e.ID, e.Step, e.Err)
	if e.Stderr != "" {
		s += ": " + e.Stderr
	}
	return s
}
func (e *StepError) Unwrap() error { return e.Err }

// Set is a collection of integrations to run.
type Set struct {
	FS      fs.FS // holds <id>/manifest, <id>/*.sh, <id>/files/…, and gate.sh at its root
	Log     func(string)
	Now     func() time.Time
	Timeout time.Duration // per round trip to the machine; default 60s
}

// New returns a Set over fsys.
func New(fsys fs.FS) *Set { return &Set{FS: fsys, Now: time.Now, Timeout: 60 * time.Second} }

// Default is the set embedded in this build.
var Default = New(intfs.FS)

// Supported lists what the embedded set offers; the toy `example` is never offered.
func Supported() ([]Manifest, error) { return Default.Supported() }

// Check, Changes, ChangesRemove, Apply, Remove, Verify, Decline, Undecline, State
// on the embedded set.
func Check(ctx context.Context, t Transport, ids ...string) []Result {
	return Default.Check(ctx, t, ids...)
}
func Changes(ctx context.Context, t Transport, id string) (string, error) {
	return Default.Changes(ctx, t, id)
}
func ChangesRemove(ctx context.Context, t Transport, id string) (string, error) {
	return Default.ChangesRemove(ctx, t, id)
}
func Apply(ctx context.Context, t Transport, id, by string) (Result, error) {
	return Default.Apply(ctx, t, id, by)
}
func Remove(ctx context.Context, t Transport, id string) (Result, error) {
	return Default.Remove(ctx, t, id)
}
func Verify(ctx context.Context, t Transport, id string) (VerifyResult, error) {
	return Default.Verify(ctx, t, id)
}
func Decline(ctx context.Context, t Transport, id string) error { return Default.Decline(ctx, t, id) }
func Undecline(ctx context.Context, t Transport, id string) error {
	return Default.Undecline(ctx, t, id)
}

// Integration is one loaded integration.
type Integration struct {
	Manifest
	scripts map[string]string // detect, apply, remove, verify -> text
}

func (s *Set) logf(t Transport, id, format string, a ...any) {
	if s.Log != nil {
		s.Log(fmt.Sprintf("integrations %s %s: %s", t.Target(), id, fmt.Sprintf(format, a...)))
	}
}

// Supported lists the integrations in the set, by id, without `example`.
func (s *Set) Supported() ([]Manifest, error) {
	ents, err := fs.ReadDir(s.FS, ".")
	if err != nil {
		return nil, err
	}
	var out []Manifest
	for _, e := range ents {
		if !e.IsDir() || e.Name() == "example" {
			continue
		}
		in, err := s.Load(e.Name())
		if err != nil {
			if errors.Is(err, ErrUnknown) {
				continue // a folder without a manifest is not an integration
			}
			return nil, err
		}
		out = append(out, in.Manifest)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

// Load reads one integration (any folder, `example` included).
func (s *Set) Load(id string) (*Integration, error) {
	if !idRE.MatchString(id) {
		return nil, fmt.Errorf("%w: %q", ErrUnknown, id)
	}
	data, err := fs.ReadFile(s.FS, path.Join(id, "manifest"))
	if err != nil {
		return nil, fmt.Errorf("%w: %q", ErrUnknown, id)
	}
	m, err := ParseManifest(data)
	if err != nil {
		return nil, fmt.Errorf("integration %s: %w", id, err)
	}
	if m.ID != id {
		return nil, fmt.Errorf("integration %s: manifest id is %q, must match the folder", id, m.ID)
	}
	in := &Integration{Manifest: m, scripts: map[string]string{}}
	for _, name := range []string{"detect", "apply", "remove", "verify"} {
		b, err := fs.ReadFile(s.FS, path.Join(id, name+".sh"))
		if err != nil {
			if name == "verify" {
				continue
			}
			return nil, fmt.Errorf("integration %s: %s.sh is required: %w", id, name, err)
		}
		in.scripts[name] = string(b)
	}
	return in, nil
}

// ---- shell plumbing -------------------------------------------------------

func shq(s string) string { return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'" }

const (
	dataRel   = ".local/share/tmuxtogo/integrations"
	stageRel  = ".local/state/tmuxtogo/stage"
	backupRel = ".local/state/tmuxtogo/backups"
)

func (s *Set) timeout() time.Duration {
	if s.Timeout > 0 {
		return s.Timeout
	}
	return 60 * time.Second
}

func (s *Set) wrap(ctx context.Context, step string, err error, c context.Context) error {
	if err == nil {
		return nil
	}
	if errors.Is(c.Err(), context.DeadlineExceeded) && ctx.Err() == nil {
		return fmt.Errorf("%s timed out after %s", step, s.timeout())
	}
	return err
}

// run runs a shell snippet (through sh -c, so the target's login shell does not matter).
func (s *Set) run(ctx context.Context, t Transport, step, snippet string) (stdout, stderr string, err error) {
	c, cancel := context.WithTimeout(ctx, s.timeout())
	defer cancel()
	stdout, stderr, err = t.Run(c, "sh -c "+shq(snippet))
	return stdout, stderr, s.wrap(ctx, step, err, c)
}

func (s *Set) runStdin(ctx context.Context, t Transport, step, snippet string, in io.Reader) error {
	c, cancel := context.WithTimeout(ctx, s.timeout())
	defer cancel()
	stderr, err := t.RunWithStdin(c, "sh -c "+shq(snippet), in)
	if err = s.wrap(ctx, step, err, c); err != nil {
		return fmt.Errorf("%s: %w: %s", step, err, tail(stderr))
	}
	return nil
}

// tail keeps the last lines of a script's stderr, enough to say what went wrong.
func tail(s string) string {
	s = strings.TrimSpace(s)
	const maxBytes = 1500
	if len(s) > maxBytes {
		s = "…" + s[len(s)-maxBytes:]
	}
	lines := strings.Split(s, "\n")
	if len(lines) > 12 {
		lines = append([]string{"…"}, lines[len(lines)-12:]...)
	}
	return strings.Join(lines, "\n")
}

// payload is the tar shipped to the machine: files/ at its root, plus VERSION.
func (s *Set) payload(in *Integration) ([]byte, int, error) {
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	mod := time.Unix(0, 0)
	n := 0
	put := func(name string, mode int64, data []byte, dir bool) error {
		h := &tar.Header{Name: name, Mode: mode, ModTime: mod, Size: int64(len(data)), Typeflag: tar.TypeReg}
		if dir {
			h.Typeflag, h.Size, h.Name = tar.TypeDir, 0, name+"/"
		}
		if err := tw.WriteHeader(h); err != nil {
			return err
		}
		_, err := tw.Write(data)
		return err
	}
	root := path.Join(in.ID, "files")
	if _, err := fs.Stat(s.FS, root); err == nil {
		err := fs.WalkDir(s.FS, root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			rel := strings.TrimPrefix(strings.TrimPrefix(p, root), "/")
			if rel == "" {
				return nil
			}
			if d.IsDir() {
				return put(rel, 0o755, nil, true)
			}
			data, err := fs.ReadFile(s.FS, p)
			if err != nil {
				return err
			}
			mode := int64(0o644)
			if strings.HasSuffix(rel, ".sh") {
				mode = 0o755
			}
			n++
			return put(rel, mode, data, false)
		})
		if err != nil {
			return nil, 0, err
		}
	}
	if err := put("VERSION", 0o644, []byte(in.Version+"\n"), false); err != nil {
		return nil, 0, err
	}
	if err := tw.Close(); err != nil {
		return nil, 0, err
	}
	return buf.Bytes(), n + 1, nil
}

// stage ships the carried payload to the machine's staging folder.
func (s *Set) stage(ctx context.Context, t Transport, in *Integration) error {
	data, n, err := s.payload(in)
	if err != nil {
		return err
	}
	s.logf(t, in.ID, "ship payload (%d files, %d bytes)", n, len(data))
	snippet := `S="$HOME/` + stageRel + `/` + in.ID + `"; rm -rf "$S" && mkdir -p "$S" && tar -xf - -C "$S"`
	if err := s.runStdin(ctx, t, "ship payload", snippet, bytes.NewReader(data)); err != nil {
		return &StepError{ID: in.ID, Step: "ship payload", Err: errors.New(err.Error())}
	}
	return nil
}

func (s *Set) unstage(ctx context.Context, t Transport, id string) {
	s.run(ctx, t, "clean up", `rm -rf "$HOME/`+stageRel+`/`+id+`"`)
}

type srcKind int

const (
	srcInstalled srcKind = iota // TTG_INT_SRC = TTG_INT_DIR
	srcStaged                   // TTG_INT_SRC = the staged copy of the carried payload
)

type execOpts struct {
	src   srcKind
	dry   bool
	gate  bool
	stamp string
}

// exec runs one script with the documented environment and returns its output.
func (s *Set) exec(ctx context.Context, t Transport, in *Integration, name string, o execOpts) (stdout, stderr string, err error) {
	dir := `"$HOME/` + dataRel + `/` + in.ID + `"`
	src := dir
	if o.src == srcStaged {
		src = `"$HOME/` + stageRel + `/` + in.ID + `"`
	}
	dry := "0"
	if o.dry {
		dry = "1"
	}
	script := in.scripts[name]
	if o.gate {
		g, err := fs.ReadFile(s.FS, "gate.sh")
		if err != nil {
			return "", "", fmt.Errorf("gate.sh is missing from the integration set: %w", err)
		}
		script = string(g) + "\n" + script
	}
	var b strings.Builder
	fmt.Fprintf(&b, "TTG_INT_DIR=%s\nTTG_INT_SRC=%s\n", dir, src)
	fmt.Fprintf(&b, "TTG_INT_VERSION=%s\nTTG_INT_DRYRUN=%s\n", shq(in.Version), dry)
	fmt.Fprintf(&b, "TTG_INT_BACKUP=\"$HOME/%s/%s/%s\"\n", backupRel, in.ID, o.stamp)
	fmt.Fprintf(&b, "TTG_INT_REQUIRES=%s\nTTG_INT_APPLIES=%s\n", shq(strings.Join(in.Requires, " ")), shq(in.Applies))
	b.WriteString("export TTG_INT_DIR TTG_INT_SRC TTG_INT_VERSION TTG_INT_DRYRUN TTG_INT_BACKUP TTG_INT_REQUIRES TTG_INT_APPLIES\n")
	b.WriteString("sh -c " + shq(script) + " </dev/null\n")
	b.WriteString("rc=$?\n")
	b.WriteString("exit $rc\n")
	s.logf(t, in.ID, "run %s.sh", name)
	return s.run(ctx, t, name+".sh", b.String())
}

func (s *Set) stamp() string { return s.Now().UTC().Format("20060102T150405Z") }

// ---- the operations -------------------------------------------------------

// parseAnswer splits detect's output: first line the state, then detail lines.
func parseAnswer(out string) (State, string, []string, error) {
	var lines []string
	for _, l := range strings.Split(strings.ReplaceAll(out, "\r", ""), "\n") {
		if strings.TrimSpace(l) != "" {
			lines = append(lines, strings.TrimSpace(l))
		}
	}
	if len(lines) == 0 {
		return "", "", nil, errors.New("detect printed nothing")
	}
	st := State(strings.ToLower(lines[0]))
	if !states[st] {
		return "", "", nil, fmt.Errorf("detect answered %q, which is not a state", lines[0])
	}
	installed := ""
	var detail []string
	for _, l := range lines[1:] {
		if v, ok := strings.CutPrefix(l, "installed:"); ok {
			installed = strings.TrimSpace(v)
			continue
		}
		detail = append(detail, l)
	}
	return st, installed, detail, nil
}

// detect runs gate + detect.sh. With stage it ships the payload first and, unless
// keep, removes the staged copy afterwards.
func (s *Set) detect(ctx context.Context, t Transport, in *Integration, src srcKind, keep bool) Result {
	r := Result{ID: in.ID, Name: in.Name, Carried: in.Version}
	if src == srcStaged {
		if err := s.stage(ctx, t, in); err != nil {
			r.Err = err
			return r
		}
		if !keep {
			defer s.unstage(ctx, t, in.ID)
		}
	}
	out, stderr, err := s.exec(ctx, t, in, "detect", execOpts{src: src, gate: true, stamp: s.stamp()})
	if err != nil {
		r.Err = &StepError{ID: in.ID, Step: "detect", Err: err, Stderr: tail(stderr)}
		if keep {
			s.unstage(ctx, t, in.ID)
		}
		return r
	}
	st, installed, detail, err := parseAnswer(out)
	if err != nil {
		r.Err = &StepError{ID: in.ID, Step: "detect", Err: err, Stderr: tail(stderr)}
		return r
	}
	r.State, r.Installed, r.Detail = st, installed, detail
	s.logf(t, in.ID, "detect: %s", st)
	return r
}

// Check reports each integration's state on the machine (all supported ones when no
// ids are given). A failure of one is in its Result.Err, so the others still answer.
func (s *Set) Check(ctx context.Context, t Transport, ids ...string) []Result {
	if len(ids) == 0 {
		ms, err := s.Supported()
		if err != nil {
			return []Result{{Err: err}}
		}
		for _, m := range ms {
			ids = append(ids, m.ID)
		}
	}
	st, serr := s.State(ctx, t)
	if serr != nil {
		s.logf(t, "-", "state file unreadable (treated as empty): %v", serr)
	}
	var out []Result
	for _, id := range ids {
		in, err := s.Load(id)
		if err != nil {
			out = append(out, Result{ID: id, Err: err})
			continue
		}
		r := s.detect(ctx, t, in, srcStaged, false)
		r.Declined = st.IsDeclined(id)
		out = append(out, r)
	}
	return out
}

// Changes is what Apply would do, as a unified diff, changing nothing on the
// machine's own files (the payload is staged and removed again).
func (s *Set) Changes(ctx context.Context, t Transport, id string) (string, error) {
	in, err := s.Load(id)
	if err != nil {
		return "", err
	}
	defer s.unstage(ctx, t, id)
	r := s.detect(ctx, t, in, srcStaged, true)
	if r.Err != nil {
		return "", r.Err
	}
	switch r.State {
	case NotApplicable:
		return "", fmt.Errorf("%w: %s", ErrNotApplicable, strings.Join(r.Detail, "; "))
	case Newer:
		return "", ErrNewer
	}
	out, stderr, err := s.exec(ctx, t, in, "apply", execOpts{src: srcStaged, dry: true, stamp: s.stamp()})
	if err != nil {
		return "", &StepError{ID: id, Step: "dry run", Err: err, Stderr: tail(stderr)}
	}
	return out, nil
}

// ChangesRemove is what Remove would do, as a unified diff.
func (s *Set) ChangesRemove(ctx context.Context, t Transport, id string) (string, error) {
	in, err := s.Load(id)
	if err != nil {
		return "", err
	}
	out, stderr, err := s.exec(ctx, t, in, "remove", execOpts{src: srcInstalled, dry: true, stamp: s.stamp()})
	if err != nil {
		return "", &StepError{ID: id, Step: "dry run", Err: err, Stderr: tail(stderr)}
	}
	return out, nil
}

// Apply brings the machine to this launcher's version: install, update and re-apply
// are the same call. It never downgrades (newer is skipped) and does nothing when
// already current; not-applicable is an error. `by` names the launcher for the state file.
func (s *Set) Apply(ctx context.Context, t Transport, id, by string) (Result, error) {
	in, err := s.Load(id)
	if err != nil {
		return Result{ID: id}, err
	}
	r := s.detect(ctx, t, in, srcStaged, true)
	if r.Err != nil {
		s.unstage(ctx, t, id)
		return r, r.Err
	}
	switch r.State {
	case NotApplicable:
		s.unstage(ctx, t, id)
		return r, fmt.Errorf("%w: %s", ErrNotApplicable, strings.Join(r.Detail, "; "))
	case Newer:
		s.unstage(ctx, t, id)
		r.Skipped = "the machine has a newer version"
		return r, nil
	case Current:
		s.unstage(ctx, t, id)
		r.Skipped = "already current"
		return r, nil
	}
	// the staged payload becomes the installed one, then apply.sh runs against it
	s.logf(t, id, "install payload %s", in.Version)
	if _, stderr, err := s.run(ctx, t, "install payload",
		`D="$HOME/`+dataRel+`/`+id+`"; S="$HOME/`+stageRel+`/`+id+`"; mkdir -p "$(dirname "$D")" && rm -rf "$D" && mv "$S" "$D"`); err != nil {
		return r, &StepError{ID: id, Step: "install payload", Err: err, Stderr: tail(stderr)}
	}
	out, stderr, err := s.exec(ctx, t, in, "apply", execOpts{src: srcInstalled, stamp: s.stamp()})
	if err != nil {
		r2 := r
		r2.Err = &StepError{ID: id, Step: "apply", Err: err, Stderr: tail(stderr)}
		return r2, r2.Err
	}
	_ = out
	after := s.detect(ctx, t, in, srcInstalled, false)
	if after.Err != nil {
		return after, after.Err
	}
	if after.State == Current {
		st, err := s.State(ctx, t)
		if err == nil {
			st.Applied[id] = AppliedRecord{Version: in.Version, By: by, At: s.Now().UTC().Format(time.RFC3339)}
			err = s.writeState(ctx, t, st)
		}
		if err != nil {
			s.logf(t, id, "state file not updated: %v", err)
		}
	}
	return after, nil
}

// Remove takes out what Apply put in and deletes the payload. It is not blocked by
// any state: an integration can always be removed.
func (s *Set) Remove(ctx context.Context, t Transport, id string) (Result, error) {
	in, err := s.Load(id)
	if err != nil {
		return Result{ID: id}, err
	}
	_, stderr, err := s.exec(ctx, t, in, "remove", execOpts{src: srcInstalled, stamp: s.stamp()})
	if err != nil {
		e := &StepError{ID: id, Step: "remove", Err: err, Stderr: tail(stderr)}
		return Result{ID: id, Name: in.Name, Carried: in.Version, Err: e}, e
	}
	if _, stderr, err := s.run(ctx, t, "delete payload", `rm -rf "$HOME/`+dataRel+`/`+id+`"`); err != nil {
		e := &StepError{ID: id, Step: "delete payload", Err: err, Stderr: tail(stderr)}
		return Result{ID: id, Err: e}, e
	}
	if st, err := s.State(ctx, t); err == nil {
		if _, ok := st.Applied[id]; ok {
			delete(st.Applied, id)
			if err := s.writeState(ctx, t, st); err != nil {
				s.logf(t, id, "state file not updated: %v", err)
			}
		}
	}
	r := s.detect(ctx, t, in, srcStaged, false)
	return r, r.Err
}

// VerifyResult is the answer of an integration's verify.sh.
type VerifyResult struct {
	OK     bool
	Output string // what it said: stdout on success, stderr (tail) on failure
}

// Verify runs the integration's optional verify.sh against the installed payload.
func (s *Set) Verify(ctx context.Context, t Transport, id string) (VerifyResult, error) {
	in, err := s.Load(id)
	if err != nil {
		return VerifyResult{}, err
	}
	if _, ok := in.scripts["verify"]; !ok {
		return VerifyResult{}, fmt.Errorf("%w: %s", ErrNoVerify, id)
	}
	stdout, stderr, err := s.exec(ctx, t, in, "verify", execOpts{src: srcInstalled, stamp: s.stamp()})
	if err != nil {
		if ctx.Err() != nil || strings.Contains(err.Error(), "timed out") {
			return VerifyResult{}, err
		}
		msg := strings.TrimSpace(tail(stderr))
		if msg == "" {
			msg = strings.TrimSpace(stdout)
		}
		return VerifyResult{OK: false, Output: msg}, nil
	}
	return VerifyResult{OK: true, Output: strings.TrimSpace(stdout)}, nil
}
