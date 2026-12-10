#!/usr/bin/env bash
# Tests the toy integration: the pattern a contributed test.sh follows.
. "$(dirname "$0")/../testlib.sh"; ttg_init example

ttg_detect;  check "fresh machine is missing" "$state" missing
ttg_dry apply; case "$out" in *"hello from"*) ok "dry run shows the change";; *) no "dry run shows the change ($out)";; esac
[ -e "$HOME/.tmuxtogo-example" ] && no "dry run wrote nothing" || ok "dry run wrote nothing"
ttg_apply;   check "apply exits 0" "$rc" 0
ttg_detect;  check "after apply is current" "$state" current
ttg_apply;   ttg_detect; check "apply twice is a no-op" "$state" current
echo changed > "$HOME/.tmuxtogo-example"
ttg_detect;  check "a user edit is modified" "$state" modified
ttg_apply
TTG_TEST_VERSION=2 ttg_detect; check "same content under a newer launcher is current" "$state" current
echo changed > "$HOME/.tmuxtogo-example"
TTG_TEST_VERSION=2 ttg_detect; check "old payload and changed file is outdated" "$state" outdated
TTG_TEST_VERSION=0 ttg_detect; check "a newer machine is newer" "$state" newer
ttg_remove;  [ -e "$HOME/.tmuxtogo-example" ] && no "remove removes it" || ok "remove removes it"
ttg_done
