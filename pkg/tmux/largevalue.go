package tmux

// Values too long for one tmux command (item 310).
//
// A tmux client hands its whole command to the server in one message of at most
// 16 KiB; past that it fails with "command too long", whatever the option or buffer
// could hold. A long option value is therefore built in a scratch option of its own
// name, one invocation per piece (`set-option -a` appends), and copied to the real
// option by the server in one step (`set-option -F`), so no reader sees a part of
// it. A long paste buffer goes in on stdin (`load-buffer -`).

import (
	"crypto/rand"
	"encoding/hex"
	"strings"
	"unicode/utf8"
)

const (
	// argPiece is the most value bytes put in one tmux command: under the 16 KiB
	// message with room for the command, its flags and the option name.
	argPiece = 12000

	scratchPrefix = "@ttg_cas_"
)

// lastArg keeps a value that ends in ';' from ending the command it is an argument of.
func lastArg(v string) string {
	if strings.HasSuffix(v, ";") {
		return v[:len(v)-1] + `\;`
	}
	return v
}

// pieces cuts v into parts of at most argPiece bytes, between characters. An empty v
// is one empty part.
func pieces(v string) []string {
	var out []string
	for len(v) > argPiece {
		n := argPiece
		for n > argPiece-utf8.UTFMax && !utf8.RuneStart(v[n]) {
			n--
		}
		out = append(out, v[:n])
		v = v[n:]
	}
	return append(out, v)
}

// scratchName is an option name no other write is using.
func scratchName() (string, error) {
	var b [8]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return scratchPrefix + hex.EncodeToString(b[:]), nil
}

func optionArgs(scope []string, rest ...string) []string {
	return append(append([]string{"set-option"}, scope...), rest...)
}

// fillScratch stores v, of any length, in the option name. Not atomic: only for a
// scratch option nothing else reads.
func (c *Controller) fillScratch(scope []string, name, v string) error {
	for i, p := range pieces(v) {
		args := optionArgs(scope, "--", name, lastArg(p))
		if i > 0 {
			args = optionArgs(scope, "-a", "--", name, lastArg(p))
		}
		if _, err := c.runTmux(args...); err != nil {
			return err
		}
	}
	return nil
}

// setUserOption sets a user option of any length. scope is set-option's flags for
// where it lives: "-g", "-s", or "-t", id.
func (c *Controller) setUserOption(scope []string, name, val string) error {
	if len(val) <= argPiece {
		_, err := c.runTmux(optionArgs(scope, name, lastArg(val))...)
		return err
	}
	tag, err := scratchName()
	if err != nil {
		return err
	}
	drop := optionArgs(scope, "-q", "-u", "--", tag)
	if err = c.fillScratch(scope, tag, val); err == nil {
		move := optionArgs(scope, "-F", "--", name, "#{"+tag+"}")
		_, err = c.runTmux(append(append(move, ";"), drop...)...)
	}
	if err != nil {
		c.runTmux(drop...)
	}
	return err
}

// setBuffer stores text in the paste buffer name ("" for a new automatic one).
func (c *Controller) setBuffer(name, text string) error {
	args := []string{"set-buffer"}
	if len(text) > argPiece && c.runIn != nil {
		args = []string{"load-buffer"}
	}
	if name != "" {
		args = append(args, "-b", name)
	}
	if args[0] == "load-buffer" {
		_, err := c.runIn(text, append(args, "-")...)
		return err
	}
	// `--` so a clip that starts with "-" is data, not a flag.
	_, err := c.runTmux(append(args, "--", lastArg(text))...)
	return err
}
