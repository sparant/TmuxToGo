// Verification driver: the host bridge's theme (feature `theme`): hello.theme and the
// `theme` message of resources/js/host-bridge.js, from term-theme.js themeEcho.
// Contract: README.md § Host bridge, *Theme*.
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost, recording every
// message), 466×678 touch with the closed-Duo profile, the OS emulated as light (Follow OS,
// the default, so the light group's default, cream, is the theme at load):
//   • hello lists `theme` and carries themeEcho('cream'), dark false; no theme message yet;
//   • the page's own menu (the tray's theme row) → Linen: exactly one theme message,
//     themeEcho('linen'); the toolbar's drawn background is its chrome.bar;
//   • setSetting('terminal.lightTheme', 'parchment') → exactly one, parchment's colours, and the
//     toolbar's drawn background is parchment's chrome.bar (the host matches the page);
//   • setSetting('terminal.appearance', 'dark') → exactly one, soft, dark true;
//   • setting the same theme again sends nothing;
//   • a second page of the same view profile (iphone-default: a second hosted tab) picks
//     Light from its own menu → the hosted tab applies it (its terminal's background)
//     and pushes one (subplan 03 of the view profiles: the look lives in the profile, and a
//     change from another page of it is applied by split-manager.js _followLook);
//   • no host: no message handler, no global, no theme anywhere (nothing posted, the
//     page's own theme menu still works).
// BREAK=push serves host-bridge.js without the theme flush; BREAK=follow serves
// split-manager.js without the look follower (_followLook). Each must make the driver fail.
// (BREAK=storage, the storage listener, no longer applies: since the look lives in the view
// profile a second tab's pick reaches this one through the profile, not localStorage.)
// Run exactly like run.sh does, with DRIVER=verify-host-theme.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const CLOSED = { toolbar: 'recents', hostControls: ALL, hostInput: true, sidebar: 'floating' };
const TOUCH = { viewport: { width: 466, height: 678 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

const BREAKS = {
  push: ['/js/host-bridge.js', [['    flushSettings();\n    flushTheme();', '    flushSettings();']]],
  follow: ['/js/split-manager.js', [['    this._followLook();\n', '\n']]],
};

async function route(ctx) {
  const br = BREAKS[process.env.BREAK];
  if (!br) return;
  await ctx.route(`**${br[0]}`, async (r) => {
    const res = await r.fetch();
    let body = await res.text();
    for (const [a, b] of br[1]) {
      if (!body.includes(a)) console.log(`BREAK: replacement did not apply: ${a}`);
      body = body.replace(a, b);
    }
    await r.fulfill({ response: res, body });
  });
}

async function openPage(ctx, errors, { host, seed = null }) {
  const page = await ctx.newPage();
  if (host) await page.addInitScript(fakeHost, CLOSED);
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return page;
}

// The theme stored in this page's view profile (the `look` section of its state).
const storedTheme = (page) => page.evaluate(async () => {
  const { stateStore } = await import(TTG_ASSETS + 'js/state-store.js');
  const look = stateStore.section('look');
  return look['tmuxtogo-theme-light'] ?? look['tmuxtogo-theme-dark'] ?? null;
});
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const themeMsgs = async (page) => (await msgs(page)).filter((m) => m.type === 'theme');
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}
const toHex = (rgb) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(rgb || '');
  return m ? '#' + [m[1], m[2], m[3]].map((v) => Number(v).toString(16).padStart(2, '0')).join('') : rgb;
};
const drawn = async (page) => {
  const v = await page.evaluate(() => {
    const m = window.splitManager;
    return {
      bar: getComputedStyle(m.toolbar).backgroundColor,
      term: m.focusedUnit?.terminal?.options?.theme?.background || null,
    };
  });
  v.stored = await storedTheme(page);
  return { ...v, bar: toHex(v.bar) };
};
// The page's own theme row (the tray's look menu), clicked as a user would.
async function menuTheme(page, name) {
  await page.evaluate(() => { const tb = window.splitManager.toolbar; if (!tb.toolsOpen) tb._toggleTools(); });
  await sleep(300);
  await page.evaluate(() => { const tb = window.splitManager.toolbar; tb.mouseMenuOpen = true; });
  await sleep(300);
  const ok = await page.evaluate((n) => {
    const b = window.splitManager.toolbar.shadowRoot.querySelector(`.mouse-menu .mitem[data-theme="${n}"]`);
    if (!b) return false;
    b.click();
    return true;
  }, name);
  await page.evaluate(() => { const tb = window.splitManager.toolbar; tb.mouseMenuOpen = false; if (tb.toolsOpen) tb._toggleTools(); });
  await sleep(300);
  return ok;
}

