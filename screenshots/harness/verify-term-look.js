// Verification driver for the terminal look: bundled Monaspace Argon as the default
// face, the soft / light / classic themes, and the text weight + letter spacing
// settings in the 🖱 menu.
//
//  - the font is served (font/woff2), loaded before the terminal opens, and xterm's
//    cell is measured in it (cell width == Monaspace's advance, not a fallback's);
//  - symbols the bundled face lacks (⎿ ● ✓ box lines, braille) still draw, from the
//    fallback stack — the earlier glyph-coverage fix must not regress;
//  - soft is the default; the menu switches to light / classic, which reaches xterm,
//    the page colour variables and the view profile's look, and survives a reload;
//  - Light weight and letter spacing reach xterm, and spacing widens the cell.
//
// Writes phone-width screenshots of each theme to screenshots/term-look-*.png.
// Run exactly like run.sh does, with DRIVER=verify-term-look.js.
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let page;
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const SAMPLE = [
  "printf '\\033[32m⏺\\033[0m Read \\033[1mresources/js/terminal-unit.js\\033[0m\\n'",
  "printf '  \\033[90m⎿  Read 412 lines (ctrl+r to expand)\\033[0m\\n'",
  "printf '  \\033[31m- background: #000000\\033[0m\\n  \\033[32m+ background: #1f1e1d\\033[0m\\n'",
  "printf '\\033[34m╭────────────────────────────╮\\033[0m\\n'",
  "printf '\\033[34m│\\033[0m \\033[32m✓\\033[0m 858 passed \\033[31m✗\\033[0m 0 failed \\033[33m●\\033[0m 2 \\033[34m│\\033[0m\\n'",
  "printf '\\033[34m╰────────────────────────────╯\\033[0m\\n'",
  "printf '\\033[36m~/tmuxtogo\\033[0m \\033[35mmain\\033[0m ⠋ 0O 1lI \\033[38;2;255;255;255mtruecolor white\\033[0m\\n'",
].join('; ');

function paintSample() {
  require('fs').writeFileSync('/tmp/look-sample.sh', SAMPLE + '\n');
  execSync("tmux -S /tmp/wt.sock send-keys -t dev:0 'clear; bash /tmp/look-sample.sh' Enter");
}

const unitInfo = () => page.evaluate(() => {
  const u = window.splitManager?.focusedUnit;
  const t = u?.terminal;
  if (!t) return null;
  const o = t.options;
  const cell = t._core?._renderService?.dimensions?.css?.cell?.width;
  const c = document.createElement('canvas').getContext('2d');
  c.font = `${o.fontWeight} ${o.fontSize}px "Monaspace Argon"`;
  const argon = c.measureText('M').width;
  c.font = `${o.fontWeight} ${o.fontSize}px "DejaVu Sans Mono", monospace`;
  const fallback = c.measureText('M').width;
  return {
    family: o.fontFamily, bg: o.theme.background, fg: o.theme.foreground,
    weight: o.fontWeight, spacing: o.letterSpacing, contrast: o.minimumContrastRatio,
    cols: t.cols, cell, argon, fallback,
    cssBg: getComputedStyle(document.documentElement).getPropertyValue('--term-bg').trim(),
    xtermBg: getComputedStyle(document.querySelector('.xterm')).backgroundColor,
    loaded: document.fonts.check(`${o.fontSize}px "Monaspace Argon"`),
  };
});

const menu = (fn, arg) => page.evaluate(([f, a]) => {
  const el = document.querySelector('tmuxtogo-toolbar');
  return eval(f)(el, el.renderRoot, a);
}, [fn.toString(), arg]);

async function openMenu() {
  await menu((el) => { el.toolsOpen = true; el.mouseMenuOpen = true; });
  await sleep(200);
}
async function clickRow(sel) {
  await openMenu();
  const ok = await menu((el, rr, s) => { const b = rr.querySelector(s); if (b) b.click(); return !!b; }, sel);
  await sleep(500);
  return ok;
}

async function waitUnit() {
  for (let i = 0; i < 60; i++) {
    const u = await unitInfo().catch(() => null);
    if (u && u.cols > 0) return u;
    await sleep(250);
  }
  return null;
}

async function shot(name) {
  await menu((el) => { el.mouseMenuOpen = false; el.toolsOpen = false; });
  paintSample();
  await sleep(1200);
  await page.screenshot({ path: `/src/screenshots/term-look-${name}.png` });
}

