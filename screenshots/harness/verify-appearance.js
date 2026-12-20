// Verification driver: the appearance setting (Always dark / Always light / Follow OS) and the
// dark / light theme groups (term-theme.js, settings/terminal.js, host-bridge.js `appearance`).
//   A  Follow OS (the default): the OS emulated dark paints soft, light paints cream; the
//      switch is live (page.emulateMedia) with no reload; the xterm theme follows.
//   B  Always dark / Always light override the OS; the dark group's pick (Dark theme) and the
//      light group's pick (Light theme) are each kept and used by their group.
//   C  The green Classic theme (dark group): applied to the terminal (#33ff66 on #000000) and
//      the page variables.
//   D  The menu shows Appearance, Dark theme (soft, tmuxtogo, classic only) and Light theme
//      (light, cream, linen, parchment only).
//   E  Hosted: the profile field `appearance` ('dark' | 'light') picks the group over the OS
//      and over the page's own pick; a live setProfile moves the theme (one theme message);
//      the applied profile echoes it; null hands the choice back to the page.
// Run exactly like run.sh does, with DRIVER=verify-appearance.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();

const TOUCH = { viewport: { width: 466, height: 678 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CLOSED = { toolbar: 'recents', hostControls: ALL, hostInput: true, sidebar: 'floating' };
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

async function open(ctx, errors, profile = null) {
  const page = await ctx.newPage();
  if (profile) await page.addInitScript(fakeHost, profile);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 60; i++) {
    if (await page.evaluate(() => !!window.splitManager?.focusedUnit?.terminal).catch(() => false)) break;
    await sleep(250);
  }
  await sleep(500);
  return page;
}
const look = (page) => page.evaluate(() => {
  const t = window.splitManager.focusedUnit.terminal.options;
  const cs = getComputedStyle(document.documentElement);
  return { name: document.documentElement.dataset.termTheme, bg: t.theme.background, fg: t.theme.foreground,
    cssBg: cs.getPropertyValue('--term-bg').trim(), cssFg: cs.getPropertyValue('--term-fg').trim() };
});
const via = async (page, id, v) => page.evaluate(async ([i, x]) => (await import(TTG_ASSETS + 'js/settings-registry.js')).settings.set(i, x), [id, v]);
async function until(fn, ms = 4000) {
  const t0 = Date.now(); let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}
const T = {
  soft: ['#1f1e1d', '#e3e0d8'], tmuxtogo: ['#000000', '#eaeaea'], classic: ['#000000', '#33ff66'],
  light: ['#f9f9f7', '#1f1e1d'], cream: ['#faf7f0', '#2f2b25'], linen: ['#f5efe3', '#352c22'], parchment: ['#efe6d4', '#3b2f21'],
};
const is = (l, n) => l.name === n && l.bg === T[n][0] && l.fg === T[n][1] && l.cssBg === T[n][0] && l.cssFg === T[n][1];

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...TOUCH, colorScheme: 'dark' });

  // ---- A: Follow OS ----
  const page = await open(ctx, errors);
  let l = await look(page);
  check('A: Follow OS (default), OS dark: soft', is(l, 'soft'), JSON.stringify(l));
  await page.emulateMedia({ colorScheme: 'light' });
  l = await until(async () => { const x = await look(page); return x.name === 'cream' ? x : null; }) || await look(page);
  check('A: the OS goes light, live: cream (the light default), in xterm and the page', is(l, 'cream'), JSON.stringify(l));
  await page.emulateMedia({ colorScheme: 'dark' });
  l = await until(async () => { const x = await look(page); return x.name === 'soft' ? x : null; }) || await look(page);
  check('A: the OS goes dark again, live: soft', is(l, 'soft'), JSON.stringify(l));

  // ---- B: Always dark / Always light ----
  check('B: Appearance Always light set', (await via(page, 'terminal.appearance', 'light')) === true);
  l = await until(async () => { const x = await look(page); return x.name === 'cream' ? x : null; }) || await look(page);
  check('B: Always light with a dark OS: cream', is(l, 'cream'), JSON.stringify(l));
  check('B: Light theme linen', (await via(page, 'terminal.lightTheme', 'linen')) === true);
  l = await look(page);
  check('B: the light group uses its own pick: linen', is(l, 'linen'), JSON.stringify(l));
  await page.emulateMedia({ colorScheme: 'light' });
  await via(page, 'terminal.appearance', 'dark');
  await sleep(500);
  l = await look(page);
  check('B: Always dark with a light OS: soft (the dark default, linen is the light pick)', is(l, 'soft'), JSON.stringify(l));
  await via(page, 'terminal.appearance', 'system');
  await sleep(500);
  l = await look(page);
  check('B: back to Follow OS (light OS): the light pick, linen', is(l, 'linen'), JSON.stringify(l));

  // ---- C: the green Classic ----
  await page.emulateMedia({ colorScheme: 'dark' });
  await via(page, 'terminal.darkTheme', 'classic');
  l = await until(async () => { const x = await look(page); return x.name === 'classic' ? x : null; }) || await look(page);
  check('C: dark theme Classic: green #33ff66 on black in xterm and the page variables', is(l, 'classic'), JSON.stringify(l));
  const px = await page.evaluate(() => { const t = window.splitManager.focusedUnit.terminal.options.theme; return [t.cursor, t.green, t.selectionBackground]; });
  check('C: green cursor and green ANSI green', px[0] === '#33ff66' && px[1] === '#33ff66', JSON.stringify(px));
  await via(page, 'terminal.darkTheme', 'tmuxtogo');
  l = await look(page);
  check('C: dark theme TmuxToGo is the former Classic: #eaeaea on black', is(l, 'tmuxtogo'), JSON.stringify(l));

  // ---- D: the menu ----
  await page.evaluate(() => { const tb = window.splitManager.toolbar; if (!tb.toolsOpen) tb._toggleTools(); });
  await sleep(300);
  await page.evaluate(() => { window.splitManager.toolbar.mouseMenuOpen = true; });
  await sleep(300);
  const rows = await page.evaluate(() => {
    const rr = window.splitManager.toolbar.shadowRoot;
    const q = (s) => [...rr.querySelectorAll(s)];
    return { ap: q('.mouse-menu [data-appearance]').map((b) => b.dataset.appearance + (b.querySelector('.mark').textContent ? '*' : '')),
      dark: q('.mouse-menu [data-theme-group="dark"]').map((b) => b.dataset.theme + (b.querySelector('.mark').textContent ? '*' : '')),
      light: q('.mouse-menu [data-theme-group="light"]').map((b) => b.dataset.theme + (b.querySelector('.mark').textContent ? '*' : '')) };
  });
  check('D: Appearance rows system* dark light', JSON.stringify(rows.ap) === '["system*","dark","light"]', JSON.stringify(rows.ap));
  check('D: Dark theme rows: soft tmuxtogo* classic powershell', JSON.stringify(rows.dark) === '["soft","tmuxtogo*","classic","powershell"]', JSON.stringify(rows.dark));
  check('D: Light theme rows: light cream linen* parchment only', JSON.stringify(rows.light) === '["light","cream","linen*","parchment"]', JSON.stringify(rows.light));
  await page.evaluate(() => { const tb = window.splitManager.toolbar; tb.mouseMenuOpen = false; if (tb.toolsOpen) tb._toggleTools(); });
  await via(page, 'terminal.darkTheme', 'soft');
  await via(page, 'terminal.lightTheme', 'cream');
  await page.close();

  // ---- E: hosted ----
  const hp = await open(ctx, errors, { ...CLOSED, appearance: 'light' });   // OS dark, host says light
  const msgs = () => hp.evaluate(() => window.__hostMsgs || []);
  const themes = async () => (await msgs()).filter((m) => m.type === 'theme');
  const hello = (await msgs()).find((m) => m.type === 'hello');
  check('E: hello.theme is cream: the host\'s light over a dark OS', hello?.theme?.name === 'cream' && hello.theme.dark === false, JSON.stringify(hello?.theme?.name));
  check('E: hello.profile echoes appearance light', hello?.profile?.appearance === 'light', JSON.stringify(hello?.profile?.appearance));
  l = await look(hp);
  check('E: the page is drawn in cream', is(l, 'cream'), JSON.stringify(l));
  await via(hp, 'terminal.appearance', 'dark');
  await sleep(500);
  l = await look(hp);
  check('E: the page\'s own Always dark does not beat the host\'s appearance', is(l, 'cream') && (await themes()).length === 0, JSON.stringify(l));
  await hp.evaluate((p) => window.tmuxToGoHost.setProfile(p), { ...CLOSED, appearance: 'dark' });
  await until(async () => (await themes()).length >= 1);
  await sleep(400);
  const tm = await themes();
  l = await look(hp);
  check('E: setProfile appearance dark: one theme message, soft, dark', tm.length === 1 && tm[0].theme.name === 'soft' && tm[0].theme.dark === true && is(l, 'soft'), JSON.stringify({ n: tm.length, l }));
  const echo = await hp.evaluate(() => window.tmuxToGoHost.getProfile().appearance);
  check('E: getProfile echoes appearance dark', echo === 'dark', String(echo));
  await hp.evaluate((p) => window.tmuxToGoHost.setProfile(p), { ...CLOSED });
  await sleep(500);
  const echo2 = await hp.evaluate(() => window.tmuxToGoHost.getProfile().appearance);
  l = await look(hp);
  check('E: no appearance: null echoed, the page decides again (its Always dark: soft)', echo2 === null && is(l, 'soft'), JSON.stringify({ echo2, l }));
  await via(hp, 'terminal.appearance', 'system');
  await hp.close();

  // ---- F: dim text (SGR 2) in the light themes reads at about 5:1; dark themes keep xterm's 0.5 ----
  {
    const fp = await open(ctx, errors);
    const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const dim = async (theme, group) => {
      await via(fp, 'terminal.appearance', group);
      await via(fp, group === 'light' ? 'terminal.lightTheme' : 'terminal.darkTheme', theme);
      await until(async () => (await look(fp)).name === theme);
      await sleep(1000);
      await fp.evaluate(() => window.splitManager.focusedUnit.terminal.write('\x1b[2J\x1b[H\x1b[2mDIMTEXT\x1b[0m \x1b[2;90mDIMGREY\x1b[0m'));
      await until(() => fp.evaluate(() => !!document.querySelector('.xterm-dim')), 3000);
      return fp.evaluate(() => {
        const out = { _rows: document.querySelectorAll('.xterm-rows').length, _html: (document.querySelector('.xterm-rows')?.innerHTML || '').slice(0, 200) };
        for (const el of document.querySelectorAll('.xterm-rows .xterm-dim')) {
          const cs = getComputedStyle(el);
          const probe = document.createElement('canvas').getContext('2d');
          probe.fillStyle = '#000'; probe.fillStyle = cs.color; probe.fillRect(0, 0, 1, 1);
          const d = probe.getImageData(0, 0, 1, 1).data;
          out[el.textContent.trim().slice(0, 7)] = { color: cs.color, opacity: cs.opacity, rgba: [d[0], d[1], d[2], d[3] / 255] };
        }
        return out;
      });
    };
    for (const n of ['light', 'cream', 'linen', 'parchment']) {
      const r = await dim(n, 'light');
      const bg = hexRgb(T[n][0]);
      const d = r.DIMTEXT;
      if (!d) { check(`F: ${n} dim text rendered`, false, JSON.stringify(r)); continue; }
      const [cr, cg, cb, a] = d.rgba;
      const eff = [cr, cg, cb].map((c, i) => c * a + bg[i] * (1 - a));
      const rt = ratio(eff, bg);
      check(`F: ${n} dim default text: opacity 1, effective contrast >= 4.5 (got ${rt.toFixed(2)})`, d.opacity === '1' && rt >= 4.5 && rt <= 7.5, JSON.stringify(d));
    }
    const rs = await dim('soft', 'dark');
    const sd = rs.DIMTEXT;
    check('F: soft (dark) dim text keeps xterm\'s half-alpha colour', !!sd && Math.abs(sd.rgba[3] - 0.5) < 0.03, JSON.stringify(sd));
    await via(fp, 'terminal.appearance', 'system');
    await fp.close();
  }

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(failed ? `\n${failed} FAILED` : '\nall passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
