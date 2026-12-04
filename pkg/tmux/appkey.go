package tmux

import (
	"fmt"
	"path"
	"regexp"
	"strings"
)

// App recognition: which application runs in the focused terminal, as a short
// key plus a label. Pure functions; the probe that finds the argv is foreground.go.
//
// PRIVACY. An argv can hold secrets (`mysql -pX`, `env TOKEN=…`, `curl -H 'Authorization: …'`).
// It lives only in the memory of the caller of AppKey: the result carries a key
// and a label, both short and made from a rule's own text or from a program, image,
// package, script or host name. Nothing here logs.

// AppInfo is what leaves the server: the app's key and its label.
//
// Gen (set by the probe, foreground.go) is a counter that rises when the foreground
// command line changes; it says nothing about the line itself (not even its hash), and
// tells an open editor when to ask for a fresh trace (TmuxAppTraceRequest).
type AppInfo struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Gen   uint64 `json:"gen,omitempty"`
	// Source says which signal named the app (item 279): "proc" or "ps" (the foreground
	// command line), "name" (tmux's #{pane_current_command}) or "pane_title" (a title
	// rule, apptitle.go). A word, never the line or the title.
	Source string `json:"source,omitempty"`
}

// Rule is one recognition rule: a regular expression (RE2) on the argv joined by
// single spaces, giving a key and a label. Compile it with CompileRules.
type Rule struct {
	Match string `json:"match"`
	Key   string `json:"key"`
	Label string `json:"label,omitempty"`
	// Ref names the pattern in the editor's terms (layer, application key, index) for
	// the trace; Draft marks a pattern the person is still typing: compiled leniently
	// by Trace (a bad one is reported, not refused). Neither is ever written out.
	Ref   *RuleRef `json:"-"`
	Draft bool     `json:"-"`
	re    *regexp.Regexp
}

const (
	maxUnwrap    = 4
	maxKeyLen    = 40
	maxLabelLen  = 40
	maxRuleCount = 200
	maxMatchLen  = 500
)

var keyRE = regexp.MustCompile(`^[A-Za-z0-9._+@-]{1,40}$`)

// CompileRules validates rules (a bad regular expression, a missing or malformed
// key and an over-long label are refused, with the reason) and compiles them.
func CompileRules(in []Rule) ([]Rule, error) {
	if len(in) > maxRuleCount {
		return nil, fmt.Errorf("too many rules (%d, at most %d)", len(in), maxRuleCount)
	}
	out := make([]Rule, 0, len(in))
	for i, r := range in {
		if r.Match == "" || len(r.Match) > maxMatchLen {
			return nil, fmt.Errorf("rule %d: match must be 1-%d characters", i+1, maxMatchLen)
		}
		re, err := regexp.Compile(r.Match)
		if err != nil {
			return nil, fmt.Errorf("rule %d: bad regular expression: %v", i+1, err)
		}
		if !keyRE.MatchString(r.Key) {
			return nil, fmt.Errorf("rule %d: key must be 1-%d letters, digits or . _ + @ -", i+1, maxKeyLen)
		}
		if len([]rune(r.Label)) > maxLabelLen || strings.ContainsAny(r.Label, "\x00\r\n\t") {
			return nil, fmt.Errorf("rule %d: label must be at most %d characters on one line", i+1, maxLabelLen)
		}
		r.re = re
		out = append(out, r)
	}
	return out, nil
}

// AppKey recognises the app running as argv. rules are tried in order, at every
// level of unwrapping (the person's server rules first, then any rules the caller
// passes after them), then the built-in recognition. At most four levels of
// wrappers are unwrapped; what is left is the default (the program's basename).
//
// It is the result of Trace (apptrace.go): one code path, so what the editor's trace
// shows is what recognition does.
func AppKey(argv []string, rules []Rule) AppInfo {
	return Trace(argv, rules).Result.Info()
}

var shellNames = map[string]bool{"bash": true, "zsh": true, "sh": true, "fish": true, "dash": true,
	"ksh": true, "tcsh": true, "csh": true, "ash": true}

var envAssign = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)
var versionName = regexp.MustCompile(`^\d+\.\d+\.\d+([.+-].*)?$`)
var pythonName = regexp.MustCompile(`^python[0-9.]*$`)

func stripEnv(a []string) []string {
	for len(a) > 0 && envAssign.MatchString(a[0]) {
		a = a[1:]
	}
	return a
}

