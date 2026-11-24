target="$HOME/.webtmux-example"
if [ "${WT_INT_DRYRUN:-0}" = 1 ]; then
  [ -f "$target" ] && diff -u -L "$target" -L /dev/null "$target" /dev/null
  exit 0
fi
rm -f "$target"
