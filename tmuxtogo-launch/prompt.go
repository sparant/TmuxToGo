package main

// Asking the user to choose, when the launcher genuinely cannot know.
//
// Several tmuxtogo instances running is such a moment: any automatic pick would
// be a guess that silently connects you to the wrong server. (Several tmux
// sessions is NOT — `tmux attach` has a well-known answer for that, and the
// launcher gives the same one; see pickSession.)
//
// When there is no terminal to ask (a script, a cron job, a pipe), asking is
// impossible and guessing is still wrong, so the launcher fails and names the
// flag that would have decided it.

import (
	"os"

	"tmuxtogo/pkg/launch"
)

// newChooser asks on the terminal.
func newChooser() launch.Chooser {
	return launch.NewTextChooser(os.Stdin, os.Stderr, stdinIsTerminal(), answeredPrompt)
}

// stdinIsTerminal avoids a dependency on x/term for one bit of information.
//
// A pipe or a regular file is obviously not a terminal. The trap — found by the
// end-to-end suite — is that `< /dev/null` IS a character device, so the mode
// check alone calls it a terminal, the launcher prompts, and the read returns
// EOF instantly: a script gets "no choice made" instead of the message naming
// the flag it should have passed. Comparing against /dev/null itself covers the
// one realistic case the mode bit gets wrong.
func stdinIsTerminal() bool {
	fi, err := os.Stdin.Stat()
	if err != nil || fi.Mode()&os.ModeCharDevice == 0 {
		return false
	}
	if devNull, err := os.Stat(os.DevNull); err == nil && os.SameFile(fi, devNull) {
		return false
	}
	return true
}