(async () => {
  const { themeEcho } = await import('/src/resources/js/term-theme.js');
  const browser = await chromium.launch();
  const errors = [];
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);

  // ---- hosted ----
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...TOUCH });
  await route(ctx);
  const page = await openPage(ctx, errors, { host: true });
  const all0 = await msgs(page);
  const hello = all0.find((m) => m.type === 'hello');
  check('hello lists `theme` and carries the Follow OS theme (light OS: cream)',
    !!hello && hello.features.includes('theme') && JSON.stringify(hello.theme) === JSON.stringify(themeEcho('cream')) && hello.theme.dark === false,
    JSON.stringify(hello?.theme));
  check('no theme message alongside hello', (await themeMsgs(page)).length === 0);

  const clicked = await menuTheme(page, 'linen');
  await until(async () => (await themeMsgs(page)).length >= 1);
  await sleep(400);
  let tm = await themeMsgs(page);
  let d = await drawn(page);
  check("the page's own menu → Linen: one theme message, linen's colours",
    clicked && tm.length === 1 && JSON.stringify(tm[0].theme) === JSON.stringify(themeEcho('linen')) && tm[0].theme.dark === false,
    JSON.stringify({ clicked, n: tm.length, t: tm.at(-1)?.theme?.name }));
  check("…and the toolbar the page draws is the pushed chrome.bar", d.bar === themeEcho('linen').chrome.bar, JSON.stringify({ drawn: d.bar, pushed: tm.at(-1)?.theme?.chrome?.bar }));

  const okSet = await cmd(page, 'setSetting', { id: 'terminal.lightTheme', value: 'parchment' });
  await until(async () => (await themeMsgs(page)).length >= 2);
  await sleep(400);
  tm = await themeMsgs(page);
  d = await drawn(page);
  check("setSetting('terminal.lightTheme', 'parchment'): one theme message with parchment's colours",
    okSet === true && tm.length === 2 && JSON.stringify(tm[1].theme) === JSON.stringify(themeEcho('parchment')),
    JSON.stringify({ okSet, n: tm.length, t: tm.at(-1)?.theme }));
  check('…and the toolbar the page draws is parchment\'s chrome.bar, the terminal parchment\'s background',
    d.bar === themeEcho('parchment').chrome.bar && d.term === themeEcho('parchment').background, JSON.stringify(d));

  await cmd(page, 'setSetting', { id: 'terminal.lightTheme', value: 'parchment' });
  await sleep(600);
  check('the same theme again sends nothing', (await themeMsgs(page)).length === 2);

  // A second page of the same profile (hosted: iphone-default) picks Parchment from its own menu.
  const tab2 = await openPage(ctx, errors, { host: true });
  const clicked2 = await menuTheme(tab2, 'light');
  await until(async () => (await themeMsgs(page)).length >= 3, 4000);
  await sleep(400);
  tm = await themeMsgs(page);
  d = await drawn(page);
  check('another page of this profile picks Light: the hosted tab applies it and pushes one',
    clicked2 && tm.length === 3 && tm[2].theme.name === 'light' && JSON.stringify(tm[2].theme) === JSON.stringify(themeEcho('light'))
      && d.term === themeEcho('light').background && d.bar === themeEcho('light').chrome.bar,
    JSON.stringify({ clicked2, n: tm.length, last: tm.at(-1)?.theme?.name, d }));
  check('…and the profile holds light', (await storedTheme(page)) === 'light' && (await storedTheme(tab2)) === 'light');
  const okDark = await cmd(page, 'setSetting', { id: 'terminal.appearance', value: 'dark' });
  await until(async () => (await themeMsgs(page)).length >= 4);
  await sleep(400);
  tm = await themeMsgs(page);
  check("setSetting('terminal.appearance', 'dark'): one theme message, soft (the dark default), dark",
    okDark === true && tm.length === 4 && JSON.stringify(tm[3].theme) === JSON.stringify(themeEcho('soft')) && tm[3].theme.dark === true,
    JSON.stringify({ okDark, n: tm.length, t: tm.at(-1)?.theme?.name }));
  await ctx.close();

  // ---- no host ----
  const ctx2 = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...TOUCH });
  await route(ctx2);
  const plain = await openPage(ctx2, errors, { host: false });
  await plain.evaluate(() => { window.__hostMsgs = []; });
  const clicked3 = await menuTheme(plain, 'light');   // OS light: the light group's pick
  await sleep(600);
  const p = await plain.evaluate(() => ({ global: 'tmuxToGoHost' in window, hosted: document.documentElement.hasAttribute('data-ttg-hosted'), msgs: window.__hostMsgs.length }));
  p.stored = await storedTheme(plain);
  check('no host: no global, not hosted, nothing posted; the menu still sets the theme',
    clicked3 && !p.global && !p.hosted && p.msgs === 0 && p.stored === 'light', JSON.stringify(p));
  await ctx2.close();

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
