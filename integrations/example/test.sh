#!/usr/bin/env bash
# Tests the toy integration: the pattern a contributed test.sh follows.
. "$(dirname "$0")/../testlib.sh"; wt_init example

wt_detect;  check "fresh machine is missing" "$state" missing
wt_dry apply; case "$out" in *"hello from"*) ok "dry run shows the change";; *) no "dry run shows the change ($out)";; esac
[ -e "$HOME/.webtmux-example" ] && no "dry run wrote nothing" || ok "dry run wrote nothing"
wt_apply;   check "apply exits 0" "$rc" 0
wt_detect;  check "after apply is current" "$state" current
wt_apply;   wt_detect; check "apply twice is a no-op" "$state" current
echo changed > "$HOME/.webtmux-example"
wt_detect;  check "a user edit is modified" "$state" modified
wt_apply
WT_TEST_VERSION=2 wt_detect; check "same content under a newer launcher is current" "$state" current
echo changed > "$HOME/.webtmux-example"
WT_TEST_VERSION=2 wt_detect; check "old payload and changed file is outdated" "$state" outdated
WT_TEST_VERSION=0 wt_detect; check "a newer machine is newer" "$state" newer
wt_remove;  [ -e "$HOME/.webtmux-example" ] && no "remove removes it" || ok "remove removes it"
wt_done
