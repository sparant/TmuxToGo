package tmux

import "strings"

// App recognition without a process table (item 279).
//
// tmuxtogo often cannot read the argv of a pane's foreground process: it runs in a
// container with its own PID namespace (the host's panes are not in its /proc, and
// `ps -t pts/N` there names the CONTAINER's pts/N), and a program started with
// `docker exec -it`/`docker run -it` is, even on the host, a docker CLI in the
// foreground. Two signals cross both boundaries because tmux, on the host, computes
// them itself:
//
//   - #{pane_current_command}: the foreground process's name as the host sees it
//     ("docker" for a containerised program, "vim" for vim);
//   - #{pane_title}: what the program set with OSC 0/2. Claude Code writes a mark and
//     a space before its title ("✳ Claude Code", "✳ <topic>", "◐ …"/"◑ …" while
//     busy outside tmux; older versions a braille spinner), Vim "file (dir) - VIM",
//     Neovim "file (dir) - Nvim", Gemini CLI "Gemini - dir". The title is the
//     cross-container signal: the docker CLI passes the program's escape through.
//
// The order (detectApp): the argv from /proc or ps when it can be read and is the
// pane's (it names the program tmux names); else pane_current_command when it is
// not a wrapper (docker, ssh, sudo, an interpreter, ...); else a title rule; else
// the wrapper's own name. The title is matched, never stored or sent.

// titleRule recognises an app from a pane title by a glob: '*' is any text and every
// other character is literal (no '?', no brackets: tmux's fnmatch and this file must
// agree byte for byte in any locale). A glob never holds ',', '}', '#' or a single
// quote: it is put into a tmux format inside a single-quoted subscription.
type titleRule struct {
	Glob string
	Key  string
}

// titleRules are tried in order; the first match wins.
var titleRules = []titleRule{
	{"✳ *", "claude"},
	{"◐ *", "claude"},
	{"◑ *", "claude"},
	{"⠂ *", "claude"},
	{"⠐ *", "claude"},
	{"*Claude Code*", "claude"},
	{"* - VIM", "vim"},
	{"* - VIM1", "vim"},
	{"* - VIM2", "vim"},
	{"VIM", "vim"},
	{"* - NVIM", "nvim"},
	{"* - Nvim", "nvim"},
	{"Gemini - *", "gemini"},
}

// globMatch matches s against a glob of literal text and '*' (any text, '/' too).
func globMatch(glob, s string) bool {
	parts := strings.Split(glob, "*")
	if len(parts) == 1 {
		return glob == s
	}
	if !strings.HasPrefix(s, parts[0]) {
		return false
	}
	s = s[len(parts[0]):]
	last := parts[len(parts)-1]
	for _, p := range parts[1 : len(parts)-1] {
		i := strings.Index(s, p)
		if i < 0 {
			return false
		}
		s = s[i+len(p):]
	}
	return strings.HasSuffix(s, last)
}

// titleKey is the app a pane title names ("" when no rule matches).
func titleKey(title string) string {
	if title == "" {
		return ""
	}
	for _, r := range titleRules {
		if globMatch(r.Glob, title) {
			return r.Key
		}
	}
	return ""
}

// titleKeyFormat is the same choice made by tmux: a format that expands to the key of
// the first title rule matching #{pane_title}, or to nothing. The layout watcher's
// ttg-panes subscription carries it, so a program setting its title triggers a refresh
// only when the recognised key changes (not on every spinner frame).
func titleKeyFormat() string {
	out := ""
	for i := len(titleRules) - 1; i >= 0; i-- {
		r := titleRules[i]
		out = "#{?#{m:" + r.Glob + ",#{pane_title}}," + r.Key + "," + out + "}"
	}
	return out
}

// wrapperNames are pane_current_command values that say little about the program
// that runs: something else runs inside them (a container, a remote host, another
// user, an interpreter's script). For them a title rule is asked before the name.
var wrapperNames = map[string]bool{
	"docker": true, "podman": true, "nerdctl": true, "kubectl": true, "com.docker.cli": true,
	"ssh": true, "mosh": true, "mosh-client": true, "et": true, "autossh": true,
	"sudo": true, "doas": true, "su": true, "env": true, "nice": true, "ionice": true, "nohup": true,
	"time": true, "timeout": true, "stdbuf": true, "setsid": true, "caffeinate": true,
	"npx": true, "bunx": true, "pnpx": true, "uvx": true, "pnpm": true, "pipx": true, "uv": true,
	"poetry": true, "bundle": true, "npm": true,
	"node": true, "nodejs": true, "ruby": true, "perl": true, "deno": true, "bun": true,
}

// isWrapperName says whether a pane_current_command is a wrapper (see wrapperNames).
func isWrapperName(cmd string) bool {
	n := progName(cmd)
	return wrapperNames[n] || pythonName.MatchString(n)
}

// argvIsPanes says whether an argv read from a process table belongs to the pane:
// its program is the one tmux names in #{pane_current_command}. tmux takes the
// foreground group leader's argv[0], cuts it at the first space and takes the
// basename (on macOS, the process's p_comm, at most 16 bytes). A table that is not the
// host's (tmuxtogo in a container) gives another process's argv, which this refuses.
// An empty command (no answer from tmux) checks nothing.
func argvIsPanes(argv []string, command string) bool {
	if command == "" {
		return true
	}
	if len(argv) == 0 {
		return false
	}
	a := argv[0]
	if i := strings.IndexByte(a, ' '); i > 0 {
		a = a[:i]
	}
	a, c := progName(a), progName(command)
	if a == c {
		return true
	}
	// p_comm / comm are truncated (15 or 16 bytes).
	return len(c) >= 15 && strings.HasPrefix(a, c)
}

// detectApp is recognition for one pane, as a trace (Trace's levels plus the source):
// argv and source are what the probe read ("proc" or "ps"; nil when nothing that is
// the pane's could be read). AppProbe.Recognise reports its Result; AppTrace sends it.
func detectApp(argv []string, source string, p Pane, rules []Rule) AppTrace {
	if len(argv) > 0 {
		t := Trace(argv, rules)
		t.Source = source
		return t
	}
	var name []string
	if p.Command != "" {
		name = []string{p.Command}
	}
	t := Trace(name, rules)
	t.Source = "name"
	if p.Command == "" || t.Result.Via == "rule" || !isWrapperName(p.Command) {
		return t
	}
	if k := titleKey(p.Title); k != "" {
		t.Source = "pane_title"
		t.Result = TraceResult{Key: k, Label: k, Via: "title", Level: 0}
	}
	return t
}
