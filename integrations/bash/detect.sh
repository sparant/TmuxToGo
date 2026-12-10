# Read-only. Prints the state, then detail lines.
BEGIN='# >>> tmuxtogo stoplights >>>'
END='# <<< tmuxtogo stoplights <<<'
rc="$HOME/.bashrc"

installed="$(cat "$TTG_INT_DIR/VERSION" 2>/dev/null)"

# The login-shell file that would skip ~/.bashrc, if any (empty when none).
profile_target() {
  for f in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
    if [ -f "$f" ]; then
      if grep -q '\.bashrc' "$f"; then return 0; fi
      printf '%s' "$f"; return 0
    fi
  done
  if [ "$(uname -s 2>/dev/null)" = Darwin ]; then printf '%s' "$HOME/.bash_profile"; fi
}
prof="$(profile_target)"

count() { if [ -f "$2" ]; then grep -cxF -- "$1" "$2" || true; else echo 0; fi; }
body() { awk -v B="$BEGIN" -v E="$END" '$0==B{p=1} p{print} $0==E{p=0}' "$1"; }

answer() { echo "$1"; [ -n "$installed" ] && echo "installed: $installed"; shift; for l in "$@"; do echo "$l"; done; exit 0; }

# Marker sanity first: a half block cannot be updated safely.
for f in "$rc" "$prof"; do
  [ -n "$f" ] && [ -f "$f" ] || continue
  b="$(count "$BEGIN" "$f")"; e="$(count "$END" "$f")"
  if [ "$b" != "$e" ] || [ "$b" -gt 1 ]; then
    answer broken "$f has $b start and $e end marker lines for the tmuxtogo block"
  fi
done

has_rc=0; [ "$(count "$BEGIN" "$rc")" = 1 ] && has_rc=1
has_prof=1; [ -n "$prof" ] && [ "$(count "$BEGIN" "$prof")" = 0 ] && has_prof=0

loaded() {
  # TTG_STOPLIGHT_SUPPRESS=1 in the caller's environment would hide the hooks from this test
  env -u TTG_STOPLIGHT_SUPPRESS TMUX=/tmp/tmuxtogo-detect,0,0 TMUX_PANE=%0 bash -ic 'declare -F ttg_stoplight_status >/dev/null && echo TTG_LOADED' </dev/null 2>/dev/null | grep -q TTG_LOADED
}

if [ "$has_rc" = 0 ] && { [ -z "$prof" ] || [ "$has_prof" = 0 ]; }; then
  if loaded; then answer current "loaded by your own setup, not by the tmuxtogo block"; fi
  if [ -n "$installed" ]; then answer missing "payload $installed is on this machine; the block is gone from ~/.bashrc"; fi
  answer missing
fi

# modified: any block that is not byte-for-byte the one we write
for f in "$rc" "$prof"; do
  [ -n "$f" ] && [ -f "$f" ] && [ "$(count "$BEGIN" "$f")" = 1 ] || continue
  if [ "$(body "$f")" != "$(cat "$TTG_INT_SRC/block.txt")" ]; then
    answer modified "the tmuxtogo block in $f was edited"
  fi
done

[ -f "$TTG_INT_DIR/hooks.sh" ] || answer broken "the block is in place but $TTG_INT_DIR/hooks.sh is missing"

cmp="$(awk -v a="${installed:-0}" -v b="$TTG_INT_VERSION" 'BEGIN{n=split(a,x,".");m=split(b,y,".");k=n>m?n:m;for(i=1;i<=k;i++){u=x[i]+0;v=y[i]+0;if(u<v){print -1;exit}if(u>v){print 1;exit}}print 0}')"
[ "$cmp" = 1 ] && answer newer "version $installed is on this machine; this launcher carries $TTG_INT_VERSION"
[ "$cmp" = -1 ] && answer outdated "version $installed; this launcher carries $TTG_INT_VERSION"

if [ "$has_rc" = 0 ] || [ "$has_prof" = 0 ]; then
  answer outdated "the block is missing from $([ "$has_rc" = 0 ] && echo "$rc" || echo "$prof")"
fi
loaded || answer broken "an interactive bash does not load the hooks (does ~/.bashrc return early?)"
answer current
