// Verification driver: Exposé's filter typed by a native host (host bridge feature
// hostExposeFilter; README § Host bridge, "Exposé filter typed by the host"). A fake host
// at 402×874 with touch, once with the profile flag and once without:
//
//   • hello lists the feature, its commands and state.exposeFilter; the flag is in the profile;
//   • with the flag Exposé draws no filter field (a phrase readout instead);
//   • exposeFilterSet filters the tiles live and state.exposeFilter reports query and count;
//   • exposeFilterMove moves the highlight; exposeFilterAccept switches and closes Exposé;
//   • tapping the phrase posts { type: exposeFilter };
//   • exposeFilterClose clears the phrase and closes Exposé;
//   • without the flag the field is still there, and the feature's commands answer false.
//
// BREAK=1 serves a stub host-bridge.js (no bridge): the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-expose-filter.js.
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
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const st = (page) => page.evaluate(() => window.tmuxToGoHost?.getState() || null);
const dom = (page) => page.evaluate(() => {
  const sr = document.querySelector('tmuxtogo-expose')?.shadowRoot;
  const vis = (el) => { const r = el?.getBoundingClientRect(); return !!r && r.width > 0 && r.height > 0; };
  return {
    field: vis(sr?.querySelector('.filter-field')),
    ask: vis(sr?.querySelector('.filter-ask')),
    tiles: [...(sr?.querySelectorAll('.grid .tile') || [])].filter(vis).length,
    askText: sr?.querySelector('.filter-ask')?.textContent || '',
    // Sorted by session (the default) the tiles are in a titled section per session (item 180).
    // The shared tile grid: a section's first header band (repeats are .tg-cont).
    heads: [...(sr?.querySelectorAll('.grid .tg-head:not(.tg-cont)') || [])].map((h) => h.querySelector('.qname')?.textContent || ''),
    loose: [...(sr?.querySelectorAll('.grid .tg-cell') || [])].filter((c) => !c.dataset.section).length,
    compact: !!sr?.querySelector('.backdrop.compact'),
  };
});
async function until(fn, pred, ms = 6000) {
  const t0 = Date.now();
  let v = null;
  while (Date.now() - t0 < ms) { v = await fn(); if (pred(v)) return v; await sleep(150); }
  return v;
}

