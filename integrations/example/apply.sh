# Install, update and re-apply are the same script. With TTG_INT_DRYRUN=1 print a
# unified diff and change nothing.
target="$HOME/.tmuxtogo-example"
if [ "${TTG_INT_DRYRUN:-0}" = 1 ]; then
  if [ -f "$target" ]; then diff -u -L "$target" -L "$target (after)" "$target" "$TTG_INT_SRC/greeting"
  else diff -u -L /dev/null -L "$target (new)" /dev/null "$TTG_INT_SRC/greeting"; fi
  exit 0
fi
if [ -f "$target" ]; then mkdir -p "$TTG_INT_BACKUP" && cp -p "$target" "$TTG_INT_BACKUP/tmuxtogo-example"; fi
cp "$TTG_INT_SRC/greeting" "$target"