// progName is the lower-case basename, a login shell's leading '-' dropped.
func progName(p string) string {
	p = strings.TrimLeft(path.Base(strings.ReplaceAll(p, "\\", "/")), "-")
	return strings.ToLower(p)
}

func sanitizeKey(s string) string {
	s = strings.ToLower(s)
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '.', r == '_', r == '+', r == '@', r == '-':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	k := strings.Trim(b.String(), "-.")
	if len(k) > maxKeyLen {
		k = k[:maxKeyLen]
	}
	return k
}

// plainApp is a key from a name; names that are really Claude Code collapse to claude.
func plainApp(name string) AppInfo {
	k := sanitizeKey(name)
	switch {
	case k == "":
		return AppInfo{Key: "shell", Label: "shell"}
	case shellNames[k]:
		return AppInfo{Key: "shell", Label: "shell"}
	case versionName.MatchString(name), k == "claude-code":
		return AppInfo{Key: "claude", Label: "claude"}
	}
	return AppInfo{Key: k, Label: k}
}

func appPtr(i AppInfo) *AppInfo { return &i }

// unwrapStep either recognises argv outright (result) or strips one wrapper
// (next). argv is non-empty.
func unwrapStep(argv []string) (*AppInfo, []string) {
	prog := progName(argv[0])
	args := argv[1:]
	switch {
	case shellNames[prog]:
		for i, a := range args {
			if !strings.HasPrefix(a, "-") {
				break
			}
			if !strings.HasPrefix(a, "--") && strings.Contains(a, "c") && i+1 < len(args) {
				if cmd := lastShellCommand(args[i+1]); len(cmd) > 0 {
					return nil, cmd
				}
				break
			}
		}
		return appPtr(AppInfo{Key: "shell", Label: "shell"}), nil

	case prog == "env":
		return passThrough(args, map[string]bool{"-u": true, "-C": true, "-S": true, "--unset": true, "--chdir": true}, false)
	case prog == "nice":
		return passThrough(args, map[string]bool{"-n": true, "--adjustment": true}, false)
	case prog == "ionice":
		return passThrough(args, map[string]bool{"-c": true, "-n": true, "-p": true}, false)
	case prog == "nohup", prog == "time", prog == "exec", prog == "command", prog == "builtin", prog == "setsid":
		return passThrough(args, nil, false)
	case prog == "caffeinate":
		return passThrough(args, map[string]bool{"-t": true, "-w": true}, false)
	case prog == "timeout":
		return passThrough(args, map[string]bool{"-s": true, "-k": true, "--signal": true, "--kill-after": true}, true)
	case prog == "stdbuf":
		return passThrough(args, map[string]bool{"-i": true, "-o": true, "-e": true}, false)

	case prog == "sudo", prog == "doas":
		return unwrapSudo(args)

	case prog == "docker", prog == "podman", prog == "nerdctl":
		return unwrapContainer(prog, args)
	case prog == "kubectl":
		return unwrapKubectl(args)

	case prog == "ssh", prog == "mosh", prog == "et", prog == "mosh-client":
		return unwrapRemote(prog, args)

	case prog == "npx", prog == "bunx", prog == "pnpx":
		return unwrapPackageRunner(args, map[string]bool{"-p": true, "--package": true, "-c": true, "--call": true, "--node-arg": true, "--registry": true})
	case prog == "uvx":
		return unwrapPackageRunner(args, map[string]bool{"--from": true, "--with": true, "--python": true, "-p": true, "--index": true, "--index-url": true})
	case prog == "pnpm" && len(args) > 0 && args[0] == "dlx":
		return unwrapPackageRunner(args[1:], map[string]bool{"--package": true, "-p": true})
	case prog == "pipx" && len(args) > 0 && args[0] == "run":
		return unwrapPackageRunner(args[1:], map[string]bool{"--spec": true, "--python": true, "--pip-args": true})
	case prog == "uv" && len(args) > 0 && args[0] == "run":
		return passThrough(args[1:], map[string]bool{"--with": true, "--python": true, "-p": true, "--project": true,
			"--directory": true, "--env-file": true, "--package": true, "--group": true, "--extra": true}, false)
	case prog == "poetry" && len(args) > 0 && args[0] == "run":
		return passThrough(args[1:], nil, false)
	case prog == "bundle" && len(args) > 0 && args[0] == "exec":
		return passThrough(args[1:], nil, false)

	case prog == "node", prog == "nodejs", prog == "ruby", prog == "perl", prog == "deno", prog == "bun", pythonName.MatchString(prog):
		return unwrapInterpreter(prog, args)
	}
	return appPtr(plainApp(prog)), nil
}

