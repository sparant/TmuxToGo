# Takes our hook groups (those mentioning @ttg_working) out of ~/.claude/settings.json,
# dropping an event's array and the "hooks" key when they end up empty. Everything
# else stays. TTG_INT_DRYRUN=1 prints a unified diff and changes nothing.
set -eu
f="$HOME/.claude/settings.json"
dry="${TTG_INT_DRYRUN:-0}"
[ -s "$f" ] || { echo "no changes"; exit 0; }
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
jq -e 'type == "object" and ((.hooks // {}) | type == "object")' "$f" >/dev/null 2>&1 \
  || { echo "$f is not a JSON object with an object \"hooks\"; not touching it" >&2; exit 1; }
jq '
  def isours: ((.hooks // []) | map(.command // "") | any(contains("@ttg_working")));
  if has("hooks") then
    .hooks |= (with_entries(.value |= map(select(isours | not))) | with_entries(select(.value | length > 0)))
    | if (.hooks | length) == 0 then del(.hooks) else . end
  else . end
' "$f" > "$tmp"
if jq -e --slurpfile a "$f" --slurpfile b "$tmp" -n '$a[0] == $b[0]' >/dev/null 2>&1; then echo "no changes"; exit 0; fi
if [ "$dry" = 1 ]; then diff -u -L "$f" -L "$f (after)" "$f" "$tmp" || true; exit 0; fi
mkdir -p "$TTG_INT_BACKUP"; cp -p "$f" "$TTG_INT_BACKUP/settings.json"
if [ -L "$f" ]; then cat "$tmp" > "$f"   # a symlinked settings file keeps pointing where it did
else cp -p "$f" "$f.tmuxtogo-new" 2>/dev/null || :; cat "$tmp" > "$f.tmuxtogo-new" && mv "$f.tmuxtogo-new" "$f"; fi   # keeps the file's mode
echo "updated $f"
