# testlib.sh — helpers for integrations/<id>/test.sh. Source it; do not run it.
#
#   . "$(dirname "$0")/../testlib.sh"; ttg_init <id>
#
# It gives the test a throwaway HOME and runs the integration's scripts the way the
# Go runner does (plain `sh`, the documented TTG_INT_* environment), so a script that
# needs bash-isms fails here the way it would on a machine whose sh is dash.
#
#   ttg_stage              stage the carried payload (what detect and dry runs read)
#   ttg_detect             run detect.sh; sets $out (all output) and $state (first line)
#   ttg_apply              install the payload into TTG_INT_DIR, run apply.sh; sets $out, $rc
#   ttg_dry apply|remove   run the script with TTG_INT_DRYRUN=1; sets $out, $rc
#   ttg_remove             run remove.sh, then delete TTG_INT_DIR (as the runner does)
#   ttg_ship <version>     install the payload into TTG_INT_DIR claiming <version>
#   TTG_TEST_VERSION       the carried version (default: the manifest's)
#   TTG_TEST_PATH          the PATH the scripts see (default: the caller's)
#   ok/no/check <name> <got> <want>, ttg_done

TTG_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
pass=0; fail=0
ok() { printf '  PASS %s\n' "$1"; pass=$((pass + 1)); }
no() { printf '  FAIL %s\n' "$1"; fail=$((fail + 1)); }
check() { if [ "$2" = "$3" ]; then ok "$1"; else no "$1 (got '$2', want '$3')"; fi; }

ttg_init() {
  TTG_ID="$1"
  TTG_SH="$(command -v sh)"
  TTG_INTDIR="$TTG_ROOT/$TTG_ID"
  TTG_TMP="$(mktemp -d)"
  trap 'rm -rf "$TTG_TMP"' EXIT
  export HOME="$TTG_TMP/home"
  mkdir -p "$HOME"
  export TTG_INT_DIR="$HOME/.local/share/tmuxtogo/integrations/$TTG_ID"
  export TTG_INT_BACKUP="$HOME/.local/state/tmuxtogo/backups/$TTG_ID/test"
  TTG_VERSION="$(ttg_manifest version)"
  echo "== integrations/$TTG_ID =="
}

ttg_carried() { printf '%s' "${TTG_TEST_VERSION:-$TTG_VERSION}"; }

ttg_stage() {
  rm -rf "$TTG_TMP/stage"; mkdir -p "$TTG_TMP/stage"
  cp -R "$TTG_INTDIR/files/." "$TTG_TMP/stage/"
  printf '%s\n' "$(ttg_carried)" > "$TTG_TMP/stage/VERSION"
}

ttg_ship() {
  rm -rf "$TTG_INT_DIR"; mkdir -p "$TTG_INT_DIR"
  cp -R "$TTG_INTDIR/files/." "$TTG_INT_DIR/"
  printf '%s\n' "${1:-$(ttg_carried)}" > "$TTG_INT_DIR/VERSION"
}

# manifest value of a key ("" when empty or absent)
ttg_manifest() { sed -n "s/^$1:[[:space:]]*//p" "$TTG_INTDIR/manifest" | head -n 1; }

# ttg_run <script> <src> <dry>; detect.sh runs behind gate.sh, as in the runner.
ttg_run() {
  local text
  text="$([ "$1" = detect ] && cat "$TTG_ROOT/gate.sh"; cat "$TTG_INTDIR/$1.sh")"
  out="$(TTG_INT_SRC="$2" TTG_INT_VERSION="$(ttg_carried)" TTG_INT_DRYRUN="$3" \
    TTG_INT_REQUIRES="$(ttg_manifest requires)" TTG_INT_APPLIES="$(ttg_manifest applies)" \
    env PATH="${TTG_TEST_PATH:-$PATH}" "$TTG_SH" -c "$text" 2>&1 </dev/null)"
  rc=$?
}

ttg_detect() { ttg_stage; ttg_run detect "$TTG_TMP/stage" 0; state="$(printf '%s\n' "$out" | head -n 1)"; }
ttg_apply() { ttg_ship "$(ttg_carried)"; ttg_run apply "$TTG_INT_DIR" 0; }
ttg_dry() { ttg_stage; ttg_run "$1" "$TTG_TMP/stage" 1; }
ttg_remove() { ttg_run remove "$TTG_INT_DIR" 0; [ "$rc" = 0 ] && rm -rf "$TTG_INT_DIR"; return 0; }

ttg_done() {
  echo
  echo "integrations/$TTG_ID: $pass passed, $fail failed"
  [ "$fail" = 0 ]
}