// passThrough skips a wrapper's own flags (valued: flags that take the next word)
// and `VAR=…` words; what remains is the wrapped command. durFirst: the first
// non-flag word is a duration (timeout).
func passThrough(args []string, valued map[string]bool, durFirst bool) (*AppInfo, []string) {
	i := 0
	for i < len(args) {
		a := args[i]
		if a == "--" {
			i++
			break
		}
		if strings.HasPrefix(a, "-") && len(a) > 1 {
			if valued[a] {
				i += 2
			} else if len(a) > 2 && !strings.HasPrefix(a, "--") && isNumeric(a[1:]) {
				i++ // nice -5
			} else {
				i++
			}
			continue
		}
		if envAssign.MatchString(a) {
			i++
			continue
		}
		if durFirst {
			durFirst = false
			i++
			continue
		}
		break
	}
	if i >= len(args) {
		return nil, nil // wrapper with nothing wrapped: recognised as shell-less empty
	}
	return nil, args[i:]
}

func isNumeric(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func unwrapSudo(args []string) (*AppInfo, []string) {
	valued := map[string]bool{"-u": true, "-g": true, "-h": true, "-p": true, "-C": true, "-D": true,
		"-r": true, "-t": true, "-U": true, "-T": true, "--user": true, "--group": true, "--host": true,
		"--prompt": true, "--chdir": true}
	shellFlag := false
	i := 0
	for i < len(args) {
		a := args[i]
		if a == "--" {
			i++
			break
		}
		if strings.HasPrefix(a, "-") && len(a) > 1 {
			if a == "-i" || a == "-s" || a == "--login" || a == "--shell" {
				shellFlag = true
			}
			if valued[a] {
				i += 2
			} else {
				i++
			}
			continue
		}
		if envAssign.MatchString(a) {
			i++
			continue
		}
		break
	}
	if i >= len(args) {
		if shellFlag {
			return appPtr(AppInfo{Key: "shell", Label: "shell"}), nil
		}
		return appPtr(plainApp("sudo")), nil
	}
	return nil, args[i:]
}

// containerValued: docker/podman run|exec options that take a value as the next word.
var containerValued = map[string]bool{
	"-e": true, "--env": true, "-v": true, "--volume": true, "-p": true, "--publish": true, "-w": true,
	"--workdir": true, "-u": true, "--user": true, "--name": true, "--network": true, "--net": true,
	"--env-file": true, "-l": true, "--label": true, "--mount": true, "-h": true, "--hostname": true,
	"--platform": true, "--cpus": true, "-m": true, "--memory": true, "--add-host": true, "--device": true,
	"--cap-add": true, "--cap-drop": true, "--restart": true, "--workdir=": true, "--detach-keys": true,
	"--group-add": true, "--pull": true, "--runtime": true, "--shm-size": true, "--tmpfs": true,
	"--log-driver": true, "--entrypoint": true, "-f": true, "--file": true, "--profile": true,
	"--project-name": true, "--project-directory": true, "--env-from-file": true, "--ipc": true,
	"--pid": true, "--security-opt": true, "--userns": true, "--uts": true, "--ulimit": true,
	"--gpus": true, "--dns": true, "--ip": true, "--init-path": true, "--cgroupns": true, "-i=": true,
	"--index": true, "-a": true, "--attach": true,
}

var containerGlobalValued = map[string]bool{"-H": true, "--host": true, "--context": true, "-c": true,
	"-l": true, "--log-level": true, "--config": true, "--connection": true, "--url": true, "--identity": true,
	"--namespace": true, "--address": true, "-n": true}

func unwrapContainer(prog string, args []string) (*AppInfo, []string) {
	i := skipFlags(args, 0, containerGlobalValued)
	if i >= len(args) {
		return appPtr(plainApp(prog)), nil
	}
	sub := args[i]
	i++
	if sub == "container" && i < len(args) {
		sub = args[i]
		i++
	}
	compose := false
	if sub == "compose" || (sub == "-compose") {
		compose = true
		i = skipFlags(args, i, containerValued)
		if i >= len(args) {
			return appPtr(plainApp(prog)), nil
		}
		sub = args[i]
		i++
	}
	if sub != "run" && sub != "exec" {
		return appPtr(plainApp(prog)), nil
	}
	entry := ""
	for i < len(args) {
		a := args[i]
		if a == "--" {
			i++
			break
		}
		if !strings.HasPrefix(a, "-") || a == "-" {
			break
		}
		if a == "--entrypoint" && i+1 < len(args) {
			entry = args[i+1]
			i += 2
			continue
		}
		if v, ok := strings.CutPrefix(a, "--entrypoint="); ok {
			entry = v
			i++
			continue
		}
		if containerValued[a] {
			i += 2
		} else {
			i++
		}
	}
	if i >= len(args) {
		return appPtr(plainApp(prog)), nil
	}
	target := args[i]
	rest := args[i+1:]
	if len(rest) > 0 && rest[0] == "--" {
		rest = rest[1:]
	}
	if entry != "" {
		return nil, append([]string{entry}, rest...)
	}
	if len(rest) > 0 {
		return nil, rest
	}
	if sub == "run" || compose {
		return appPtr(plainApp(imageName(target))), nil
	}
	return appPtr(plainApp(prog)), nil
}

// imageName: registry:port/org/repo:tag@digest -> repo.
func imageName(img string) string {
	if i := strings.Index(img, "@"); i >= 0 {
		img = img[:i]
	}
	img = img[strings.LastIndex(img, "/")+1:]
	if i := strings.Index(img, ":"); i >= 0 {
		img = img[:i]
	}
	return img
}

func unwrapKubectl(args []string) (*AppInfo, []string) {
	if len(args) == 0 || args[0] != "exec" {
		// kubectl with global flags first is not worth chasing.
		for _, a := range args {
			if a == "exec" {
				goto exec
			}
		}
		return appPtr(plainApp("kubectl")), nil
	}
exec:
	for i, a := range args {
		if a == "--" {
			if i+1 < len(args) {
				return nil, args[i+1:]
			}
			break
		}
	}
	return appPtr(plainApp("kubectl")), nil
}

var sshValued = map[string]bool{"-p": true, "-i": true, "-l": true, "-o": true, "-F": true, "-J": true,
	"-L": true, "-R": true, "-D": true, "-b": true, "-c": true, "-e": true, "-E": true, "-I": true,
	"-m": true, "-O": true, "-Q": true, "-S": true, "-W": true, "-w": true, "-B": true,
	"--ssh": true, "--port": true, "--client": true, "--server": true, "--predict": true, "--bind-server": true}

func unwrapRemote(prog string, args []string) (*AppInfo, []string) {
	i := skipFlags(args, 0, sshValued)
	if i >= len(args) {
		return appPtr(AppInfo{Key: "ssh", Label: prog}), nil
	}
	host := args[i]
	if at := strings.LastIndex(host, "@"); at >= 0 {
		host = host[at+1:]
	}
	rest := args[i+1:]
	if len(rest) > 0 && rest[0] == "--" {
		rest = rest[1:]
	}
	if len(rest) > 0 {
		return nil, rest
	}
	label := prog + " " + host
	if len([]rune(label)) > maxLabelLen {
		label = string([]rune(label)[:maxLabelLen])
	}
	return appPtr(AppInfo{Key: "ssh", Label: label}), nil
}

// skipFlags returns the index of the first word at or after i that is not a flag
// (or a flag's value).
func skipFlags(args []string, i int, valued map[string]bool) int {
	for i < len(args) {
		a := args[i]
		if a == "--" {
			return i + 1
		}
		if !strings.HasPrefix(a, "-") || a == "-" {
			return i
		}
		if valued[a] {
			i += 2
		} else {
			i++
		}
	}
	return i
}

func unwrapPackageRunner(args []string, valued map[string]bool) (*AppInfo, []string) {
	pkgFlag := ""
	i := 0
	for i < len(args) {
		a := args[i]
		if a == "--" {
			i++
			break
		}
		if !strings.HasPrefix(a, "-") {
			break
		}
		if (a == "-p" || a == "--package" || a == "--from" || a == "--spec") && i+1 < len(args) && pkgFlag == "" {
			pkgFlag = args[i+1]
		}
		if valued[a] {
			i += 2
		} else {
			i++
		}
	}
	name := ""
	if i < len(args) {
		name = args[i]
	} else if pkgFlag != "" {
		name = pkgFlag
	}
	if name == "" {
		return appPtr(plainApp("npx")), nil
	}
	return appPtr(plainApp(packageName(name))), nil
}

// packageName: @scope/pkg@1.2 -> pkg; pkg==1.0 -> pkg; path/to/tool -> tool.
func packageName(p string) string {
	if strings.HasPrefix(p, "@") {
		if j := strings.Index(p, "/"); j >= 0 {
			p = p[j+1:]
		}
	}
	if j := strings.IndexAny(p, "@=<>~[ "); j > 0 {
		p = p[:j]
	}
	return path.Base(p)
}

func unwrapInterpreter(prog string, args []string) (*AppInfo, []string) {
	valued := map[string]bool{"-r": true, "--require": true, "--import": true, "-W": true, "-X": true,
		"--loader": true, "-I": true, "-e": true, "-E": true, "-p": true, "-c": true}
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "-m" && i+1 < len(args) {
			return appPtr(plainApp(args[i+1])), nil
		}
		if a == "-c" || a == "-e" || a == "-E" || a == "-p" {
			return appPtr(plainApp(prog)), nil // inline code: the interpreter itself
		}
		if strings.HasPrefix(a, "-") {
			if valued[a] {
				i++
			}
			continue
		}
		if (prog == "deno" || prog == "bun") && (a == "run" || a == "x") && i+1 < len(args) {
			if a == "x" {
				return appPtr(plainApp(packageName(args[i+1]))), nil
			}
			continue
		}
		return appPtr(scriptApp(a)), nil
	}
	return appPtr(plainApp(interpreterBase(prog))), nil
}

