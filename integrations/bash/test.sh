#!/usr/bin/env bash
# The bash integration, against a throwaway HOME. `current` needs a real bash -i,
# `verify` needs tmux (skipped without it).
. "$(dirname "$0")/../testlib.sh"; ttg_init bash
BEGIN='# >>> tmuxtogo stoplights >>>'
real_tmux=0; command -v tmux >/dev/null 2>&1 && real_tmux=1
if [ "$real_tmux" = 0 ]; then   # the manifest requires tmux: a stub satisfies it
  mkdir -p "$TTG_TMP/stub"; printf '#!/bin/sh\nexit 0\n' > "$TTG_TMP/stub/tmux"; chmod +x "$TTG_TMP/stub/tmux"
  export PATH="$TTG_TMP/stub:$PATH"
fi

printf 'export FOO=1\nalias ll="ls -l"\n' > "$HOME/.bashrc"
cp "$HOME/.bashrc" "$TTG_TMP/bashrc.orig"

ttg_detect; check "fresh machine is missing" "$state" missing
ttg_dry apply
case "$out" in *"+$BEGIN"*) ok "dry run shows the block as a diff";; *) no "dry run shows the block ($out)";; esac
cmp -s "$HOME/.bashrc" "$TTG_TMP/bashrc.orig" && ok "dry run changed nothing" || no "dry run changed nothing"

ttg_apply; check "apply exits 0" "$rc" 0
[ "$(grep -cxF "$BEGIN" "$HOME/.bashrc")" = 1 ] && ok "one block in .bashrc" || no "one block in .bashrc"
[ -f "$TTG_INT_BACKUP/.bashrc" ] && ok "the user's file was backed up first" || no "the user's file was backed up first"
ttg_detect; check "after apply is current" "$state" current

cp "$HOME/.bashrc" "$TTG_TMP/after-one"
ttg_apply; check "apply twice exits 0" "$rc" 0
cmp -s "$HOME/.bashrc" "$TTG_TMP/after-one" && ok "apply twice leaves the file as it was" || no "apply twice leaves the file as it was"
case "$out" in *"no changes"*) ok "second apply says no changes";; *) no "second apply says no changes ($out)";; esac

# user edit inside the block
sed 's/^\[ -n "\$BASH_VERSION" \]/# edited by hand: [ -n "$BASH_VERSION" ]/' "$HOME/.bashrc" > "$TTG_TMP/edited" 2>/dev/null
cp "$HOME/.bashrc" "$TTG_TMP/good"
cmp -s "$TTG_TMP/edited" "$TTG_TMP/good" && no "(the test's own edit changed nothing)"
cp "$TTG_TMP/edited" "$HOME/.bashrc"
ttg_detect; check "a user edit inside the block is modified" "$state" modified
cp "$TTG_TMP/good" "$HOME/.bashrc"

# half a block
grep -vxF '# <<< tmuxtogo stoplights <<<' "$TTG_TMP/good" > "$HOME/.bashrc"
ttg_detect; check "a half block is broken" "$state" broken
cp "$HOME/.bashrc" "$TTG_TMP/half"
ttg_apply; [ "$rc" != 0 ] && ok "apply refuses a half block" || no "apply refuses a half block"
cmp -s "$HOME/.bashrc" "$TTG_TMP/half" && ok "and leaves the file untouched" || no "and leaves the file untouched"
cp "$TTG_TMP/good" "$HOME/.bashrc"

# payload versions
TTG_TEST_VERSION=$((TTG_VERSION + 1)) ttg_detect; check "an older payload is outdated" "$state" outdated
TTG_TEST_VERSION=$((TTG_VERSION - 1)) ttg_detect; check "a newer payload on the machine is newer" "$state" newer
rm -f "$TTG_INT_DIR/hooks.sh"
ttg_detect; check "a block without its payload is broken" "$state" broken
ttg_apply

# the block going away (a dotfile manager regenerated .bashrc)
cp "$TTG_TMP/bashrc.orig" "$HOME/.bashrc"
ttg_detect; check "a regenerated .bashrc is missing again" "$state" missing

# remove restores
ttg_apply
ttg_dry remove
case "$out" in *"-$BEGIN"*) ok "remove dry run shows the block going";; *) no "remove dry run shows the block going ($out)";; esac
ttg_remove
cmp -s "$HOME/.bashrc" "$TTG_TMP/bashrc.orig" && ok "remove restores .bashrc exactly" || no "remove restores .bashrc exactly"
[ -e "$TTG_INT_DIR" ] && no "remove deletes the payload" || ok "remove deletes the payload"

echo "-- login shells that skip .bashrc --"
printf 'export PATH="$HOME/bin:$PATH"\n' > "$HOME/.bash_profile"
cp "$HOME/.bash_profile" "$TTG_TMP/profile.orig"
ttg_apply
[ "$(grep -cxF "$BEGIN" "$HOME/.bash_profile")" = 1 ] && ok ".bash_profile gains the block" || no ".bash_profile gains the block"
ttg_detect; check "both files carry it: current" "$state" current
ttg_remove
cmp -s "$HOME/.bash_profile" "$TTG_TMP/profile.orig" && ok "remove restores .bash_profile exactly" || no "remove restores .bash_profile exactly"
ttg_apply
cp "$TTG_TMP/profile.orig" "$HOME/.bash_profile"
ttg_detect; check "block in .bashrc only, profile needs it: outdated" "$state" outdated
printf '[ -f ~/.bashrc ] && . ~/.bashrc\n' > "$HOME/.bash_profile"
ttg_detect; check "a profile that sources .bashrc needs nothing" "$state" current
ttg_remove

if [ "$real_tmux" = 1 ]; then
  echo "-- verify (private tmux server) --"
  rm -f "$HOME/.bash_profile"
  ttg_apply
  v="$(TTG_INT_SRC="$TTG_INT_DIR" TTG_INT_DIR="$TTG_INT_DIR" sh "$TTG_INTDIR/verify.sh" 2>&1)"; check "verify passes on an applied machine" "$?" 0
  ttg_remove
  v="$(sh "$TTG_INTDIR/verify.sh" 2>&1)"; [ $? != 0 ] && ok "verify fails once removed" || no "verify fails once removed"
else
  echo "note: tmux not found — skipping verify"
fi
ttg_done
