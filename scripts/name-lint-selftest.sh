#!/usr/bin/env bash
# Tests for name-lint.sh, the old-name lint the TmuxToGo rename leaves in each repo.
#
# Pins: a clean repo passes; a planted `webtmux`, `Webtmux`, `web-tmux` and old short-prefix token
# (`@wt_state`, and `WTL_TMUXTOGO`, the rules-1–4 form of a listed token) each fail on their own; a
# path carrying the name fails; the allowlisted README fork line passes while the same text elsewhere
# fails; a `path` allow entry, a binary and an untracked file are not read; a dropped token (bare `wt`)
# passes; a copy of the lint finds its prefix list beside itself, and fails setup (exit 2) without one.
#
# Run: scripts/name-lint-selftest.sh
set -uo pipefail
unset $(git rev-parse --local-env-vars)   # a git hook's GIT_DIR would override every -C below
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LINT="${SCRIPT_DIR}/name-lint.sh"
PLIST="${SCRIPT_DIR}/rename-tmuxtogo.prefix-list"
T="$(mktemp -d)"
trap 'find "$T" -delete 2>/dev/null' EXIT
G() { git -c user.name=t -c user.email=t@example.invalid -c init.defaultBranch=main "$@"; }
PASS=0; FAIL=0
ok()  { echo "  PASS: $1"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL: $1"; FAIL=$((FAIL + 1)); }
README_LINE='TmuxToGo began as a fork of [webtmux](https://github.com/chrismccord/webtmux), itself a fork of [gotty](https://github.com/yudai/gotty).'

# a copied lint, as 02/03 install it: name-lint.sh + its prefix list side by side
mkdir -p "$T/bin"; cp "$LINT" "$PLIST" "$T/bin/"; L="$T/bin/name-lint.sh"

base_repo() {   # $1 dir: a clean TmuxToGo repo with the README fork line allowlisted
	local d="$1"; mkdir -p "$d/docs/history"; G init -q "$d"
	printf '# TmuxToGo\n\n%s\n\nRun `tmuxtogo` with @ttg_state set.\n' "$README_LINE" > "$d/README.md"
	printf 'func (wt *WebTTY) run() {}\nvar user = "wt:wt"\n' > "$d/main.go"
	printf 'old notes: webtmux\n' > "$d/docs/history/old.md"
	printf 'PNG\x00webtmux @wt_state\n' > "$d/logo.png"
	printf '# allow\npath docs/history/*\nline %s\n' "$README_LINE" > "$d/.name-lint-allow"
	G -C "$d" add -A; G -C "$d" commit -qm base
}
run_lint() { out="$("$L" "$1" 2>&1)"; rc=$?; }

echo "── quiet on good ──────────────────────────────────────────────────────────"
base_repo "$T/clean"; echo 'webtmux untracked' > "$T/clean/scratch.txt"
run_lint "$T/clean"
if [ $rc -eq 0 ]; then ok "clean repo passes (README fork line, path allow, binary, untracked file, bare wt)"; else bad "clean repo failed: $out"; fi

echo "── fires on bad: each planted name fails on its own ───────────────────────"
plant() {   # $1 label, $2 file, $3 text
	local d="$T/p-$1"; base_repo "$d"; mkdir -p "$(dirname "$d/$2")"; printf '%s\n' "$3" > "$d/$2"; G -C "$d" add -A; G -C "$d" commit -qm plant
	run_lint "$d"
	if [ $rc -eq 1 ] && printf '%s' "$out" | command grep -qF "$2"; then ok "$1 fails ($(printf '%s' "$out" | head -1))"
	else bad "$1 not caught (rc=$rc): $out"; fi
}
plant webtmux     src/a.go   'import "webtmux/pkg/x"'
plant Webtmux     App.swift  'struct WebtmuxApp {}'
plant web-tmux    notes.md   'the web-tmux page'
plant WEBTMUX     env.sh     'export WEBTMUX_PIN=1'
plant @wt_state   tmux.go    'opt := "@wt_state_desktop"; o := "@wt_state"'
plant wt-host     page.css   '.wt-host { color: red }'
plant WTL_TMUXTOGO probe.go  'k := "\nWTL_TMUXTOGO="'
plant fork-line-elsewhere other.md "x $README_LINE"

# a source file with a NUL byte in it is still text (resources/js/window-tree.js has one)
d="$T/p-nuljs"; base_repo "$d"; printf 'const k = `a\x00b`; // @wt_working\n' > "$d/tree.js"
G -C "$d" add -A; G -C "$d" commit -qm nul; run_lint "$d"
if [ $rc -eq 1 ] && printf '%s' "$out" | command grep -q 'tree.js:1: @wt_working'; then ok "a .js file with a NUL byte is linted"
else bad ".js with a NUL byte skipped (rc=$rc): $out"; fi

# a path carrying the old name
d="$T/p-path"; base_repo "$d"; mkdir -p "$d/webtmux-launch"; echo ok > "$d/webtmux-launch/main.go"
G -C "$d" add -A; G -C "$d" commit -qm path; run_lint "$d"
if [ $rc -eq 1 ] && printf '%s' "$out" | command grep -q 'webtmux-launch/main.go (path)'; then ok "a path with webtmux fails"
else bad "path not caught (rc=$rc): $out"; fi

# a working-tree edit to a tracked file is linted (the lint reads tracked files' current content)
d="$T/p-wt"; base_repo "$d"; echo 'webtmux' >> "$d/main.go"; run_lint "$d"
if [ $rc -eq 1 ]; then ok "an uncommitted edit to a tracked file is linted"; else bad "uncommitted edit not linted: $out"; fi

echo "── setup ──────────────────────────────────────────────────────────────────"
mkdir -p "$T/lone"; cp "$LINT" "$T/lone/"; out="$("$T/lone/name-lint.sh" "$T/clean" 2>&1)"; rc=$?
if [ $rc -eq 2 ] && printf '%s' "$out" | command grep -q 'prefix list not found'; then ok "no prefix list beside it: exit 2"
else bad "missing prefix list not reported (rc=$rc): $out"; fi
out="$("$T/lone/name-lint.sh" "$T/clean" --prefix-list "$PLIST" 2>&1)"; rc=$?
if [ $rc -eq 0 ]; then ok "--prefix-list finds the list"; else bad "--prefix-list failed: $out"; fi

echo
echo "Passed: $PASS  Failed: $FAIL"
[ "$FAIL" -eq 0 ]
