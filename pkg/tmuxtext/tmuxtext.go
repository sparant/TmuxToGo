// Package tmuxtext undoes what a tmux client's printing does to a stored value.
package tmuxtext

import (
	"encoding/json"
	"regexp"
	"strings"
)

// tmux 3.4 prints a '\' before every '$' that starts a name or "${", in what
// show-options and display-message print. The stored value is as it was written.
var printedDollar = regexp.MustCompile(`\\\$([A-Za-z_{])`)

// JSON is a JSON option value as stored, given what tmux printed for it. "\$" is not
// an escape JSON has, so a printed value that is valid JSON was not touched, and one
// that is valid once those backslashes are gone is the stored one: no version check.
// Anything else is returned as printed.
func JSON(printed string) string {
	if json.Valid([]byte(printed)) {
		return printed
	}
	if s := printedDollar.ReplaceAllString(printed, "$$$1"); json.Valid([]byte(s)) {
		return s
	}
	return printed
}

// Printed undoes tmux 3.4's escaping in anything a client printed: it put one '\'
// before every '$name' / '${', so a window name, session name, pane title, path,
// start command or hook command read back changed (item 313). Call it only on a
// server that does this (Escapes tells); on any other a stored "\$x" would lose
// its backslash.
func Printed(printed string) string {
	if !strings.Contains(printed, "\\$") {
		return printed
	}
	return printedDollar.ReplaceAllString(printed, "$$$1")
}

// Probe is the argument list of a command whose printed answer tells whether the
// server escapes: "$a" printed back.
var Probe = []string{"display-message", "-p", "$a"}

// Escapes reports, from the answer to Probe, that this server prints '\$name'.
func Escapes(probeAnswer string) bool {
	return strings.TrimRight(probeAnswer, "\n") == "\\$a"
}
