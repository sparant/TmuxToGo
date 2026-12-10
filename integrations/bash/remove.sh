# Takes the marked block (and the blank line apply put before it) out of every
# bash startup file. TTG_INT_DRYRUN=1 prints a unified diff and changes nothing.
set -eu
BEGIN='# >>> tmuxtogo stoplights >>>'
END='# <<< tmuxtogo stoplights <<<'
dry="${TTG_INT_DRYRUN:-0}"
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
changed=0
for f in "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
  [ -f "$f" ] && grep -qxF -- "$BEGIN" "$f" || continue
  awk -v B="$BEGIN" -v E="$END" '
    $0==B { skip=1; hold=0; next }
    skip { if ($0==E) skip=0; next }
    { if (hold) { print ""; hold=0 }
      if ($0=="") { hold=1; next }
      print }
    END { if (hold) print "" }' "$f" > "$tmp"
  changed=1
  if [ "$dry" = 1 ]; then
    diff -u -L "$f" -L "$f (after)" "$f" "$tmp" || true
  else
    mkdir -p "$TTG_INT_BACKUP"; cp -p "$f" "$TTG_INT_BACKUP/$(basename "$f")"
    if [ -s "$tmp" ]; then cat "$tmp" > "$f"; else rm -f "$f"; fi
    echo "updated $f"
  fi
done
[ "$changed" = 1 ] || echo "no changes"
