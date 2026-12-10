# Static check: the settings file parses and every event in the payload has our
# entry identical to it, and the tools the hooks call are on the PATH.
f="$HOME/.claude/settings.json"
for t in jq tmux; do command -v $t >/dev/null 2>&1 || { echo "$t is not on the PATH, so the hooks cannot run" >&2; exit 1; }; done
[ -s "$f" ] || { echo "$f does not exist" >&2; exit 1; }
jq -e . "$f" >/dev/null 2>&1 || { echo "$f is not valid JSON" >&2; exit 1; }
bad="$(jq -r --slurpfile new "$TTG_INT_SRC/hooks.json" '
  def isours: ((.hooks // []) | map(.command // "") | any(contains("@ttg_working")));
  . as $s | $new[0] | to_entries[] | .key as $ev | .value as $want
  | select((($s.hooks // {})[$ev] // []) | map(select(isours)) != $want) | $ev' "$f")"
[ -z "$bad" ] || { echo "hooks missing or changed for: $(echo $bad)" >&2; exit 1; }
echo "ok: the settings file carries all tmuxtogo hooks"