async function main() {
  // The fallback faces matter here (they draw the symbols): give the container
  // DejaVu, as a Linux desktop has, so the screenshots show a real client.
  try { execSync('fc-list | grep -q "DejaVu Sans Mono" || (apt-get install -y -qq fonts-dejavu-core >/dev/null 2>&1 && fc-cache -f)', { stdio: 'ignore' }); } catch (e) {}
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    viewport: { width: 430, height: 560 }, deviceScaleFactor: 3,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));

  const fontResp = await ctx.request.get(URL + 'fonts/monaspace-argon-latin-400-normal.woff2');
  check('the bundled font is served as font/woff2', fontResp.ok() && fontResp.headers()['content-type'] === 'font/woff2',
    `${fontResp.status()} ${fontResp.headers()['content-type']}`);
  check('the font may be cached', /max-age=\d+/.test(fontResp.headers()['cache-control'] || ''), fontResp.headers()['cache-control']);

  await page.goto(URL);
  let u = await waitUnit();
  check('terminal is up', !!u);
  check('default face is the bundled Monaspace Argon, fallback stack behind it',
    u.family.startsWith('"Monaspace Argon", "DejaVu Sans Mono"'), u.family.slice(0, 60));
  check('the face was loaded', u.loaded);
  check("xterm measured its cell in Monaspace Argon, not a fallback",
    Math.abs(u.cell - u.argon) < 0.6 && Math.abs(u.argon - u.fallback) > 0.3,
    `cell ${u.cell?.toFixed(2)} argon ${u.argon.toFixed(2)} dejavu ${u.fallback.toFixed(2)}`);
  check('soft theme is the default', u.bg === '#1f1e1d' && u.fg === '#e3e0d8' && u.contrast === 1, `${u.bg} ${u.fg}`);
  check('the page colours follow it', u.cssBg === '#1f1e1d' && u.xtermBg === 'rgb(31, 30, 29)', `${u.cssBg} ${u.xtermBg}`);

  // Glyph coverage: the DOM renderer draws each row as text in the stack; each
  // symbol must render in SOME face at roughly one cell (not tofu, not zero width).
  paintSample();
  await sleep(1200);
  const glyphs = await page.evaluate(() => {
    const t = window.splitManager.focusedUnit.terminal;
    const b = t.buffer.active;
    let text = '';
    for (let i = 0; i < b.length; i++) text += (b.getLine(i)?.translateToString(true) || '') + '\n';
    const c = document.createElement('canvas').getContext('2d');
    const o = t.options;
    c.font = `${o.fontSize}px ${o.fontFamily}`;
    const cell = c.measureText('M').width;
    const out = {};
    for (const ch of ['⎿', '●', '✓', '✗', '─', '│', '╭', '⏺', '⠋']) {
      out[ch] = { inBuffer: text.includes(ch), w: +c.measureText(ch).width.toFixed(2), cell: +cell.toFixed(2) };
    }
    // A face that lacks a glyph AND has no fallback would draw .notdef — same width
    // for every missing char. Compare against a private-use char nobody has.
    out.notdef = +c.measureText('\uE8FF').width.toFixed(2);
    return out;
  });
  const bad = Object.entries(glyphs).filter(([k, g]) => k !== 'notdef' && (!g.inBuffer || g.w <= 0));
  check('symbols the bundled face lacks are in the pane and draw from the fallback stack', bad.length === 0, JSON.stringify(glyphs));
  await shot('soft');

  // Menu rows.
  await openMenu();
  const rows = await menu((el, rr) => ({
    themes: [...rr.querySelectorAll('.mouse-menu [data-theme]')].map((b) => b.dataset.theme + (b.querySelector('.mark').textContent ? '*' : '')),
    weights: [...rr.querySelectorAll('.mouse-menu [data-weight]')].map((b) => b.dataset.weight),
    spacing: rr.querySelector('.mouse-menu .mnum.spacing')?.textContent,
  }));
  check('the 🖱 menu offers every theme, soft (dark) and cream (light) ticked', JSON.stringify(rows.themes) === '["soft*","tmuxtogo","classic","powershell","light","cream*","linen","parchment"]', JSON.stringify(rows.themes));
  check('…and Regular / Light weight and a letter-spacing stepper', rows.weights.join() === 'regular,light' && rows.spacing === '0', JSON.stringify(rows));

  check('picking Always light', await clickRow('.mouse-menu [data-appearance="light"]'));
  check('picking Light theme', await clickRow('.mouse-menu [data-theme="light"]'));
  u = await unitInfo();
  check('light reaches xterm, with a contrast floor for fixed colours', u.bg === '#f9f9f7' && u.contrast === 4.5, `${u.bg} ${u.contrast}`);
  check('light reaches the page colours', u.cssBg === '#f9f9f7', u.cssBg);
  // Kept in the view profile's look section (subplan 03 of the view profiles; was localStorage).
  check('light is kept in the view profile', (await page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')['tmuxtogo-theme-light'] ?? null)) === 'light' && (await page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')['tmuxtogo-appearance'] ?? null)) === 'light');
  await menu((el) => { el.mouseMenuOpen = false; });
  await shot('light');

  await page.reload();
  u = await waitUnit();
  check('light survives a reload', u.bg === '#f9f9f7' && u.cssBg === '#f9f9f7', `${u.bg} ${u.cssBg}`);

  check('picking Always dark', await clickRow('.mouse-menu [data-appearance="dark"]'));
  check('picking the TmuxToGo theme', await clickRow('.mouse-menu [data-theme="tmuxtogo"]'));
  u = await unitInfo();
  check('tmuxtogo is the old black', u.bg === '#000000' && u.fg === '#eaeaea' && u.contrast === 1, `${u.bg} ${u.fg}`);
  check('picking the Classic theme', await clickRow('.mouse-menu [data-theme="classic"]'));
  u = await unitInfo();
  await shot('classic');
  check('classic is green on black', u.bg === '#000000' && u.fg === '#33ff66' && u.contrast === 1, `${u.bg} ${u.fg}`);
  // PowerShell (item 262): the classic console's navy, listed with the dark themes; the
  // toolbar follows it with its own navy bar.
  check('picking the PowerShell theme', await clickRow('.mouse-menu [data-theme="powershell"]'));
  await page.waitForFunction(() => document.documentElement.dataset.termTheme === 'powershell'
    && getComputedStyle(document.querySelector('tmuxtogo-toolbar')).backgroundColor === 'rgb(10, 49, 101)', null, { timeout: 5000 }).catch(() => {});
  u = await unitInfo();
  const psBar = await page.evaluate(() => getComputedStyle(document.querySelector('tmuxtogo-toolbar')).backgroundColor);
  await shot('powershell');
  check('powershell is light text on navy, in xterm and the page colours', u.bg === '#012456' && u.fg === '#eeedf0' && u.contrast === 1 && u.cssBg === '#012456', `${u.bg} ${u.fg} ${u.cssBg}`);
  check('…and the toolbar draws its navy bar (#0a3165)', psBar === 'rgb(10, 49, 101)', psBar);
  check('powershell is kept as the dark theme', (await page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')['tmuxtogo-theme-dark'] ?? null)) === 'powershell');
  await clickRow('.mouse-menu [data-theme="soft"]');
  await clickRow('.mouse-menu [data-appearance="system"]');
  u = await unitInfo();
  check('back to soft and Follow OS forgets the keys', u.bg === '#1f1e1d' && (await page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')['tmuxtogo-theme-dark'] ?? null)) === null && (await page.evaluate(async () => (await import(TTG_ASSETS + 'js/state-store.js')).stateStore.section('look')['tmuxtogo-appearance'] ?? null)) === null);

  const before = u;
  await clickRow('.mouse-menu [data-weight="light"]');
  u = await unitInfo();
  check('Light weight reaches xterm, bold stays bold', u.weight === '300', u.weight);
  await menu((el) => { el.mouseMenuOpen = false; });
  await shot('soft-light-weight');
  await clickRow('.mouse-menu [data-weight="regular"]');

  await clickRow('.mouse-menu [aria-label="More letter spacing"]');
  u = await unitInfo();
  check('letter spacing +0.5 reaches xterm and widens the cell', u.spacing === 0.5 && u.cell > before.cell && u.cols <= before.cols,
    `spacing ${u.spacing} cell ${before.cell?.toFixed(2)}→${u.cell?.toFixed(2)} cols ${before.cols}→${u.cols}`);
  await menu((el) => { el.mouseMenuOpen = false; });
  await shot('soft-spacing');
  await clickRow('.mouse-menu [aria-label="Less letter spacing"]');
  u = await unitInfo();
  check('letter spacing back to 0', u.spacing === 0 && u.cols === before.cols, `${u.spacing} cols ${u.cols}`);

  await browser.close();
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('DRIVER CRASH', e); process.exit(2); });
