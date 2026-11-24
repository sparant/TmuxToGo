#!/usr/bin/env bash
# The bash integration, against a throwaway HOME. `current` needs a real bash -i,
# `verify` needs tmux (skipped without it).
. "$(dirname "$0")/../testlib.sh"; wt_init bash
BEGIN='# >>> webtmux stoplights >>>'
real_tmux=0; command -v tmux >/dev/null 2>&1 && real_tmux=1
if [ "$real_tmux" = 0 ]; then   # the manifest requires tmux: a stub satisfies it
  mkdir -p "$WT_TMP/stub"; printf '#!/bin/sh\nexit 0\n' > "$WT_TMP/stub/tmux"; chmod +x "$WT_TMP/stub/tmux"
  export PATH="$WT_TMP/stub:$PATH"
fi

printf 'export FOO=1\nalias ll="ls -l"\n' > "$HOME/.bashrc"
cp "$HOME/.bashrc" "$WT_TMP/bashrc.orig"

wt_detect; check "fresh machine is missing" "$state" missing
wt_dry apply
case "$out" in *"+$BEGIN"*) ok "dry run shows the block as a diff";; *) no "dry run shows the block ($out)";; esac
cmp -s "$HOME/.bashrc" "$WT_TMP/bashrc.orig" && ok "dry run changed nothing" || no "dry run changed nothing"

wt_apply; check "apply exits 0" "$rc" 0
[ "$(grep -cxF "$BEGIN" "$HOME/.bashrc")" = 1 ] && ok "one block in .bashrc" || no "one block in .bashrc"
[ -f "$WT_INT_BACKUP/.bashrc" ] && ok "the user's file was backed up first" || no "the user's file was backed up first"
wt_detect; check "after apply is current" "$state" current

cp "$HOME/.bashrc" "$WT_TMP/after-one"
wt_apply; check "apply twice exits 0" "$rc" 0
cmp -s "$HOME/.bashrc" "$WT_TMP/after-one" && ok "apply twice leaves the file as it was" || no "apply twice leaves the file as it was"
case "$out" in *"no changes"*) ok "second apply says no changes";; *) no "second apply says no changes ($out)";; esac

# user edit inside the block
sed 's/^\[ -n "\$BASH_VERSION" \]/# edited by hand: [ -n "$BASH_VERSION" ]/' "$HOME/.bashrc" > "$WT_TMP/edited" 2>/dev/null
cp "$HOME/.bashrc" "$WT_TMP/good"
cmp -s "$WT_TMP/edited" "$WT_TMP/good" && no "(the test's own edit changed nothing)"
cp "$WT_TMP/edited" "$HOME/.bashrc"
wt_detect; check "a user edit inside the block is modified" "$state" modified
cp "$WT_TMP/good" "$HOME/.bashrc"

# half a block
grep -vxF '# <<< webtmux stoplights <<<' "$WT_TMP/good" > "$HOME/.bashrc"
wt_detect; check "a half block is broken" "$state" broken
cp "$HOME/.bashrc" "$WT_TMP/half"
wt_apply; [ "$rc" != 0 ] && ok "apply refuses a half block" || no "apply refuses a half block"
cmp -s "$HOME/.bashrc" "$WT_TMP/half" && ok "and leaves the file untouched" || no "and leaves the file untouched"
cp "$WT_TMP/good" "$HOME/.bashrc"

# payload versions
WT_TEST_VERSION=$((WT_VERSION + 1)) wt_detect; check "an older payload is outdated" "$state" outdated
WT_TEST_VERSION=$((WT_VERSION - 1)) wt_detect; check "a newer payload on the machine is newer" "$state" newer
rm -f "$WT_INT_DIR/hooks.sh"
wt_detect; check "a block without its payload is broken" "$state" broken
wt_apply

# the block going away (a dotfile manager regenerated .bashrc)
cp "$WT_TMP/bashrc.orig" "$HOME/.bashrc"
wt_detect; check "a regenerated .bashrc is missing again" "$state" missing

# remove restores
wt_apply
wt_dry remove
case "$out" in *"-$BEGIN"*) ok "remove dry run shows the block going";; *) no "remove dry run shows the block going ($out)";; esac
wt_remove
cmp -s "$HOME/.bashrc" "$WT_TMP/bashrc.orig" && ok "remove restores .bashrc exactly" || no "remove restores .bashrc exactly"
[ -e "$WT_INT_DIR" ] && no "remove deletes the payload" || ok "remove deletes the payload"

echo "-- login shells that skip .bashrc --"
printf 'export PATH="$HOME/bin:$PATH"\n' > "$HOME/.bash_profile"
cp "$HOME/.bash_profile" "$WT_TMP/profile.orig"
wt_apply
[ "$(grep -cxF "$BEGIN" "$HOME/.bash_profile")" = 1 ] && ok ".bash_profile gains the block" || no ".bash_profile gains the block"
wt_detect; check "both files carry it: current" "$state" current
wt_remove
cmp -s "$HOME/.bash_profile" "$WT_TMP/profile.orig" && ok "remove restores .bash_profile exactly" || no "remove restores .bash_profile exactly"
wt_apply
cp "$WT_TMP/profile.orig" "$HOME/.bash_profile"
wt_detect; check "block in .bashrc only, profile needs it: outdated" "$state" outdated
printf '[ -f ~/.bashrc ] && . ~/.bashrc\n' > "$HOME/.bash_profile"
wt_detect; check "a profile that sources .bashrc needs nothing" "$state" current
wt_remove

if [ "$real_tmux" = 1 ]; then
  echo "-- verify (private tmux server) --"
  rm -f "$HOME/.bash_profile"
  wt_apply
  v="$(WT_INT_SRC="$WT_INT_DIR" WT_INT_DIR="$WT_INT_DIR" sh "$WT_INTDIR/verify.sh" 2>&1)"; check "verify passes on an applied machine" "$?" 0
  wt_remove
  v="$(sh "$WT_INTDIR/verify.sh" 2>&1)"; [ $? != 0 ] && ok "verify fails once removed" || no "verify fails once removed"
else
  echo "note: tmux not found — skipping verify"
fi
wt_done
