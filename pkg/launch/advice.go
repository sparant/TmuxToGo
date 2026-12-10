package launch

// Advice: what the launcher tells a person they can do about something — sign
// in again later, pick another session, start its own tmuxtogo instead — is
// worded by the front-end, because only the front-end knows what its person
// can do. The command-line launcher names its flags and its command; an app
// names its own buttons and settings, or says nothing where it has none.
//
// The library keeps the facts (what happened, which file, which URL) and asks
// Deps.Advise for the advice that follows them, one Advice at a time. An empty
// answer leaves the advice out, together with the punctuation that would have
// introduced it.

// Advice names a situation in which the launcher tells a person what they can
// do. Each constant says when it is asked, what arg carries, and what the
// command-line launcher answers (CommandLineAdvice).
type Advice string

const (
	// AdviceSignInAgain follows the sign-in line of a launch: how to sign a
	// browser in again later, or another browser. arg: the target as
	// --login takes it (shell-quoted, or "(no target)" for this machine).
	// Command line: "Another browser, or later: tmuxtogo-launch --login <arg>".
	AdviceSignInAgain Advice = "sign-in-again"
	// AdviceStartFirst ends Login's error when the target has no saved
	// sign-in key: it was never started from here. Command line: "start it
	// with tmuxtogo-launch first".
	AdviceStartFirst Advice = "start-first"
	// AdviceOtherSession follows why one of several tmux sessions was
	// picked: how to attach to another. Command line: "--session <name> for
	// another".
	AdviceOtherSession Advice = "other-session"
	// AdviceChooseInstance is the noTTYHint of the question which of several
	// running tmuxtogo instances to connect to: how to decide it without
	// being asked. Command line: "pick one non-interactively with
	// --remote-port <port>, or --fresh to start another".
	AdviceChooseInstance Advice = "choose-instance"
	// AdviceUnreadablePort ends the error for a running tmuxtogo whose port
	// cannot be read: how to start the launcher's own tmuxtogo instead.
	// Command line: "use --fresh to start our own".
	AdviceUnreadablePort Advice = "unreadable-port"
	// AdviceUnreadablePassword follows the note that a running tmuxtogo wants
	// a password the launcher cannot read. Command line: "or use --fresh".
	AdviceUnreadablePassword Advice = "unreadable-password"
	// AdviceOtherBuildRunning follows the note that the running tmuxtogo is
	// not the build the launcher would have started. Command line: "--fresh
	// starts the launcher's own build alongside it instead".
	AdviceOtherBuildRunning Advice = "other-build-running"
	// AdviceNoTmux follows "no tmux found on the target": how to point the
	// launcher at a tmux it did not find. Command line: "if it is installed
	// somewhere unusual: --tmux-path /path/to/tmux".
	AdviceNoTmux Advice = "no-tmux"
	// AdviceNoSuchRelease follows a 404 for a release asset: how to ask for
	// another release. Command line: "check --tmuxtogo-version".
	AdviceNoSuchRelease Advice = "no-such-release"
	// AdviceOldTmuxToGo ends the error for a tmuxtogo too old for launcher
	// sign-in: how to have another build installed. Command line: "use
	// --tmuxtogo-version, --tmuxtogo-source or --force-copy".
	AdviceOldTmuxToGo Advice = "old-tmuxtogo"
	// AdviceOffline follows "cannot reach <url>" for a release. Command line:
	// "no network? a warm ~/.cache/tmuxtogo-launch works offline".
	AdviceOffline Advice = "offline"
	// AdviceRepublishedNoTerminal is the noTTYHint of the question whether to
	// trust a republished release. arg: the cache directory holding the
	// release. Command line: "To accept the release as it is now:\n  rm -rf
	// <arg>\nand re-run.".
	AdviceRepublishedNoTerminal Advice = "republished-no-terminal"
	// AdviceRepublishedRefused ends the error when a republished release was
	// not trusted: how to accept it later. arg: as for
	// AdviceRepublishedNoTerminal. Command line: "To accept it later: rm -rf
	// <arg> and re-run".
	AdviceRepublishedRefused Advice = "republished-refused"
)

// CommandLineAdvice is the command-line launcher's advice: its flags (those of
// ParseArgs) and its command, tmuxtogo-launch. It is what Deps.Advise means
// when nil.
func CommandLineAdvice(a Advice, arg string) string {
	switch a {
	case AdviceSignInAgain:
		return "Another browser, or later: tmuxtogo-launch --login " + arg
	case AdviceStartFirst:
		return "start it with tmuxtogo-launch first"
	case AdviceOtherSession:
		return "--session <name> for another"
	case AdviceChooseInstance:
		return "pick one non-interactively with --remote-port <port>, or --fresh to start another"
	case AdviceUnreadablePort:
		return "use --fresh to start our own"
	case AdviceUnreadablePassword:
		return "or use --fresh"
	case AdviceOtherBuildRunning:
		return "--fresh starts the launcher's own build alongside it instead"
	case AdviceNoTmux:
		return "if it is installed somewhere unusual: --tmux-path /path/to/tmux"
	case AdviceNoSuchRelease:
		return "check --tmuxtogo-version"
	case AdviceOldTmuxToGo:
		return "use --tmuxtogo-version, --tmuxtogo-source or --force-copy"
	case AdviceOffline:
		return "no network? a warm ~/.cache/tmuxtogo-launch works offline"
	case AdviceRepublishedNoTerminal:
		return "To accept the release as it is now:\n  rm -rf " + arg + "\nand re-run."
	case AdviceRepublishedRefused:
		return "To accept it later: rm -rf " + arg + " and re-run"
	}
	return ""
}

// advisor is Deps.Advise; a nil one is CommandLineAdvice.
type advisor func(a Advice, arg string) string

func (f advisor) say(a Advice, arg string) string {
	if f == nil {
		return CommandLineAdvice(a, arg)
	}
	return f(a, arg)
}

// withAdvice is s followed by the advice a, introduced by sep and closed by
// end — or s alone when there is no advice.
func withAdvice(s, sep, a, end string) string {
	if a == "" {
		return s
	}
	return s + sep + a + end
}
