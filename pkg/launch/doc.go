// Package launch runs tmuxtogo on a machine reached over SSH and keeps it
// reachable from this one: probe the target, connect to a tmuxtogo already
// running there or install and start one, then supervise the connection —
// reconnecting after a network change, a sleep or a dead link — until the
// context ends.
//
// The command-line launcher, tmuxtogo-launch, is one front-end. It reaches
// targets with the system ssh, talks to a console and opens the system
// browser. Other front-ends (an iPhone app with its own SSH client, a hub that
// drives several targets) run the same code through three seams, gathered in
// Deps:
//
//   - Transport reaches one target: run a shell command there (Run,
//     RunWithStdin) and start an Attempt — the supervised remote command plus a
//     way to open connections to tmuxtogo's port (Attempt.Dial). Run listens on
//     127.0.0.1 on this machine for the browser and pipes each connection
//     through Dial, so a transport never needs a local port of its own. Local
//     reports a target that is this machine, where the browser connects to
//     tmuxtogo directly.
//   - UI is who is watching: progress on Out, warnings on Err, the rare
//     question (Chooser), and handing a browser its page — SignIn with a
//     one-time login (SignInRequest carries a Mint function, never the key),
//     or Open for an adopted tmuxtogo that needs none.
//   - Env is the machine the launcher runs on: where it keeps each target's
//     saved ports and key (ConfigDir) and downloaded releases (CacheDir), its
//     environment (Getenv) and, optionally, a network watcher (NetReady) that
//     cuts a reconnect's backoff short, and where releases are fetched from
//     (ReleaseURL, ReleaseAPI: GitHub when empty).
//
// Every network fetch Run makes — the release's SHA256SUMS, a binary
// downloaded here to push to the target, the questions asked of GitHub's API,
// the health checks through the connection — ends with Run's context.
//
// Deps.State, if set, hears progress as a kind and a short detail, emitted
// where the console prints the matching line: StateProbing, StateDeploying,
// StateStarting, StateReady, StateEnded, StateReconnecting, StateStopped.
//
// Deps.Advise words the advice that follows some messages, because only the
// front-end knows what its person can do: how to sign a browser in again
// later, pick another tmux session, start the launcher's own tmuxtogo instead
// of a running one, ask for another release. The library keeps the facts in
// its lines, errors and questions and asks for each piece of advice by its
// Advice (AdviceSignInAgain, AdviceOtherSession, …); an empty answer leaves
// it out, with the punctuation that would have introduced it. nil means
// CommandLineAdvice, the command-line launcher's wording, which names
// tmuxtogo-launch and its flags; tmuxtogo-launch passes it explicitly. A
// front-end whose person cannot type those flags supplies its own: its own
// buttons and settings where it has them, "" where it has none.
//
// The package imports only the standard library and other tmuxtogo/pkg
// packages, runs no programs and writes nothing outside Env's directories
// (and, on the target, through the Transport).
//
// # A front-end with its own SSH client
//
// Options come from the launcher's own flag set, so every flag means the same
// everywhere:
//
//	o, err := launch.ParseArgs([]string{"you@box"}, io.Discard)
//	if err != nil { … }
//	err = launch.Run(ctx, o, launch.Deps{
//		Transport: t,  // your Transport for you@box
//		UI:        ui, // your UI
//		Env: launch.Env{
//			ConfigDir: filepath.Join(appDir, "config"),
//			CacheDir:  filepath.Join(appDir, "cache"),
//		},
//		State: func(kind, detail string) { /* update the screen */ },
//		Advise: func(a launch.Advice, arg string) string {
//			switch a {
//			case launch.AdviceStartFirst:
//				return "connect to it first"
//			}
//			return "" // no flags to point at
//		},
//	})
//
// Connectivity belongs to the connection ladder (grant.go): only Connect, Start
// and a Prewarm may dial, each under a Grant this package makes. Run and
// RunWithStdin use the connection that is up; with none they return
// ErrNoConnection and tell AttemptSpec.Lost. Commands with no session behind
// them use ConnectOnce.
//
// Over golang.org/x/crypto/ssh, a Transport's Run and RunWithStdin are one
// session each. Start opens a session, sets spec.Stdin, spec.Stdout and
// spec.Stderr on it and starts spec.Remote ("" means start nothing: an adopted
// tmuxtogo must outlive the connection). Its Attempt's Dial is client.Dial to
// spec.ForwardTo — "unix" when that is a path, "tcp" otherwise — Wait waits
// for the session (or, with no command, for the client), and Kill closes it.
// spec.Stdin stays open for as long as the supervisor runs. Before each
// attempt the supervisor writes the sign-in key to it as one line, which the
// remote command reads, so the key is never on a command line; and its
// closing is how the remote side learns the launcher has gone.
//
// Login signs a browser in again with a target's saved key, without reaching
// the target at all (Deps.UI, Deps.Env and Deps.ConfigKey are all it uses).
//
// The build stamps (Version, RepoOwner, RepoName, DefaultTmuxToGoVersion,
// DefaultTmuxToGoCommit, DefaultSource) are package variables, set by the
// front-end before ParseArgs.
package launch
