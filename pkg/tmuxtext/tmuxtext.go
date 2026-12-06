// Package tmuxtext undoes what a tmux client's printing does to a stored value.
package tmuxtext

import (
	"encoding/json"
	"regexp"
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
