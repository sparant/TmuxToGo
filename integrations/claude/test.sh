#!/usr/bin/env bash
# The claude integration against a throwaway HOME, with stub `claude` and `tmux` on
# the PATH. Needs the real jq (the integration requires it); skips without it.
. "$(dirname "$0")/../testlib.sh"; ttg_init claude
if ! command -v jq >/dev/null 2>&1; then echo "note: jq not found — skipping"; exit 0; fi

stub="$TTG_TMP/stub"; mkdir -p "$stub"
for t in claude tmux; do printf '#!/bin/sh\nexit 0\n' > "$stub/$t"; chmod +x "$stub/$t"; done
export PATH="$stub:$PATH"
S="$HOME/.claude/settings.json"; mkdir -p "$HOME/.claude"
user='{"model":"opus","env":{"A":"1"},"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"echo mine"}]}],"Stop":[{"hooks":[{"type":"command","command":"notify-me"}]}]},"permissions":{"allow":["Bash(ls)"]}}'

ttg_detect; check "no settings file is missing" "$state" missing
echo "$user" > "$S"
ttg_detect; check "settings without our hooks is missing" "$state" missing
ttg_dry apply; case "$out" in *"@ttg_working"*) ok "dry run shows the merge";; *) no "dry run shows the merge";; esac
[ "$(jq -c . "$S")" = "$(echo "$user" | jq -c .)" ] && ok "dry run changed nothing" || no "dry run changed nothing"

ttg_apply; check "apply exits 0" "$rc" 0
ttg_detect; check "after apply is current" "$state" current
check "unrelated keys keep their order" "$(jq -c 'keys_unsorted' "$S")" '["model","env","hooks","permissions"]'
check "unrelated values are kept" "$(jq -c '[.model, .env, .permissions]' "$S")" '["opus",{"A":"1"},{"allow":["Bash(ls)"]}]'
check "the user's own hook groups are kept" "$(jq -r '[.hooks.PreToolUse[0].hooks[0].command, .hooks.Stop[0].hooks[0].command] | join(",")' "$S")" "echo mine,notify-me"
check "ours are added after the user's" "$(jq -r '.hooks.PreToolUse | length' "$S")" 2
check "all seven events carry ours" "$(jq -r '[.hooks[] | select(map(.hooks[0].command | contains("@ttg_working")) | any)] | length' "$S")" 7
[ -f "$TTG_INT_BACKUP/settings.json" ] && ok "the file was backed up first" || no "the file was backed up first"

cp "$S" "$TTG_TMP/after-one"
ttg_apply; check "apply twice exits 0" "$rc" 0
cmp -s "$S" "$TTG_TMP/after-one" && ok "apply twice is a no-op" || no "apply twice is a no-op"
check "still one group of ours per event" "$(jq -r '.hooks.PreToolUse | length' "$S")" 2

# a user edit to one of our groups
jq '.hooks.Stop[-1].hooks[0].command = "tmux set -w @ttg_working 9"' "$S" > "$TTG_TMP/e" && cp "$TTG_TMP/e" "$S"
ttg_detect; check "an edited group of ours is modified" "$state" modified
ttg_apply; ttg_detect; check "re-apply repairs it" "$state" current
check "and keeps the user's Stop hook" "$(jq -r '.hooks.Stop[0].hooks[0].command' "$S")" notify-me

# one of ours deleted
jq 'del(.hooks.SessionEnd)' "$S" > "$TTG_TMP/e" && cp "$TTG_TMP/e" "$S"
ttg_detect; check "a missing event is modified" "$state" modified
TTG_TEST_VERSION=$((TTG_VERSION + 1)) ttg_detect; check "an older payload is outdated" "$state" outdated
TTG_TEST_VERSION=$((TTG_VERSION - 1)) ttg_detect; check "a newer payload on the machine is newer" "$state" newer
ttg_apply

# remove restores the user's file (as data: jq reformats it)
ttg_dry remove; case "$out" in *"-"*"@ttg_working"*) ok "remove dry run shows the removal";; *) no "remove dry run shows the removal ($out)";; esac
ttg_remove
check "remove leaves exactly the user's settings" "$(jq -c . "$S")" "$(echo "$user" | jq -c .)"
check "and in their key order" "$(jq -c keys_unsorted "$S")" '["model","env","hooks","permissions"]'
ttg_detect; check "removed is missing again" "$state" missing

# a file only we wrote goes back to {}
rm -f "$S"; ttg_apply; ttg_remove
check "remove from a file we created leaves {}" "$(jq -c . "$S")" '{}'

# unparsable: broken, and never rewritten
printf '{ "model": "opus", ' > "$S"; cp "$S" "$TTG_TMP/bad"
ttg_detect; check "an unparsable file is broken" "$state" broken
ttg_apply; [ "$rc" != 0 ] && ok "apply refuses it" || no "apply refuses it"
cmp -s "$S" "$TTG_TMP/bad" && ok "and leaves it untouched" || no "and leaves it untouched"
echo '[1,2]' > "$S"; ttg_detect; check "a non-object file is broken" "$state" broken
ttg_remove; check "remove refuses an unparsable file too" "$(cat "$S")" '[1,2]'
printf '{"hooks": 3}' > "$S"; ttg_detect; check "a non-object hooks is broken" "$state" broken

# requires: jq tmux claude
echo "$user" > "$S"
mkdir -p "$TTG_TMP/nojq"; ln -s "$(command -v sh)" "$TTG_TMP/nojq/sh"
for t in claude tmux; do ln -s "$stub/$t" "$TTG_TMP/nojq/$t"; done
TTG_TEST_PATH="$TTG_TMP/nojq" ttg_detect; check "without jq it is not-applicable" "$state" not-applicable
case "$out" in *jq*) ok "and says which tool";; *) no "and says which tool ($out)";; esac
rm "$TTG_TMP/nojq/claude"
TTG_TEST_PATH="$TTG_TMP/nojq" ttg_detect; check "without claude it is not-applicable" "$state" not-applicable

# a symlinked settings file (dotfile managers) stays a symlink and keeps its mode
mkdir -p "$TTG_TMP/dot"; echo "$user" > "$TTG_TMP/dot/s.json"; chmod 644 "$TTG_TMP/dot/s.json"
rm -f "$S"; ln -s "$TTG_TMP/dot/s.json" "$S"
ttg_apply; [ -L "$S" ] && ok "apply keeps a symlinked settings file a symlink" || no "apply keeps a symlinked settings file a symlink"
check "and writes through it" "$(jq -r '.hooks | has("Stop")' "$TTG_TMP/dot/s.json")" true
ttg_remove; [ -L "$S" ] && ok "remove keeps the symlink" || no "remove keeps the symlink"
rm -f "$S"; echo "$user" > "$S"

ttg_apply; ttg_run verify "$TTG_INT_DIR" 0; check "verify passes on an applied machine" "$rc" 0
jq 'del(.hooks.Stop)' "$S" > "$TTG_TMP/e" && cp "$TTG_TMP/e" "$S"
ttg_run verify "$TTG_INT_DIR" 0; [ "$rc" != 0 ] && ok "verify fails when a hook is gone" || no "verify fails when a hook is gone"
ttg_done
