# Read-only. WT_INT_SRC holds the payload this launcher carries; WT_INT_DIR is
# where an applied copy lives (its VERSION file says which).
target="$HOME/.webtmux-example"
installed="$(cat "$WT_INT_DIR/VERSION" 2>/dev/null)"

report() { echo "$1"; [ -n "$installed" ] && echo "installed: $installed"; shift; for l in "$@"; do echo "$l"; done; }

if [ ! -f "$target" ]; then report missing; exit 0; fi
if ! cmp -s "$target" "$WT_INT_SRC/greeting"; then
  if [ -n "$installed" ] && [ "$installed" != "$WT_INT_VERSION" ]; then
    # numeric compare of dotted versions: -1 older, 0 same, 1 newer
    c="$(awk -v a="$installed" -v b="$WT_INT_VERSION" 'BEGIN{n=split(a,x,".");m=split(b,y,".");k=n>m?n:m;for(i=1;i<=k;i++){u=x[i]+0;v=y[i]+0;if(u<v){print -1;exit}if(u>v){print 1;exit}}print 0}')"
    if [ "$c" = 1 ]; then report newer "this machine has version $installed, newer than $WT_INT_VERSION"; exit 0; fi
    report outdated "version $installed, this launcher carries $WT_INT_VERSION"; exit 0
  fi
  report modified "$target differs from the payload"; exit 0
fi
report current
