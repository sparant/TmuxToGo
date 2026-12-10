# Read-only. Our entries are the hook groups whose command mentions @ttg_working;
# they are compared with files/hooks.json (this launcher's copy, TTG_INT_SRC).
f="$HOME/.claude/settings.json"
installed="$(cat "$TTG_INT_DIR/VERSION" 2>/dev/null)"
answer() { echo "$1"; [ -n "$installed" ] && echo "installed: $installed"; shift; for l in "$@"; do echo "$l"; done; exit 0; }

if [ ! -s "$f" ]; then answer missing; fi
err="$(jq -e 'type == "object"' "$f" 2>&1 >/dev/null)" || answer broken "$f is not a JSON object: $(printf '%s' "$err" | head -n 1)"
jq -e '(.hooks // {}) | type == "object"' "$f" >/dev/null 2>&1 || answer broken "\"hooks\" in $f is not an object"

# one line per event: "ok" (ours present and identical), "none", or "differs"
report="$(jq -r --slurpfile new "$TTG_INT_SRC/hooks.json" '
  def isours: ((.hooks // []) | map(.command // "") | any(contains("@ttg_working")));
  . as $s | $new[0] | to_entries[] |
  .key as $ev | .value as $want |
  (($s.hooks // {})[$ev] // []) as $have |
  ($have | map(select(isours))) as $ours |
  "\($ev) " + (if ($ours|length) == 0 then "none" elif $ours == $want then "ok" else "differs" end)
' "$f")" || answer broken "could not read the hooks in $f"

total="$(printf '%s\n' "$report" | wc -l | tr -d ' ')"
nones="$(printf '%s\n' "$report" | grep -c ' none$' || true)"
oks="$(printf '%s\n' "$report" | grep -c ' ok$' || true)"
[ "$nones" = "$total" ] && answer missing
[ "$oks" = "$total" ] && answer current

detail="$(printf '%s\n' "$report" | grep -v ' ok$' | sed 's/ none$/: not set/; s/ differs$/: differs from the payload/')"
cmp="$(awk -v a="${installed:-}" -v b="$TTG_INT_VERSION" 'BEGIN{if(a==""){print "x";exit}n=split(a,x,".");m=split(b,y,".");k=n>m?n:m;for(i=1;i<=k;i++){u=x[i]+0;v=y[i]+0;if(u<v){print -1;exit}if(u>v){print 1;exit}}print 0}')"
[ "$cmp" = 1 ] && answer newer "version $installed is on this machine; this launcher carries $TTG_INT_VERSION"
[ "$cmp" = -1 ] && answer outdated "version $installed; this launcher carries $TTG_INT_VERSION" "$detail"
answer modified "$detail"
