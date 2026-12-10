// Verification driver (item 280): the page's chrome draws in the system UI font, and only
// code-like content in the monospace code font.
//
// The user (2026-12-03): "the recents bar and sidebar seem ugly now — like they are using
// monospace fonts instead of system fonts for some reason." They were: the recents tabs, the
// Exposé and Pinned labels and a dozen menus had hard-coded Menlo stacks since the first
// toolbar commit. index.html now defines two variables, --ttg-ui-font and --ttg-code-font, and
// test/ui-font-lint.test.mjs fails a literal stack in a page module. This driver asks the
// browser what each surface ACTUALLY renders in (computed font-family, through shadow roots):
//
//   ui     the recents tabs, the sidebar's window and session rows, Exposé's tile labels and
//          header, the Pinned bar's labels, the region heads, the page body → --ttg-ui-font
//   code   the find field (it searches terminal text), shortcut <kbd>s, Exposé's text preview
//          → --ttg-code-font
//   nums   counts and indices that change (tile/tab indices) use tabular figures
//
// At 1440×900 with the desktop driver's long names. SHOT_DIR=<dir> also writes screenshots of
// the toolbar with the recents strip, the Windows sidebar, Exposé and the Pinned bar there
// (default /src/screenshots/verify). Run like run.sh does, with DRIVER=verify-ui-font.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const SHOTS = process.env.SHOT_DIR || '/src/screenshots/verify';
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' }).trim();
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ' — ' + detail : ''}`);
}

const LONG = (i) => `claude-cli-${i} - plan-10-31-campaign-3-master-lane-${i}-very-long-name`;
function seedTmux() {
  tmux('new-session', '-d', '-s', 'claude-editors', '-n', 'claude-editors-main', '-x', '200', '-y', '50');
  for (let i = 1; i < 12; i++) tmux('new-window', '-d', '-t', 'claude-editors:', '-n', LONG(i));
  for (let i = 0; i < 9; i++) tmux('new-window', '-d', '-t', 'dev:', '-n', `dev-${i} - tmuxtogo seperation of everything ${i}`);
}

// The computed font of the first element a path finds: [component getter source, selector].
const PROBES = [
  ['ui', 'body', 'document', 'body'],
  ['ui', 'recents tab', 'window.splitManager.toolbar.shadowRoot', '.tab'],
  ['ui', 'recents tab name', 'window.splitManager.toolbar.shadowRoot', '.tab .wname, .tab'],
  ['ui', 'copy-mode pill', 'window.splitManager.toolbar.shadowRoot', '.mode'],
  ['ui', 'sidebar window row', 'window.splitManager.sidebar.shadowRoot', '.window-tab[data-win]'],
  ['ui', 'sidebar session tab', 'window.splitManager.sidebar.shadowRoot', '.session-tab'],
  ['ui', 'sidebar heading', 'window.splitManager.sidebar.shadowRoot', 'h3'],
  ['ui', 'Pinned bar label', 'window.splitManager.pip.shadowRoot', '.plabel .name'],
  ['nums', 'Pinned bar index', 'window.splitManager.pip.shadowRoot', '.plabel .idx'],
];
const EXPOSE_PROBES = [
  ['ui', 'Exposé header', 'window.splitManager.expose.renderRoot', '.head'],
  ['ui', 'Exposé tile label', 'window.splitManager.expose.renderRoot', '.tile-label, .plabel .name'],
  ['code', 'Exposé shortcut key', 'window.splitManager.expose.renderRoot', '.head kbd'],
];
const FIND_PROBES = [
  ['code', 'find field input (searches terminal text)', 'window.splitManager.toolbar.shadowRoot', '.find-q'],
  ['ui', 'find field buttons', 'window.splitManager.toolbar.shadowRoot', '.find-b'],
];

async function probe(page, list) {
  const r = await page.evaluate((list) => {
    const root = getComputedStyle(document.documentElement);
    const ui = root.getPropertyValue('--ttg-ui-font').trim();
    const code = root.getPropertyValue('--ttg-code-font').trim();
    // The value as getComputedStyle writes it: a throwaway element resolves the variable.
    const resolve = (v) => { if (!v) return ''; const d = document.createElement('span'); d.style.fontFamily = v; document.body.appendChild(d); const f = getComputedStyle(d).fontFamily; d.remove(); return f; };
    const out = { ui: resolve(ui), code: resolve(code), rows: [] };
    for (const [kind, name, rootSrc, sel] of list) {
      let el = null;
      try { const r = (0, eval)(rootSrc); el = r?.querySelector(sel); } catch (e) { /* missing */ }
      if (!el) { out.rows.push({ kind, name, missing: true }); continue; }
      const cs = getComputedStyle(el);
      out.rows.push({ kind, name, family: cs.fontFamily, nums: cs.fontVariantNumeric });
    }
    return out;
  }, list);
  // Every other element with its own text in the probed components: in one of the two fonts
  // (a <button> that does not inherit falls back to the browser's own control font, which is
  // what the sidebar's window rows drew in before item 280).
  const stray = await page.evaluate(([roots, ui, code]) => {
    const out = [];
    for (const src of roots) {
      let root = null;
      try { root = (0, eval)(src); } catch (e) { /* missing */ }
      if (!root) continue;
      for (const el of root.querySelectorAll('*')) {
        if (el.closest('.xterm, svg, style, script')) continue;
        if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
        const b = el.getBoundingClientRect();
        if (!(b.width > 0 && b.height > 0)) continue;
        const f = getComputedStyle(el).fontFamily;
        if (f !== ui && f !== code) out.push(`${src.split('.').slice(-2, -1)[0]} ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${el.textContent.trim().slice(0, 20)}": ${f}`);
      }
    }
    return out;
  }, [[...new Set(list.map((p) => p[2]).filter((s) => s !== 'document'))], r.ui, r.code]);
  check(`every text element of ${[...new Set(list.map((p) => p[2].split('.').slice(-2, -1)[0]).filter(Boolean))].join(', ')} is in the UI or the code font`, stray.length === 0, `${stray.length}: ${stray.slice(0, 6).join(' | ')}`);
  for (const row of r.rows) {
    if (row.missing) { check(`${row.name}: found on the page`, false); continue; }
    console.log(`INFO  ${row.name}: ${row.family}${row.nums && row.nums !== 'normal' ? ` (${row.nums})` : ''}`);
    if (row.kind === 'ui') check(`${row.name} renders in the UI font`, r.ui && row.family === r.ui, `got ${row.family}; --ttg-ui-font is ${r.ui || '(undefined)'}`);
    if (row.kind === 'code') check(`${row.name} renders in the code font`, r.code && row.family === r.code, `got ${row.family}; --ttg-code-font is ${r.code || '(undefined)'}`);
    if (row.kind === 'nums') check(`${row.name} renders in the UI font with tabular figures`, r.ui && row.family === r.ui && /tabular-nums/.test(row.nums || ''), `got ${row.family} / ${row.nums}`);
  }
}

