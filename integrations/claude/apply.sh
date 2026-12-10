# Merges files/hooks.json into ~/.claude/settings.json with jq: our groups (those
# mentioning @ttg_working) are replaced in place, everything else is kept as it was,
# key order included. An unparsable file is left alone (exit 1).
# TTG_INT_DRYRUN=1 prints a unified diff and changes nothing.
set -eu
f="$HOME/.claude/settings.json"
dry="${TTG_INT_DRYRUN:-0}"
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
[ -f "$TTG_INT_SRC/hooks.json" ] || { echo "payload hooks.json is missing from $TTG_INT_SRC" >&2; exit 1; }
command -v jq >/dev/null 2>&1 || { echo "jq is not installed" >&2; exit 1; }

if [ -s "$f" ]; then
  jq -e 'type == "object" and ((.hooks // {}) | type == "object")' "$f" >/dev/null 2>&1 \
    || { echo "$f is not a JSON object with an object \"hooks\"; not touching it" >&2; exit 1; }
  src="$f"
else
  echo '{}' > "$tmp.empty"; src="$tmp.empty"
fi

jq --slurpfile new "$TTG_INT_SRC/hooks.json" '
  def isours: ((.hooks // []) | map(.command // "") | any(contains("@ttg_working")));
  def put($new): (. // []) as $a
    | ([range(0; $a|length) | select($a[.] | isours)] | first) as $i
    | if $i == null then $a + $new
      else [ range(0; $a|length) as $k | $a[$k]
             | if $k == $i then $new[] elif isours then empty else . end ] end;
  reduce ($new[0] | to_entries[]) as $e (.; .hooks[$e.key] |= put($e.value))
' "$src" > "$tmp"
rm -f "$tmp.empty"

if [ -f "$f" ] && jq -e --slurpfile a "$f" --slurpfile b "$tmp" -n '$a[0] == $b[0]' >/dev/null 2>&1; then
  echo "no changes"; exit 0
fi
if [ "$dry" = 1 ]; then
  if [ -f "$f" ]; then diff -u -L "$f" -L "$f (after)" "$f" "$tmp" || true
  else diff -u -L /dev/null -L "$f (new)" /dev/null "$tmp" || true; fi
  exit 0
fi
mkdir -p "$(dirname "$f")" "$TTG_INT_BACKUP"
if [ -f "$f" ]; then cp -p "$f" "$TTG_INT_BACKUP/settings.json"; fi
if [ -L "$f" ]; then cat "$tmp" > "$f"   # a symlinked settings file keeps pointing where it did
else cp -p "$f" "$f.tmuxtogo-new" 2>/dev/null || :; cat "$tmp" > "$f.tmuxtogo-new" && mv "$f.tmuxtogo-new" "$f"; fi   # keeps the file's mode
echo "updated $f"