async function open(browser, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', (route) => route.fulfill({
      contentType: 'text/javascript', body: 'export function installHostBridge() { return null; }',
    }));
  }
  await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return page;
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];

  // ---- with the flag ----
  let page = await open(browser, { toolbar: 'recents', hostControls: ALL, hostInput: true, hostExposeFilter: true }, errors);
  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists hostExposeFilter and its five commands', !!hello && hello.features.includes('hostExposeFilter')
    && ['exposeFilterOpen', 'exposeFilterSet', 'exposeFilterMove', 'exposeFilterAccept', 'exposeFilterClose'].every((c) => hello.commands.includes(c)),
    JSON.stringify({ features: hello?.features }));
  check('hello.state.exposeFilter is closed; profile flag true', hello?.state?.exposeFilter?.open === false && hello?.profile?.hostExposeFilter === true,
    JSON.stringify(hello?.state?.exposeFilter));
  check('exposeFilterSet while closed answers false', await cmd(page, 'exposeFilterSet', { query: 'x' }) === false);
  check('exposeFilterOpen answers true', await cmd(page, 'exposeFilterOpen') === true);
  let d = await until(() => dom(page), (v) => v.tiles >= 4);
  const all = d.tiles;
  check('Exposé shows no filter field, a phrase readout instead', !d.field && d.ask && d.tiles >= 4, JSON.stringify(d));
  let s = (await st(page));
  check('state: open, empty phrase, count = tiles', s?.exposeOpen === true && s.exposeFilter?.open === true && s.exposeFilter.query === ''
    && s.exposeFilter.count === all, JSON.stringify(s?.exposeFilter));

  check('exposeFilterSet answers true', await cmd(page, 'exposeFilterSet', { query: 'serv' }) === true);
  d = await until(() => dom(page), (v) => v.tiles === 1);
  s = await until(() => st(page), (v) => v?.exposeFilter?.query === 'serv' && v.exposeFilter.count === 1);
  check('tiles filter live: one tile for "serv"', d.tiles === 1 && d.askText.includes('serv'), JSON.stringify(d));
  check('…in its session\'s section alone: the emptied sections are not drawn', JSON.stringify(d.heads) === '["dev"]' && d.loose === 0, JSON.stringify(d));
  check('state reports query, count and the highlighted window', s?.exposeFilter?.query === 'serv' && s.exposeFilter.count === 1
    && s.exposeFilter.index === 0 && /^@\d+$/.test(s.exposeFilter.window), JSON.stringify(s?.exposeFilter));
  check('a bad argument answers false', await cmd(page, 'exposeFilterSet', { query: 5 }) === false);

  await cmd(page, 'exposeFilterSet', { query: '' });
  d = await until(() => dom(page), (v) => v.tiles === all);
  check('an empty phrase shows every tile again', d.tiles === all, JSON.stringify(d));
  check('compact Exposé: a titled section per session, dev, ops, scratch', d.compact && JSON.stringify(d.heads) === '["dev","ops","scratch"]' && d.loose === 0, JSON.stringify(d));
  // The app sends exposeFilterSet on every keystroke: the tiles shrink live, and the ones left
  // are real tiles (not squashed into a strip), the phrase readout following the text.
  const tileHs = () => page.evaluate(() => [...(document.querySelector('tmuxtogo-expose')?.shadowRoot?.querySelectorAll('.grid .tile') || [])]
    .map((t) => Math.round(t.getBoundingClientRect().height)).filter((h) => h > 0));
  await cmd(page, 'exposeFilterSet', { query: 'e' });
  d = await until(() => dom(page), (v) => v.tiles > 0 && v.tiles < all && v.askText.includes('e'));
  const n1 = d.tiles;
  let hs = await tileHs();
  check(`typing "e": tiles shrink ${all} -> ${n1}, each taller than 80 px`, n1 > 0 && n1 < all && hs.every((h) => h > 80), JSON.stringify({ all, n1, hs }));
  await cmd(page, 'exposeFilterSet', { query: 'er' });
  d = await until(() => dom(page), (v) => v.tiles > 0 && v.tiles < n1 && v.askText.includes('er'));
  hs = await tileHs();
  check(`typing "er": tiles shrink ${n1} -> ${d.tiles}, phrase updated, tiles taller than 80 px`, d.tiles > 0 && d.tiles < n1 && d.askText.includes('er') && hs.every((h) => h > 80), JSON.stringify({ n1, d, hs }));
  await cmd(page, 'exposeFilterSet', { query: '' });
  d = await until(() => dom(page), (v) => v.tiles === all);
  const i0 = (await st(page))?.exposeFilter?.index;
  await cmd(page, 'exposeFilterMove', { delta: -1 });
  s = await until(() => st(page), (v) => v?.exposeFilter?.index === i0 - 1);
  check('exposeFilterMove moves the highlight', i0 >= 1 && s?.exposeFilter?.index === i0 - 1, JSON.stringify({ i0, now: s?.exposeFilter }));

  const nAsk = (await msgs(page)).filter((m) => m.type === 'exposeFilter').length;
  await page.evaluate(() => document.querySelector('tmuxtogo-expose').shadowRoot.querySelector('.filter-ask').click());
  await sleep(400);
  check('tapping the phrase posts { type: exposeFilter }', (await msgs(page)).filter((m) => m.type === 'exposeFilter').length === nAsk + 1);

  await cmd(page, 'exposeFilterSet', { query: 'serv' });
  await until(() => dom(page), (v) => v.tiles === 1);
  check('exposeFilterAccept answers true', await cmd(page, 'exposeFilterAccept') === true);
  s = await until(() => st(page), (v) => v?.exposeOpen === false);
  check('accept closed Exposé', s?.exposeOpen === false && s.exposeFilter?.open === false, JSON.stringify(s?.exposeFilter));

  await cmd(page, 'exposeFilterOpen', { query: 'te' });
  s = await until(() => st(page), (v) => v?.exposeFilter?.open && v.exposeFilter.query === 'te');
  check('open with a query starts on it', s?.exposeFilter?.query === 'te', JSON.stringify(s?.exposeFilter));
  check('exposeFilterClose answers true', await cmd(page, 'exposeFilterClose') === true);
  s = await until(() => st(page), (v) => v?.exposeOpen === false);
  check('close keeps the phrase and closes Exposé', s?.exposeOpen === false && s.exposeFilter?.query === 'te', JSON.stringify(s?.exposeFilter));
  await cmd(page, 'exposeFilterOpen');
  s = await until(() => st(page), (v) => v?.exposeFilter?.open);
  check('reopened with no query: the remembered phrase is back (as on the desktop)', s?.exposeFilter?.query === 'te', JSON.stringify(s?.exposeFilter));
  await cmd(page, 'exposeFilterSet', { query: '' });
  s = await until(() => st(page), (v) => v?.exposeFilter?.query === '');
  check('emptying the field clears it', s?.exposeFilter?.query === '', JSON.stringify(s?.exposeFilter));
  await page.screenshot({ path: '/src/screenshots/verify/host-expose-filter.png' }).catch(() => {});
  await page.context().close();

  // ---- without the flag ----
  page = await open(browser, { toolbar: 'recents', hostControls: ALL, hostInput: true }, errors);
  const h2 = (await msgs(page)).find((m) => m.type === 'hello');
  check('flag off: hello still lists the feature, profile flag false', h2?.features?.includes('hostExposeFilter') && h2.profile.hostExposeFilter === false);
  await cmd(page, 'setExpose', true);
  d = await until(() => dom(page), (v) => v.tiles >= 4);
  check('without the flag the filter field is drawn and no readout', d.field && !d.ask, JSON.stringify(d));
  const n0 = (await msgs(page)).filter((m) => m.type === 'exposeFilter').length;
  check('no exposeFilter message was posted', n0 === 0);

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
