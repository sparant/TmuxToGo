#!/usr/bin/env bash
# Rebuild resources/vendor/ from the pinned versions in scripts/vendor-libs.manifest.
#
# The built files are committed: the Go binary embeds bindata/static with go:embed,
# so an ordinary build never needs npm. Run this only to change a version, then
# `make sync-assets` and commit resources/ and bindata/ together.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
# shellcheck source=vendor-libs.manifest
. "$here/vendor-libs.manifest"
out="$repo/resources/vendor"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

cd "$work"
npm init -y >/dev/null
# --ignore-scripts: nothing from the registry runs on this machine.
npm install --ignore-scripts --no-audit --no-fund --save-exact \
  "lit@$LIT" "lit-html@$LIT_HTML" "lit-element@$LIT_ELEMENT" "@lit/reactive-element@$LIT_REACTIVE_ELEMENT" "@xterm/xterm@$XTERM" "@xterm/addon-fit@$XTERM_ADDON_FIT" \
  "@xterm/addon-webgl@$XTERM_ADDON_WEBGL" "@xterm/addon-unicode11@$XTERM_ADDON_UNICODE11" \
  "esbuild@$ESBUILD" "tailwindcss@$TAILWIND" >/dev/null

# One entry per importmap specifier. The xterm packages are UMD, so each entry
# re-exports the names the interface imports.
cat > lit.js <<'JS'
export * from 'lit';
JS
cat > lit-decorators.js <<'JS'
export * from 'lit/decorators.js';
JS
cat > xterm.js <<'JS'
import * as m from '@xterm/xterm';
export const Terminal = m.Terminal ?? m.default.Terminal;
JS
cat > addon-fit.js <<'JS'
import * as m from '@xterm/addon-fit';
export const FitAddon = m.FitAddon ?? m.default.FitAddon;
JS
cat > addon-webgl.js <<'JS'
import * as m from '@xterm/addon-webgl';
export const WebglAddon = m.WebglAddon ?? m.default.WebglAddon;
JS
cat > addon-unicode11.js <<'JS'
import * as m from '@xterm/addon-unicode11';
export const Unicode11Addon = m.Unicode11Addon ?? m.default.Unicode11Addon;
JS

# lit and lit/decorators.js are built in one run with splitting, so lit's
# internals live in one shared chunk and the two never hold separate copies.
./node_modules/.bin/esbuild lit.js lit-decorators.js xterm.js addon-fit.js addon-webgl.js addon-unicode11.js \
  --bundle --splitting --format=esm --minify --target=es2022 --legal-comments=none \
  --chunk-names=lit-shared-[hash] --outdir=built --log-level=warning

# Tailwind: built from the interface's own sources, with the same defaults the
# in-browser compiler used (preflight included, no config). scripts/tailwind-safelist.txt
# names the classes that are assembled at run time and so cannot be found by scanning.
printf '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n' > tailwind-in.css
cat > tailwind.config.js <<JS
const fs = require('fs');
module.exports = {
  content: ['$repo/resources/index.html', '$repo/resources/js/**/*.js'],
  safelist: fs.readFileSync('$here/tailwind-safelist.txt', 'utf8').split(/\s+/).filter((l) => l && !l.startsWith('#')),
};
JS
./node_modules/.bin/tailwindcss -c tailwind.config.js -i tailwind-in.css -o built/tailwind.css --minify 2>&1 | command grep -v "^$\|Browserslist\|caniuse\|update-db" || true

mkdir -p "$out"
find "$out" -maxdepth 1 -type f ! -name .gitkeep -delete
cp built/*.js built/tailwind.css "$out/"
cp node_modules/@xterm/xterm/css/xterm.css "$out/xterm.css"
mkdir -p "$out/licenses"
for p in tailwindcss lit lit-html lit-element @lit/reactive-element @xterm/xterm @xterm/addon-fit @xterm/addon-webgl @xterm/addon-unicode11; do
  f=$(ls node_modules/$p/LICENSE* 2>/dev/null | head -1 || true)
  [ -n "$f" ] || { echo "no LICENSE for $p" >&2; exit 1; }
  cp "$f" "$out/licenses/$(echo "$p" | tr '/@' '--' | sed 's/^-*//').LICENSE"
done

{
  echo "# Built by scripts/vendor-libs.sh from scripts/vendor-libs.manifest. Do not edit."
  cat "$here/vendor-libs.manifest" | command grep -v '^#'
  for p in lit-html lit-element @lit/reactive-element; do
    echo "# resolved: $p $(node -p "require('./node_modules/$p/package.json').version")"
  done
  echo "# sha256:"
  (cd "$out" && sha256sum *.js xterm.css tailwind.css licenses/*)
} > "$out/VERSIONS"
echo "wrote $out"
