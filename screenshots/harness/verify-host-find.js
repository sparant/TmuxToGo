// Verification driver: find in scrollback driven by a native host (host bridge feature
// hostFind; README § Host bridge, "Find driven by the host"). A fake host (the
// window.webkit handler, recording every message) with the closed phone's profile
// (recents only, every control hosted, hostInput, hostFind), at 402×874 with touch:
//
//   • hello lists hostFind and the five commands; the state has `find`;
//   • findOpen, then findSet: the counts come back live in state.find for a buffer the
//     driver wrote (three marker lines, two upper case), with no toolbar row tray or find
//     field of the page ever shown;
//   • case and regex options change the count; a bad regex comes back as error text;
//   • findNext / findPrev move the current match and wrap round;
//   • ⌃⌥S (the page's own find chord) with profile hostFind posts { type: 'find' } and
//     opens nothing in the page;
//   • findClose clears the query and the pane is back on its live screen (out of copy mode).
//   • worklist item 164: on a live window the find searches what is ON SCREEN (state.find.scope
//     'screen'): a line only in the history is not found, and a match never puts the pane in
//     copy mode (verify-host-find-reader.js has the reader and the Capture pill).
//
// BREAK=1 serves a stub host-bridge.js (no bridge): the driver must then fail.
// Run exactly like run.sh does, with DRIVER=verify-host-find.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const PROFILE = { toolbar: 'recents', hostControls: ALL, hostInput: true, hostFind: true };

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};