const settle = (page) => page.evaluate(async () => {
  const m = window.splitManager;
  for (const el of [m.sidebar, m.toolbar, m.pip, m.expose]) { try { await el?.updateComplete; } catch (e) { /* none */ } }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
});

(async () => {
  seedTmux();
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.windows?.length > 3 && window.splitManager.sidebar?.layout, null, { timeout: 30000 });
  // The sidebar open and mounted, three pins, the recents strip filled by visits.
  await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    m.sidebar.collapsed = false;
    for (const w of l.windows.slice(2, 5)) if (!m.pip.allWindowIds().includes(w.id)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    if (m.pip.looksHidden) m.togglePreviewHidden();
    for (const w of l.windows.slice(5, 11)) m.focusedUnit.selectWindowAs('pick', w.id);
  });
  await page.waitForFunction(() => window.splitManager.sidebar.shadowRoot.querySelector('.window-tab[data-win]') && window.splitManager.toolbar.shadowRoot.querySelectorAll('.tab').length >= 3
    && window.splitManager.pip.shadowRoot?.querySelector('.plabel'), null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(600);
  await settle(page);
  await probe(page, PROBES);
  const tb = await page.evaluate(() => { const b = window.splitManager.toolbar.getBoundingClientRect(); return { x: 0, y: 0, width: Math.round(window.innerWidth), height: Math.round(b.bottom) }; });
  await page.screenshot({ path: `${SHOTS}/toolbar-recents-1440.png`, clip: tb });
  await page.screenshot({ path: `${SHOTS}/page-1440.png` });
  await page.evaluate(() => window.splitManager.sidebar.scrollIntoView?.());
  await (await page.evaluateHandle(() => window.splitManager.sidebar)).asElement().screenshot({ path: `${SHOTS}/sidebar-1440.png` });
  const bar = await page.evaluateHandle(() => window.splitManager.pip.shadowRoot?.querySelector('.bar'));
  if (bar.asElement()) await bar.asElement().screenshot({ path: `${SHOTS}/pinned-1440.png` });

  await page.evaluate(() => window.splitManager.toggleFind());
  await page.waitForFunction(() => window.splitManager.toolbar.findVisible, null, { timeout: 5000 }).catch(() => {});
  await page.keyboard.type('plan');
  await settle(page);
  await probe(page, FIND_PROBES);
  await page.screenshot({ path: `${SHOTS}/toolbar-find-1440.png`, clip: tb });
  await page.evaluate(() => window.splitManager.toggleFind());

  await page.evaluate(() => window.splitManager.expose.openOverlay('windows'));
  await page.waitForFunction(() => window.splitManager.expose.renderRoot?.querySelectorAll('.tile').length >= 4, null, { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(800);
  await probe(page, EXPOSE_PROBES);
  await page.screenshot({ path: `${SHOTS}/expose-1440.png` });
  await page.evaluate(() => window.splitManager.expose.closeOverlay());

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log(`FAIL  driver crashed: ${e && e.stack || e}`); process.exit(2); });
