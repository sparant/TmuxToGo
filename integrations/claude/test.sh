#!/usr/bin/env bash
# The claude integration against a throwaway HOME, with stub `claude` and `tmux` on
# the PATH. Needs the real jq (the integration requires it); skips without it.
. "$(dirname "$0")/../testlib.sh"; wt_init claude
if ! command -v jq >/dev/null 2>&1; then echo "note: jq not found — skipping"; exit 0; fi

stub="$WT_TMP/stub"; mkdir -p "$stub"
for t in claude tmux; do printf '#!/bin/sh\nexit 0\n' > "$stub/$t"; chmod +x "$stub/$t"; done
export PATH="$stub:$PATH"
S="$HOME/.claude/settings.json"; mkdir -p "$HOME/.claude"
user='{"model":"opus","env":{"A":"1"},"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"echo mine"}]}],"Stop":[{"hooks":[{"type":"command","command":"notify-me"}]}]},"permissions":{"allow":["Bash(ls)"]}}'

wt_detect; check "no settings file is missing" "$state" missing
echo "$user" > "$S"
wt_detect; check "settings without our hooks is missing" "$state" missing
wt_dry apply; case "$out" in *"@wt_working"*) ok "dry run shows the merge";; *) no "dry run shows the merge";; esac
[ "$(jq -c . "$S")" = "$(echo "$user" | jq -c .)" ] && ok "dry run changed nothing" || no "dry run changed nothing"

wt_apply; check "apply exits 0" "$rc" 0
wt_detect; check "after apply is current" "$state" current
check "unrelated keys keep their order" "$(jq -c 'keys_unsorted' "$S")" '["model","env","hooks","permissions"]'
check "unrelated values are kept" "$(jq -c '[.model, .env, .permissions]' "$S")" '["opus",{"A":"1"},{"allow":["Bash(ls)"]}]'
check "the user's own hook groups are kept" "$(jq -r '[.hooks.PreToolUse[0].hooks[0].command, .hooks.Stop[0].hooks[0].command] | join(",")' "$S")" "echo mine,notify-me"
check "ours are added after the user's" "$(jq -r '.hooks.PreToolUse | length' "$S")" 2
check "all seven events carry ours" "$(jq -r '[.hooks[] | select(map(.hooks[0].command | contains("@wt_working")) | any)] | length' "$S")" 7
[ -f "$WT_INT_BACKUP/settings.json" ] && ok "the file was backed up first" || no "the file was backed up first"

cp "$S" "$WT_TMP/after-one"
wt_apply; check "apply twice exits 0" "$rc" 0
cmp -s "$S" "$WT_TMP/after-one" && ok "apply twice is a no-op" || no "apply twice is a no-op"
check "still one group of ours per event" "$(jq -r '.hooks.PreToolUse | length' "$S")" 2

# a user edit to one of our groups
jq '.hooks.Stop[-1].hooks[0].command = "tmux set -w @wt_working 9"' "$S" > "$WT_TMP/e" && cp "$WT_TMP/e" "$S"
wt_detect; check "an edited group of ours is modified" "$state" modified
wt_apply; wt_detect; check "re-apply repairs it" "$state" current
check "and keeps the user's Stop hook" "$(jq -r '.hooks.Stop[0].hooks[0].command' "$S")" notify-me

# one of ours deleted
jq 'del(.hooks.SessionEnd)' "$S" > "$WT_TMP/e" && cp "$WT_TMP/e" "$S"
wt_detect; check "a missing event is modified" "$state" modified
WT_TEST_VERSION=$((WT_VERSION + 1)) wt_detect; check "an older payload is outdated" "$state" outdated
WT_TEST_VERSION=$((WT_VERSION - 1)) wt_detect; check "a newer payload on the machine is newer" "$state" newer
wt_apply

# remove restores the user's file (as data: jq reformats it)
wt_dry remove; case "$out" in *"-"*"@wt_working"*) ok "remove dry run shows the removal";; *) no "remove dry run shows the removal ($out)";; esac
wt_remove
check "remove leaves exactly the user's settings" "$(jq -c . "$S")" "$(echo "$user" | jq -c .)"
check "and in their key order" "$(jq -c keys_unsorted "$S")" '["model","env","hooks","permissions"]'
wt_detect; check "removed is missing again" "$state" missing

# a file only we wrote goes back to {}
rm -f "$S"; wt_apply; wt_remove
check "remove from a file we created leaves {}" "$(jq -c . "$S")" '{}'

# unparsable: broken, and never rewritten
printf '{ "model": "opus", ' > "$S"; cp "$S" "$WT_TMP/bad"
wt_detect; check "an unparsable file is broken" "$state" broken
wt_apply; [ "$rc" != 0 ] && ok "apply refuses it" || no "apply refuses it"
cmp -s "$S" "$WT_TMP/bad" && ok "and leaves it untouched" || no "and leaves it untouched"
echo '[1,2]' > "$S"; wt_detect; check "a non-object file is broken" "$state" broken
wt_remove; check "remove refuses an unparsable file too" "$(cat "$S")" '[1,2]'
printf '{"hooks": 3}' > "$S"; wt_detect; check "a non-object hooks is broken" "$state" broken

# requires: jq tmux claude
echo "$user" > "$S"
mkdir -p "$WT_TMP/nojq"; ln -s "$(command -v sh)" "$WT_TMP/nojq/sh"
for t in claude tmux; do ln -s "$stub/$t" "$WT_TMP/nojq/$t"; done
WT_TEST_PATH="$WT_TMP/nojq" wt_detect; check "without jq it is not-applicable" "$state" not-applicable
case "$out" in *jq*) ok "and says which tool";; *) no "and says which tool ($out)";; esac
rm "$WT_TMP/nojq/claude"
WT_TEST_PATH="$WT_TMP/nojq" wt_detect; check "without claude it is not-applicable" "$state" not-applicable

# a symlinked settings file (dotfile managers) stays a symlink and keeps its mode
mkdir -p "$WT_TMP/dot"; echo "$user" > "$WT_TMP/dot/s.json"; chmod 644 "$WT_TMP/dot/s.json"
rm -f "$S"; ln -s "$WT_TMP/dot/s.json" "$S"
wt_apply; [ -L "$S" ] && ok "apply keeps a symlinked settings file a symlink" || no "apply keeps a symlinked settings file a symlink"
check "and writes through it" "$(jq -r '.hooks | has("Stop")' "$WT_TMP/dot/s.json")" true
wt_remove; [ -L "$S" ] && ok "remove keeps the symlink" || no "remove keeps the symlink"
rm -f "$S"; echo "$user" > "$S"

wt_apply; wt_run verify "$WT_INT_DIR" 0; check "verify passes on an applied machine" "$rc" 0
jq 'del(.hooks.Stop)' "$S" > "$WT_TMP/e" && cp "$WT_TMP/e" "$S"
wt_run verify "$WT_INT_DIR" 0; [ "$rc" != 0 ] && ok "verify fails when a hook is gone" || no "verify fails when a hook is gone"
wt_done
