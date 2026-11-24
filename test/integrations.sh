#!/usr/bin/env bash
# Runs every integrations/*/test.sh. Each one makes its own throwaway HOME (see
# integrations/testlib.sh), so nothing here touches the real one; this driver makes
# sure of it by handing them a scratch HOME too. A contributed integration is
# tested by CI simply by having a test.sh. Exit 0 only if all pass.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT

failed=0; ran=0
for dir in "$ROOT"/integrations/*/; do
  id="$(basename "$dir")"
  [ -f "$dir/manifest" ] || continue
  if [ ! -f "$dir/test.sh" ]; then
    echo "integrations/$id has no test.sh (every integration needs one)"; failed=$((failed + 1)); continue
  fi
  ran=$((ran + 1))
  if ! HOME="$scratch" bash "$dir/test.sh"; then failed=$((failed + 1)); echo "FAILED: integrations/$id"; fi
done
[ "$ran" -gt 0 ] || { echo "no integrations found under $ROOT/integrations"; exit 1; }
echo
echo "integrations: $ran run, $failed failed"
[ "$failed" = 0 ]
