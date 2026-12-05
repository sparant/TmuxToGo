package tmux

// Compare-and-swap of a server-global option, atomic in the tmux server (item 308).
//
// Several webtmux processes can front one tmux server (webtmux-launch runs one per
// port), so a lock in this process cannot order two writes of a state blob. tmux can:
// it is one thread, and a client's command list, with the commands an `if-shell -F`
// puts after itself, runs without another client's commands in between. So the compare
// and the set are one `if-shell -F`.
//
// The two values never appear in a command string: each is stored first in a scratch
// option of its own name (an argv element, no quoting), the condition compares
// `#{@option}` with `#{@scratch}`, and `set-option -F` copies the new value across. A
// format expands a user option once; what is inside the value (`#{…}`, `%H`, `,`, `}`)
// is not expanded again (TestLiveCompareAndSet…). Each value goes in its own tmux
// invocation, so a swap carries the same size of value a plain set-option does.

import (
	"crypto/rand"
	"encoding/hex"
	"strings"
)

const (
	casScratchPrefix = "@wt_cas_"
	casWon           = "wt-cas-won"
)

// ExactGlobalOption reads a global (-g) user option byte for byte ("" when unset),
// which CompareAndSetGlobalOption's `old` must be. -u: in a POSIX locale tmux would
// otherwise replace every non-ASCII character in what it prints with '_'.
func (c *Controller) ExactGlobalOption(name string) (string, error) {
	out, err := c.runTmux("-u", "show-options", "-gqv", name)
	return strings.TrimSuffix(out, "\n"), err
}

// lastArg keeps a value that ends in ';' from ending the command it is an argument of.
func lastArg(v string) string {
	if strings.HasSuffix(v, ";") {
		return v[:len(v)-1] + `\;`
	}
	return v
}

// CompareAndSetGlobalOption sets the global user option name to val only if it holds
// exactly old ("" for unset), atomically in the tmux server. false: it held something
// else and nothing changed. name must be a plain option name (it is put in a command
// string).
func (c *Controller) CompareAndSetGlobalOption(name, old, val string) (bool, error) {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return false, err
	}
	tag := casScratchPrefix + hex.EncodeToString(b[:])
	was, next := tag+"_was", tag+"_next"
	clean := false
	defer func() {
		if !clean {
			c.runTmux("set-option", "-gqu", was)
			c.runTmux("set-option", "-gqu", next)
		}
	}()
	if _, err := c.runTmux("set-option", "-g", was, lastArg(old)); err != nil {
		return false, err
	}
	if _, err := c.runTmux("set-option", "-g", next, lastArg(val)); err != nil {
		return false, err
	}
	out, err := c.runTmux("if-shell", "-F", "#{==:#{"+name+"},#{"+was+"}}",
		"set-option -gF "+name+" '#{"+next+"}' ; display-message -p "+casWon, "",
		";", "set-option", "-gqu", was,
		";", "set-option", "-gqu", next)
	if err != nil {
		return false, err
	}
	clean = true
	won := strings.TrimSpace(out) == casWon
	if won {
		NudgeWatchers() // as SetGlobalOption does
	}
	return won, nil
}
