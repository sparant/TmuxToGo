package launch

// A tmuxtogo this launcher's front-end started earlier, still running at connect.
//
// The rule (the user's, 2026-11-17): binaries only matter when no tmuxtogo is
// running. A tmuxtogo someone else started — the user's own, a container's,
// another tool's — is connected to as it is (adopt) or, when it is another
// launcher's (--launcher-auth: it signs in with that launcher's key, which this
// one does not have), left alone while this launcher starts its own beside it.
// Only a tmuxtogo THIS front-end started for THIS target may be replaced, and only
// at connect time.
//
// Which is "ours" is known precisely: every tmuxtogo a launcher starts gets the
// target's sign-in key (targetConfig.AuthKey, kept by the front-end per target)
// in its environment ($TMUXTOGO_LAUNCH_KEY, never in argv). The probe reports the
// sha256 of that variable for each running tmuxtogo (KEYSHA); one whose hash is
// the sha256 of our key, and that runs with --launcher-auth, was started by this
// front-end for this target. A copy merely found on PATH has no key; another
// launcher's (the desktop's, another phone's) has a different one.
//
// Such a process is always the remnant of an earlier connection: a launcher's
// tmuxtogo lives as long as the SSH session that started it, and a new connect to
// the same target comes only after the old session was stopped — or after it
// died without the server noticing yet (a phone dropping off the network). It is
// only reachable through this front-end's own tunnel, so nobody else has a page
// on it. It is stopped, and tmuxtogo started again tied to this connection, on the
// same socket or port and URL; the binary is chosen so nothing is downgraded:
//
//   - the same build as the one wanted (the bundled build, else the pinned
//     release): that binary again, nothing transferred;
//   - a different build, older by commit time: the wanted build installed —
//     "updating the tmuxtogo this app installed: <old> → <new>";
//   - newer, or not comparable (no build time on one side): the binary it
//     was running, kept, and the log says why.

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path"
	"strings"
	"time"

	"tmuxtogo/pkg/launchauth"
)

// keySHA is the sha256 of a sign-in key as the probe reports it (KEYSHA).
func keySHA(key string) string {
	if key == "" {
		return ""
	}
	s := sha256.Sum256([]byte(key))
	return hex.EncodeToString(s[:])
}

// ownInstances are the running tmuxtogo processes started by a launcher holding
// key — this front-end, for this target.
func ownInstances(insts []instance, key string) []instance {
	want := keySHA(key)
	if want == "" {
		return nil
	}
	var out []instance
	for _, in := range insts {
		if in.LauncherAuth && in.KeySHA == want {
			out = append(out, in)
		}
	}
	return out
}

// binaryPath is the file the process was started from (its argv[0]).
func (i *instance) binaryPath() string {
	if len(i.Cmdline) == 0 {
		return ""
	}
	return i.Cmdline[0]
}

type ownDecision int

const (
	ownReuse  ownDecision = iota // the same build: run that binary again
	ownKeep                      // newer, or not comparable: keep the binary it runs
	ownUpdate                    // older: install the wanted build
)

// decideOwn compares the build an own instance runs with the one wanted
// (digest; built is the wanted build's commit time, zero when unknown).
func decideOwn(running instance, digest string, built time.Time) (ownDecision, string) {
	if running.ExeSHA != "" && running.ExeSHA == digest {
		return ownReuse, "the same build"
	}
	rb := running.Build.Built
	switch {
	case rb.IsZero() || built.IsZero():
		return ownKeep, "a different build, and the two cannot be compared by date, so it is not replaced"
	case rb.After(built):
		return ownKeep, fmt.Sprintf("newer (%s) than the one this app carries (%s): not downgraded",
			rb.UTC().Format("2006-01-02 15:04"), built.UTC().Format("2006-01-02 15:04"))
	}
	return ownUpdate, ""
}

// ownName is how the log names the build an own instance runs.
func ownName(i instance) string {
	if i.Build.Version != "" || i.Build.Commit != "" {
		return i.Build.name(true)
	}
	return "sha " + short12(i.ExeSHA)
}

// wantedName is how the log names the build about to be installed.
func wantedName(src Source, platform, digest string) string {
	switch s := src.(type) {
	case *bundleSource:
		return s.m.Version + " (the build bundled with this app)"
	case *releaseSource:
		return "tmuxtogo " + s.version
	}
	return src.Location(platform) + " (sha " + short12(digest) + ")"
}

// stopOwnCommand stops the given processes, each only if it still carries our
// key (the pid may have been reused since the probe): TERM, up to 3 s, then
// KILL. Its connection-tying wrapper exits with it.
func stopOwnCommand(insts []instance, key string) string {
	var b strings.Builder
	b.WriteString(`ttgl_sum() { if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }` + "\n")
	for _, in := range insts {
		fmt.Fprintf(&b, `k=$(tr '\0' '\n' < /proc/%d/environ 2>/dev/null | sed -n 's/^%s=//p' | head -1); `+
			`if [ -n "$k" ] && [ "$(printf %%s "$k" | ttgl_sum)" = %s ]; then kill -TERM %d 2>/dev/null; i=0; `+
			`while kill -0 %d 2>/dev/null && [ $i -lt 30 ]; do sleep 0.1; i=$((i+1)); done; kill -KILL %d 2>/dev/null; fi`+"\n",
			in.PID, launchauth.EnvVar, ShellQuote(keySHA(key)), in.PID, in.PID, in.PID)
	}
	b.WriteString("true\n")
	return b.String()
}

// ownBinaryUsable reports whether the own instance's binary is still in the
// target's cache (the prune may have removed it while it ran).
func ownBinaryUsable(p *probe, i instance) bool {
	bp := i.binaryPath()
	return bp != "" && path.Dir(bp) == cacheDir(p.Home) && p.hasCached(path.Base(bp))
}
