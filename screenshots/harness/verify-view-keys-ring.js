// Verification driver (item 295): under the phone app the ring means "the keys go here" as the
// app's view says it (feature viewKeys), drawn by focus-ring.js. With a fake host (hostInput on):
//   * hello lists viewKeys; the state carries keyPanel while the focus is in the Windows sidebar
//     (a row or the list), and null in the sidebar's text field or outside it;
//   * a view without keys draws no ring anywhere (an older app);
//   * keys 'sidebar' rings the sidebar and not the terminal; 'terminal' the terminal and not the
//     sidebar; 'none' nothing; the same view again changes nothing.
// Run like run.sh does, with DRIVER=verify-view-keys-ring.js.
const { chromium, webkit } = require('playwright');
const URL = 'http://localhost:8090/';
const results = [];
function check(name, ok, detail = '') { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' - ' + detail : ''}`); }
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const PROFILE = { toolbar: 'full', hostControls: [], insets: Z, hostInput: true, sidebar: 'floating' };
const PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const panels = (open) => Object.fromEntries(PANELS.map((id) => [id, id === open ? { shown: true, presentation: 'floating' } : { shown: false }]));
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const view = (page, v) => page.evaluate((v) => window.tmuxToGoHost.view(v), v);
// what is drawn: the sidebar's and the focused view's ring classes (the look is index.html's)
const drawn = (page) => page.evaluate(() => {
  const sm = window.splitManager;
  const cls = (e) => !!e && e.classList.contains('has-keys');
  return { sidebar: cls(sm.sidebar), terminal: sm._allViews().some((v) => cls(v.region)) };
});
const waitDrawn = (page, want) => page.waitForFunction((w) => {
  const sm = window.splitManager;
  const cls = (e) => !!e && e.classList.contains('has-keys');
  return cls(sm.sidebar) === w.sidebar && sm._allViews().some((v) => cls(v.region)) === w.terminal;
}, want, { timeout: 5000 }).then(() => true, () => false);
const keyPanel = (page) => page.evaluate(() => window.tmuxToGoHost.getState().keyPanel);
const waitKeyPanel = (page, want) => page.waitForFunction((w) => window.tmuxToGoHost.getState().keyPanel === w, want, { timeout: 5000 }).then(() => true, () => false);
const focusIn = (page, what) => page.evaluate(async (what) => {
  const sb = window.splitManager.sidebar;
  const root = sb.shadowRoot;
  const q = what === 'field'
    ? 'input[type=text], input:not([type]), input[type=search]'
    : '.window-tab, [tabindex]:not([tabindex="-1"]), button:not([disabled])';
  const el = [...root.querySelectorAll(q)].find((e) => e.getClientRects().length > 0);
  if (!el) return 'NONE';
  el.focus();
  return root.activeElement === el ? el.tagName : 'NOFOCUS';
}, what);

async function run(name, type) {
  const browser = await type.launch();
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 }, httpCredentials: { username: 'wt', password: 'wt' } });
  await ctx.addInitScript(fakeHost, PROFILE);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout && window.__hostMsgs?.some((m) => m.type === 'hello'), null, { timeout: 20000 });
  const t = (s) => `${name}: ${s}`;
  const hello = await page.evaluate(() => window.__hostMsgs.find((m) => m.type === 'hello'));
  check(t('hello lists viewKeys'), !!hello?.features?.includes('viewKeys'));
  // An older app: a view without keys, the sidebar open and holding the focus.
  await view(page, { rev: 1, panels: panels('windows') });
  await page.waitForFunction(() => !window.splitManager.sidebar.collapsed, null, { timeout: 5000 });
  const got = await focusIn(page, 'row');
  check(t('the sidebar took the focus'), got !== 'NONE' && got !== 'NOFOCUS', got);
  check(t('state.keyPanel is sidebar while a sidebar row holds the focus'), await waitKeyPanel(page, 'sidebar'), String(await keyPanel(page)));
  check(t('older app: no ring on the sidebar or the terminal'), await waitDrawn(page, { sidebar: false, terminal: false }), JSON.stringify(await drawn(page)));
  // The app's say.
  await view(page, { rev: 2, panels: panels('windows'), keys: 'sidebar' });
  check(t('keys sidebar: the sidebar wears the ring, the terminal does not'), await waitDrawn(page, { sidebar: true, terminal: false }), JSON.stringify(await drawn(page)));
  await view(page, { rev: 2, panels: panels('windows'), keys: 'sidebar' });
  check(t('the same view again changes nothing'), await waitDrawn(page, { sidebar: true, terminal: false }));
  await view(page, { rev: 3, panels: panels('windows'), keys: 'terminal' });
  check(t('keys terminal: the terminal wears the ring, the sidebar does not'), await waitDrawn(page, { sidebar: false, terminal: true }), JSON.stringify(await drawn(page)));
  await view(page, { rev: 4, panels: panels('windows'), keys: 'none' });
  check(t('keys none: no ring'), await waitDrawn(page, { sidebar: false, terminal: false }), JSON.stringify(await drawn(page)));
  // A text field of the sidebar keeps its caret: no key panel.
  const f = await focusIn(page, 'field');
  if (f === 'INPUT') check(t('state.keyPanel is null while the sidebar text field holds the focus'), await waitKeyPanel(page, null), String(await keyPanel(page)));
  else console.log(`info: ${name}: no sidebar text field to focus (${f})`);
  // Focus outside every panel.
  await page.evaluate(() => { document.activeElement?.blur?.(); window.splitManager.sidebar.shadowRoot.activeElement?.blur?.(); });
  check(t('state.keyPanel is null with the focus outside the panels'), await waitKeyPanel(page, null), String(await keyPanel(page)));
  check(t('no page errors'), errors.length === 0, errors.join(' | '));
  await browser.close();
}

(async () => {
  await run('chromium', chromium);
  await run('webkit', webkit);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver crashed - ' + (e.stack || e)); process.exit(2); });
