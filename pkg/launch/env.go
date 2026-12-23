package launch

// The seam between the launcher's logic and the machine it runs on: where it
// keeps its files, what its environment says, and how it hears that the
// network changed. The command-line launcher fills it from $HOME, the process
// environment and its network watcher (tmuxtogo-launch/netwatch.go); another front-end brings
// its own directories and may leave the rest unset.

import "context"

// Env is what the launcher needs from the machine it runs on.
type Env struct {
	// ConfigDir holds each target's saved ports and sign-in key.
	ConfigDir string
	// CacheDir holds downloaded releases and cached GitHub answers.
	CacheDir string
	// Getenv reads the environment ($TMUXTOGO_LAUNCH_SOURCE and
	// $TMUXTOGO_LAUNCH_NO_UPDATE_CHECK); nil reads it as empty.
	Getenv func(string) string
	// NetReady, if set, starts watching the network for a supervisor: the
	// channel receives each time the network changed (or the machine woke)
	// and target is reachable again, and woke hears of each wake first. nil
	// means reconnecting on the backoff alone.
	NetReady func(ctx context.Context, target string, woke func()) <-chan struct{}
	// ReleaseURL, if set, replaces https://github.com in every release
	// download (SHA256SUMS and the binaries), and ReleaseAPI replaces
	// https://api.github.com for the release questions (the update check, a
	// release's date): a mirror, or a test's server. Empty means GitHub. The
	// URLs a target downloads from itself follow ReleaseURL too.
	ReleaseURL string
	ReleaseAPI string

	// ladder is Deps.Ladder, carried to the supervisor (Run sets it).
	ladder *LadderHost
	// pageSockets is Deps.pageSocketsOn, carried to launch (Run sets it).
	pageSockets bool
	// adoptToken is Deps.AdoptToken, carried to adopt (Run sets it).
	adoptToken string
	// runsAfter numbers the supervisor's ladder runs after a ladder that
	// handed the session over (ladder.Config.RunsAfter; Run sets it).
	runsAfter uint64
}

// getenv is e.Getenv, reading empty when there is none.
func (e Env) getenv(key string) string {
	if e.Getenv == nil {
		return ""
	}
	return e.Getenv(key)
}