const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const findState = (page) => page.evaluate(() => window.tmuxToGoHost?.getState()?.find || null);
async function findUntil(page, pred, ms = 6000) {
  const t0 = Date.now();
  let f = null;
  while (Date.now() - t0 < ms) {
    f = await findState(page);
    if (f && pred(f)) return f;
    await sleep(150);
  }
  return f;
}
// What the page draws of its own find: the toolbar's find field, its tray.
const pageFind = (page) => page.evaluate(() => {
  const tb = document.querySelector('tmuxtogo-toolbar');
  const field = tb?.shadowRoot?.querySelector('input.find, .find input, input[type="search"]');
  const r = field?.getBoundingClientRect();
  return { findVisible: !!tb?.findVisible, toolsOpen: !!tb?.toolsOpen, field: !!r && r.width > 0 && r.height > 0 };
});
const inMode = () => { try { return tmux('display', '-p', '-t', 'dev:editor', '#{pane_in_mode}').trim(); } catch { return '?'; } };

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', (route) => route.fulfill({
      contentType: 'text/javascript', body: 'export function installHostBridge() { return null; }',
    }));
  }
  await ctx.addInitScript(fakeHost, PROFILE);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  try { tmux('select-window', '-t', 'dev:editor'); } catch { /* ignore */ }
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);

  const hello = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists hostFind and its five commands', !!hello && hello.features.includes('hostFind')
    && ['findOpen', 'findSet', 'findNext', 'findPrev', 'findClose'].every((c) => hello.commands.includes(c)),
    JSON.stringify({ features: hello?.features }));
  check('hello.state has find, closed', hello?.state?.find?.open === false, JSON.stringify(hello?.state?.find));
  check('hello.profile has hostFind true', hello?.profile?.hostFind === true);

  // A buffer to search: three marker lines (the command line itself spells them apart).
  try {
    tmux('send-keys', '-t', 'dev:editor', 'clear; printf "%s%s\\n" HF mark1 HF mark2 hf mark3', 'Enter');
  } catch { /* ignore */ }
  await sleep(1200);

  check('findSet before findOpen answers false', await cmd(page, 'findSet', { query: 'hfmark' }) === false);
  check('findOpen answers true', await cmd(page, 'findOpen') === true);
  check('findSet answers true', await cmd(page, 'findSet', { query: 'hfmark' }) === true);
  let f = await findUntil(page, (s) => s.open && !s.reading && s.count >= 3);
  check('live results: three matches, case-insensitive, one current', f?.count === 3 && f.index >= 0 && f.index < 3, JSON.stringify(f));
  let pf = await pageFind(page);
  check('the page draws no find field and no tray', !pf.findVisible && !pf.toolsOpen && !pf.field, JSON.stringify(pf));

  await cmd(page, 'findSet', { query: 'hfmark', caseSensitive: true });
  f = await findUntil(page, (s) => s.caseSensitive && !s.reading);
  check('match case: one match', f?.count === 1, JSON.stringify(f));
  await cmd(page, 'findSet', { query: 'HFmark[12]', caseSensitive: true, regex: true });
  f = await findUntil(page, (s) => s.regex && !s.reading);
  check('pattern: two matches', f?.count === 2, JSON.stringify(f));
  await cmd(page, 'findSet', { query: '(', regex: true });
  f = await findUntil(page, (s) => s.query === '(' && !!s.error);
  check('a bad pattern comes back as error text', !!f?.error && f.count === 0, JSON.stringify(f));

  await cmd(page, 'findSet', { query: 'hfmark' });
  f = await findUntil(page, (s) => s.query === 'hfmark' && !s.regex && s.count === 3);
  const start = f?.index;
  await cmd(page, 'findNext');
  const a = (await findState(page))?.index;
  await cmd(page, 'findNext'); await cmd(page, 'findNext');
  const wrapped = (await findState(page))?.index;
  await cmd(page, 'findPrev');
  const back = (await findState(page))?.index;
  check('findNext moves to another match and wraps round to the start after three', a !== start && wrapped === start,
    JSON.stringify({ start, a, wrapped }));
  check('findPrev goes the other way (newer), wrapping at the newest', back === (start + 1) % 3, JSON.stringify({ start, back }));
  await sleep(600);
  check('a find on screen leaves the live pane out of copy mode', inMode() === '0', `pane_in_mode=${inMode()}`);
  f = await findState(page);
  check('state.find.scope is screen on a live window', f?.scope === 'screen', JSON.stringify(f));
  // A line only in the history (printed, then scrolled off by 80 more lines) is not on screen.
  try {
    tmux('send-keys', '-t', 'dev:editor', 'clear; echo HF""ONLYOLD; seq 1 80', 'Enter');
  } catch { /* ignore */ }
  await sleep(1200);
  await cmd(page, 'findSet', { query: 'hfonlyold' });
  f = await findUntil(page, (s) => s.query === 'hfonlyold' && !s.reading);
  check('a line only in the history is not found on screen', f?.count === 0, JSON.stringify(f));
  await cmd(page, 'findSet', { query: 'hfmark' });
  await findUntil(page, (s) => s.query === 'hfmark' && !s.reading);
  pf = await pageFind(page);
  check('still no find field or tray of the page', !pf.findVisible && !pf.toolsOpen && !pf.field, JSON.stringify(pf));

  // The page's own find chord goes to the host.
  const nFind = (await msgs(page)).filter((m) => m.type === 'find').length;
  await cmd(page, 'key', { key: 's', ctrl: true, alt: true });
  await sleep(500);
  const finds = (await msgs(page)).filter((m) => m.type === 'find').length;
  pf = await pageFind(page);
  check('⌃⌥S posts { type: find } and opens nothing in the page', finds === nFind + 1 && !pf.findVisible && !pf.toolsOpen,
    JSON.stringify({ before: nFind, after: finds, pf }));

  check('findClose answers true', await cmd(page, 'findClose') === true);
  f = await findUntil(page, (s) => !s.open);
  check('closed: no query, no matches', f && !f.open && f.query === '' && f.count === 0, JSON.stringify(f));
  await sleep(800);
  check('the pane is back on its live screen', inMode() === '0', `pane_in_mode=${inMode()}`);
  check('findClose again answers false', await cmd(page, 'findClose') === false);

  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.screenshot({ path: '/src/screenshots/verify/host-find.png' }).catch(() => {});
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
