package tmux

// Compare-and-swap of a server-global option, atomic in the tmux server (item 308).
//
// Several tmuxtogo processes can front one tmux server (tmuxtogo-launch runs one per
// port), so a lock in this process cannot order two writes of a state blob. tmux can:
// it is one thread, and a client's command list, with the commands an `if-shell -F`
// puts after itself, runs without another client's commands in between. So the compare
// and the set are one `if-shell -F`.
//
// The two values never appear in the compare-and-set command: each is stored first in
// a scratch option of its own name (argv elements, no quoting; in pieces when long,
// largevalue.go), the condition compares `#{@option}` with `#{@scratch}`, and
// `set-option -F` copies the new value across. A format expands a user option once;
// what is inside the value (`#{…}`, `%H`, `,`, `}`) is not expanded again
// (TestLiveCompareAndSet…).

import (
	"strings"

	"tmuxtogo/pkg/tmuxtext"
)

const casWon = "ttg-cas-won"

// ExactGlobalOption reads a global (-g) user option holding JSON byte for byte (""
// when unset), which CompareAndSetGlobalOption's `old` must be.
func (c *Controller) ExactGlobalOption(name string) (string, error) {
	out, err := c.runTmux("show-options", "-gqv", name)
	return tmuxtext.JSON(strings.TrimSuffix(out, "\n")), err
}

// CompareAndSetGlobalOption sets the global user option name to val only if it holds
// exactly old ("" for unset), atomically in the tmux server. false: it held something
// else and nothing changed. name must be a plain option name (it is put in a command
// string).
func (c *Controller) CompareAndSetGlobalOption(name, old, val string) (bool, error) {
	tag, err := scratchName()
	if err != nil {
		return false, err
	}
	was, next := tag+"_was", tag+"_next"
	clean := false
	defer func() {
		if !clean {
			c.runTmux("set-option", "-gqu", was)
			c.runTmux("set-option", "-gqu", next)
		}
	}()
	if err := c.fillScratch([]string{"-g"}, was, old); err != nil {
		return false, err
	}
	if err := c.fillScratch([]string{"-g"}, next, val); err != nil {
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
