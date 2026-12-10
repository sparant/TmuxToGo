package tmux

import (
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

// The match trace: how recognition (AppKey) reached its answer for one argv, level by
// level. AppKey is Trace's result, so the editor that draws a trace cannot show a
// different answer than recognition gives.
//
// PRIVACY. A trace CARRIES THE COMMAND LINE (each level's line). It is built only to
// answer a TmuxAppTraceRequest from a connection that may write (webtty/tmux.go), sent
// in that one reply and dropped. It is never put in the layout or the state, never
// cached and never logged; AppKey keeps only its Result, which holds no argv.

// maxTraceLine caps each level's line in a trace (bytes, cut at a rune boundary).
const maxTraceLine = 4096

// RuleRef names a pattern in the editor's terms: the layer it lives in ("server" or
// "mine"), its application's key, and its index in that application's patterns.
type RuleRef struct {
	Layer string `json:"layer"`
	Key   string `json:"key"`
	Index int    `json:"index"`
}

// TraceTry is one pattern's outcome at one level: the winning pattern, or a draft
// (matched or not, so the editor can say "your pattern matches here, but … wins first").
type TraceTry struct {
	Ref   *RuleRef `json:"ruleRef,omitempty"`
	App   string   `json:"app"`
	Label string   `json:"label,omitempty"`
	// Span is where the pattern matched, [from, to) in runes of the (cut) line; absent
	// when it did not match.
	Span  []int `json:"span,omitempty"`
	Draft bool  `json:"draft,omitempty"`
	Wins  bool  `json:"wins,omitempty"`
}

// TraceLevel is one line recognition tried: the full line (depth 0), then the line
// left after each wrapper was peeled (Peeled names the wrapper: "sudo", "nice", …).
type TraceLevel struct {
	Depth  int        `json:"depth"`
	Line   string     `json:"line"`
	Peeled string     `json:"peeled"`
	Tried  []TraceTry `json:"tried"`
}

// TraceResult is the answer: the application, how it was reached ("rule": a pattern;
// "builtin": tmuxtogo's own recognition of a program; "default": the program's name
// when nothing else applied; "title": a pane-title rule, item 279) and at which level.
type TraceResult struct {
	Key   string   `json:"key"`
	Label string   `json:"label"`
	Via   string   `json:"via"`
	Level int      `json:"level"`
	Ref   *RuleRef `json:"ruleRef,omitempty"`
}

// Info is the result as recognition reports it.
func (r TraceResult) Info() AppInfo { return AppInfo{Key: r.Key, Label: r.Label} }

// TraceError is a draft pattern that does not compile, with RE2's message.
type TraceError struct {
	Ref     *RuleRef `json:"ruleRef,omitempty"`
	Message string   `json:"message"`
}

// AppTrace is the whole trace. Source (where the answer came from: "proc", "ps" or
// "name", the pane's command name when no process table could be read, or "pane_title"
// when a title rule named the app behind a wrapper; apptitle.go) is set by the caller
// that probed it (detectApp).
type AppTrace struct {
	Source    string       `json:"source,omitempty"`
	Levels    []TraceLevel `json:"levels"`
	Result    TraceResult  `json:"result"`
	Errors    []TraceError `json:"errors,omitempty"`
	Truncated bool         `json:"truncated,omitempty"`
}

// CompileDraft compiles one pattern leniently: the reason it is unusable comes back as
// an error, for the editor to show in place. Nothing is stored.
func CompileDraft(r Rule) (Rule, error) {
	if r.Match == "" || len(r.Match) > maxMatchLen {
		return r, fmt.Errorf("a pattern must be 1-%d characters", maxMatchLen)
	}
	re, err := regexp.Compile(r.Match)
	if err != nil {
		return r, err
	}
	if !keyRE.MatchString(r.Key) {
		return r, fmt.Errorf("the application's key must be 1-%d letters, digits or . _ + @ -", maxKeyLen)
	}
	if len([]rune(r.Label)) > maxLabelLen || strings.ContainsAny(r.Label, "\x00\r\n\t") {
		r.Label = ""
	}
	r.re = re
	return r, nil
}

// cutLine cuts s to maxTraceLine bytes at a rune boundary.
func cutLine(s string) (string, bool) {
	if len(s) <= maxTraceLine {
		return s, false
	}
	n := maxTraceLine
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n], true
}

