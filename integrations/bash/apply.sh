# Adds the marked block to ~/.bashrc, and to the login-shell file when login shells
# skip ~/.bashrc. TTG_INT_DRYRUN=1 prints a unified diff and changes nothing.
set -eu
BEGIN='# >>> tmuxtogo stoplights >>>'
END='# <<< tmuxtogo stoplights <<<'
BLOCK="$TTG_INT_SRC/block.txt"
dry="${TTG_INT_DRYRUN:-0}"
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT

profile_target() {
  for f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
    if [ -f "$f" ]; then
      if grep -q '\.bashrc' "$f"; then return 0; fi
      printf '%s' "$f"; return 0
    fi
  done
  if [ "$(uname -s 2>/dev/null)" = Darwin ]; then printf '%s' "$HOME/.bash_profile"; fi
}

[ -f "$BLOCK" ] || { echo "payload block.txt is missing from $TTG_INT_SRC" >&2; exit 1; }
if [ "$dry" != 1 ]; then
  [ -f "$TTG_INT_SRC/hooks.sh" ] || { echo "payload hooks.sh is missing from $TTG_INT_SRC" >&2; exit 1; }
fi

# new content of $1 -> $tmp
render() {
  if [ -f "$1" ] && grep -qxF -- "$BEGIN" "$1"; then
    awk -v B="$BEGIN" -v E="$END" -v blk="$(cat "$BLOCK")" '
      $0==B { print blk; skip=1; next }
      skip { if ($0==E) skip=0; next }
      { print }' "$1" > "$tmp"
  else
    { if [ -f "$1" ]; then
        cat "$1"
        if [ -s "$1" ] && [ "$(tail -c 1 "$1" | wc -l)" = 0 ]; then echo; fi
        [ -s "$1" ] && echo
      fi
      cat "$BLOCK"; } > "$tmp"
  fi
}

# a half block cannot be replaced safely: refuse rather than guess
for f in "$HOME/.bashrc" "$(profile_target)"; do
  [ -n "$f" ] && [ -f "$f" ] || continue
  b="$(grep -cxF -- "$BEGIN" "$f" || true)"; e="$(grep -cxF -- "$END" "$f" || true)"
  if [ "$b" != "$e" ] || [ "$b" -gt 1 ]; then
    echo "$f has $b start and $e end marker lines for the tmuxtogo block; fix or delete them and apply again" >&2
    exit 1
  fi
done

changed=0
for f in "$HOME/.bashrc" "$(profile_target)"; do
  [ -n "$f" ] || continue
  render "$f"
  if [ -f "$f" ] && cmp -s "$f" "$tmp"; then continue; fi
  changed=1
  if [ "$dry" = 1 ]; then
    if [ -f "$f" ]; then diff -u -L "$f" -L "$f (after)" "$f" "$tmp" || true
    else diff -u -L /dev/null -L "$f (new)" /dev/null "$tmp" || true; fi
  else
    if [ -f "$f" ]; then mkdir -p "$TTG_INT_BACKUP"; cp -p "$f" "$TTG_INT_BACKUP/$(basename "$f")"; fi
    cat "$tmp" > "$f"   # through the path, so a symlinked dotfile keeps pointing where it did
    echo "updated $f"
  fi
done
[ "$changed" = 1 ] || echo "no changes"
