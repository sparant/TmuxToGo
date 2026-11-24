# testlib.sh — helpers for integrations/<id>/test.sh. Source it; do not run it.
#
#   . "$(dirname "$0")/../testlib.sh"; wt_init <id>
#
# It gives the test a throwaway HOME and runs the integration's scripts the way the
# Go runner does (plain `sh`, the documented WT_INT_* environment), so a script that
# needs bash-isms fails here the way it would on a machine whose sh is dash.
#
#   wt_stage              stage the carried payload (what detect and dry runs read)
#   wt_detect             run detect.sh; sets $out (all output) and $state (first line)
#   wt_apply              install the payload into WT_INT_DIR, run apply.sh; sets $out, $rc
#   wt_dry apply|remove   run the script with WT_INT_DRYRUN=1; sets $out, $rc
#   wt_remove             run remove.sh, then delete WT_INT_DIR (as the runner does)
#   wt_ship <version>     install the payload into WT_INT_DIR claiming <version>
#   WT_TEST_VERSION       the carried version (default: the manifest's)
#   WT_TEST_PATH          the PATH the scripts see (default: the caller's)
#   ok/no/check <name> <got> <want>, wt_done

WT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pass=0; fail=0
ok() { printf '  PASS %s\n' "$1"; pass=$((pass + 1)); }
no() { printf '  FAIL %s\n' "$1"; fail=$((fail + 1)); }
check() { if [ "$2" = "$3" ]; then ok "$1"; else no "$1 (got '$2', want '$3')"; fi; }

wt_init() {
  WT_ID="$1"
  WT_SH="$(command -v sh)"
  WT_INTDIR="$WT_ROOT/$WT_ID"
  WT_TMP="$(mktemp -d)"
  trap 'rm -rf "$WT_TMP"' EXIT
  export HOME="$WT_TMP/home"
  mkdir -p "$HOME"
  export WT_INT_DIR="$HOME/.local/share/webtmux/integrations/$WT_ID"
  export WT_INT_BACKUP="$HOME/.local/state/webtmux/backups/$WT_ID/test"
  WT_VERSION="$(wt_manifest version)"
  echo "== integrations/$WT_ID =="
}

wt_carried() { printf '%s' "${WT_TEST_VERSION:-$WT_VERSION}"; }

wt_stage() {
  rm -rf "$WT_TMP/stage"; mkdir -p "$WT_TMP/stage"
  cp -R "$WT_INTDIR/files/." "$WT_TMP/stage/"
  printf '%s\n' "$(wt_carried)" > "$WT_TMP/stage/VERSION"
}

wt_ship() {
  rm -rf "$WT_INT_DIR"; mkdir -p "$WT_INT_DIR"
  cp -R "$WT_INTDIR/files/." "$WT_INT_DIR/"
  printf '%s\n' "${1:-$(wt_carried)}" > "$WT_INT_DIR/VERSION"
}

# manifest value of a key ("" when empty or absent)
wt_manifest() { sed -n "s/^$1:[[:space:]]*//p" "$WT_INTDIR/manifest" | head -n 1; }

# wt_run <script> <src> <dry>; detect.sh runs behind gate.sh, as in the runner.
wt_run() {
  local text
  text="$([ "$1" = detect ] && cat "$WT_ROOT/gate.sh"; cat "$WT_INTDIR/$1.sh")"
  out="$(WT_INT_SRC="$2" WT_INT_VERSION="$(wt_carried)" WT_INT_DRYRUN="$3" \
    WT_INT_REQUIRES="$(wt_manifest requires)" WT_INT_APPLIES="$(wt_manifest applies)" \
    env PATH="${WT_TEST_PATH:-$PATH}" "$WT_SH" -c "$text" 2>&1 </dev/null)"
  rc=$?
}

wt_detect() { wt_stage; wt_run detect "$WT_TMP/stage" 0; state="$(printf '%s\n' "$out" | head -n 1)"; }
wt_apply() { wt_ship "$(wt_carried)"; wt_run apply "$WT_INT_DIR" 0; }
wt_dry() { wt_stage; wt_run "$1" "$WT_TMP/stage" 1; }
wt_remove() { wt_run remove "$WT_INT_DIR" 0; [ "$rc" = 0 ] && rm -rf "$WT_INT_DIR"; return 0; }

wt_done() {
  echo
  echo "integrations/$WT_ID: $pass passed, $fail failed"
  [ "$fail" = 0 ]
}