func interpreterBase(prog string) string {
	if pythonName.MatchString(prog) {
		return "python"
	}
	return prog
}

// scriptApp names a script: Claude Code's cli.js (anything under a claude-code
// directory) is claude; otherwise the file name without its extension.
func scriptApp(script string) AppInfo {
	s := strings.ReplaceAll(script, "\\", "/")
	if strings.Contains(s, "/claude-code/") || strings.HasPrefix(s, "claude-code/") {
		return AppInfo{Key: "claude", Label: "claude"}
	}
	b := path.Base(s)
	if e := path.Ext(b); e != "" && e != b {
		b = strings.TrimSuffix(b, e)
	}
	return plainApp(b)
}

// lastShellCommand takes the text after `sh -c` and returns the words of the last
// `&&` / `;` segment (`cd x && vim y` -> vim y).
func lastShellCommand(cmd string) []string {
	var last, seg []string
	for _, w := range shellSplit(cmd) {
		if w == "&&" || w == ";" || w == "||" {
			if len(seg) > 0 {
				last, seg = seg, nil
			}
			continue
		}
		seg = append(seg, w)
	}
	if len(seg) > 0 {
		last = seg
	}
	return last
}

// shellSplit is a small word splitter: single and double quotes, backslash
// escapes; `;` and `&&` come out as their own words. It never executes anything.
func shellSplit(s string) []string {
	var out []string
	var cur strings.Builder
	have := false
	flush := func() {
		if have {
			out = append(out, cur.String())
			cur.Reset()
			have = false
		}
	}
	rs := []rune(s)
	for i := 0; i < len(rs); i++ {
		r := rs[i]
		switch {
		case r == '\'':
			have = true
			for i++; i < len(rs) && rs[i] != '\''; i++ {
				cur.WriteRune(rs[i])
			}
		case r == '"':
			have = true
			for i++; i < len(rs) && rs[i] != '"'; i++ {
				if rs[i] == '\\' && i+1 < len(rs) {
					i++
				}
				cur.WriteRune(rs[i])
			}
		case r == '\\' && i+1 < len(rs):
			i++
			have = true
			cur.WriteRune(rs[i])
		case r == ' ' || r == '\t' || r == '\n':
			flush()
		case r == ';':
			flush()
			out = append(out, ";")
		case r == '&' && i+1 < len(rs) && rs[i+1] == '&':
			flush()
			out = append(out, "&&")
			i++
		default:
			have = true
			cur.WriteRune(r)
		}
	}
	flush()
	return out
}