// runeSpan turns a byte match in full into rune offsets, clamped to the cut line.
func runeSpan(full string, loc []int, cutRunes int) []int {
	from := utf8.RuneCountInString(full[:loc[0]])
	to := from + utf8.RuneCountInString(full[loc[0]:loc[1]])
	if from > cutRunes {
		from = cutRunes
	}
	if to > cutRunes {
		to = cutRunes
	}
	return []int{from, to}
}

func tryOf(r *Rule, loc []int, full string, cutRunes int, wins bool) TraceTry {
	t := TraceTry{Ref: r.Ref, App: r.Key, Label: r.Label, Draft: r.Draft, Wins: wins}
	if loc != nil {
		t.Span = runeSpan(full, loc, cutRunes)
	}
	return t
}

func labelOf(r *Rule) string {
	if r.Label != "" {
		return r.Label
	}
	return r.Key
}

// Trace runs recognition on argv with rules (in order; drafts among them are compiled
// leniently, a bad one reported in Errors and skipped) and records every level.
func Trace(argv []string, rules []Rule) AppTrace {
	t := AppTrace{Levels: []TraceLevel{}}
	cand := make([]Rule, 0, len(rules))
	for _, r := range rules {
		if r.Draft && r.re == nil {
			c, err := CompileDraft(r)
			if err != nil {
				t.Errors = append(t.Errors, TraceError{Ref: r.Ref, Message: err.Error()})
				continue
			}
			r = c
		}
		cand = append(cand, r)
	}
	finish := func(info AppInfo, via string, level int, ref *RuleRef) AppTrace {
		t.Result = TraceResult{Key: info.Key, Label: info.Label, Via: via, Level: level, Ref: ref}
		return t
	}
	cur := stripEnv(argv)
	peeled := ""
	for depth := 0; ; depth++ {
		if len(cur) == 0 {
			return finish(AppInfo{Key: "shell", Label: "shell"}, "default", depth, nil)
		}
		joined := strings.Join(cur, " ")
		line, cut := cutLine(joined)
		if cut {
			t.Truncated = true
		}
		cutRunes := utf8.RuneCountInString(line)
		lvl := TraceLevel{Depth: depth, Line: line, Peeled: peeled, Tried: []TraceTry{}}
		var win *Rule
		for i := range cand {
			r := &cand[i]
			if r.re == nil {
				continue
			}
			if win == nil {
				if loc := r.re.FindStringIndex(joined); loc != nil {
					win = r
					lvl.Tried = append(lvl.Tried, tryOf(r, loc, joined, cutRunes, true))
					continue
				}
			}
			if r.Draft {
				lvl.Tried = append(lvl.Tried, tryOf(r, r.re.FindStringIndex(joined), joined, cutRunes, false))
			}
		}
		t.Levels = append(t.Levels, lvl)
		if win != nil {
			return finish(AppInfo{Key: win.Key, Label: labelOf(win)}, "rule", depth, win.Ref)
		}
		if depth >= maxUnwrap {
			return finish(plainApp(progName(cur[0])), "default", depth, nil)
		}
		res, next := unwrapStep(cur)
		if res != nil {
			via := "builtin"
			if *res == plainApp(progName(cur[0])) {
				via = "default" // just the program's name
			}
			return finish(*res, via, depth, nil)
		}
		if len(stripEnv(next)) == 0 {
			return finish(plainApp(progName(cur[0])), "default", depth, nil) // a wrapper with nothing wrapped
		}
		peeled = progName(cur[0])
		cur = stripEnv(next)
	}
}
