# Install, update and re-apply are the same script. With WT_INT_DRYRUN=1 print a
# unified diff and change nothing.
target="$HOME/.webtmux-example"
if [ "${WT_INT_DRYRUN:-0}" = 1 ]; then
  if [ -f "$target" ]; then diff -u -L "$target" -L "$target (after)" "$target" "$WT_INT_SRC/greeting"
  else diff -u -L /dev/null -L "$target (new)" /dev/null "$WT_INT_SRC/greeting"; fi
  exit 0
fi
if [ -f "$target" ]; then mkdir -p "$WT_INT_BACKUP" && cp -p "$target" "$WT_INT_BACKUP/webtmux-example"; fi
cp "$WT_INT_SRC/greeting" "$target"
