// Verification driver (item 102 R5, plan-view-description 6b.9 (a)): the toolbar's tray of tools
// follows the app's view (feature viewToolsTray), in Chromium and WebKit.
//   • hello lists viewToolsTray;
//   • AN OLDER APP (a view without toolsTray): the tools button folds and shows the tray itself, no intent;
//   • a view with toolsTray:true puts the tray out, and the same view again changes nothing;
//   • the tray's own close (the fold button) posts { intent: 'toolsTray', open: false, rev } and the
//     tray stays out until the next view says toolsTray:false; the button then posts open:true.
// BREAK=nogate serves host-bridge.js that never installs the gate (the intents must fail).
const { chromium, webkit } = require('playwright');
const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); }
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 300000).unref();
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const FULL = { toolbar: 'full', hostControls: [], insets: Z, hostInput: true, sidebar: 'floating' };
const PANELS = ['windows', 'clipboard', 'marks', 'pinned', 'expose', 'workQueue', 'lastUsed'];
const panels = () => Object.fromEntries(PANELS.map((id) => [id, { shown: false }]));
const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const intents = (page) => page.evaluate(() => (window.__hostMsgs || []).filter((m) => m.type === 'intent'));
const open = (page) => page.evaluate(() => !!window.splitManager.toolbar.toolsOpen);
const until = async (page, want, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await open(page)) === want) return true; await sleep(100); } return false; };
const view = (page, v) => page.evaluate((v) => window.tmuxToGoHost.view(v), v);
const fold = (page) => page.locator('button.fold').first().click();

async function run(name, type) {
  const browser = await type.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 }, httpCredentials: { username: 'wt', password: 'wt' } });
  if (process.env.BREAK === 'nogate') await ctx.route('**/js/host-bridge.js', async (route) => {
    const res = await route.fetch(); const text = await res.text();
    if (!text.includes('installGate(gate, m, panels);')) throw new Error('BREAK anchor missing');
    await route.fulfill({ response: res, body: text.replace('installGate(gate, m, panels);', '') });
  });
  await ctx.addInitScript(fakeHost, FULL);
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout && window.__hostMsgs?.some((m) => m.type === 'hello'), null, { timeout: 20000 });
  await sleep(1500);
  const t = (s) => `${name}: ${s}`;
  const hello = await page.evaluate(() => window.__hostMsgs.find((m) => m.type === 'hello'));
  check(t('hello lists viewToolsTray'), !!hello?.features?.includes('viewToolsTray'));
  // An older app.
  check(t('older app: a view without toolsTray applies'), (await view(page, { rev: 1, panels: panels() })) === true);
  await fold(page);
  check(t('older app: the fold button puts the tray out itself'), await until(page, true));
  await fold(page);
  check(t('older app: and folds it away again, with no intent'), (await until(page, false)) && (await intents(page)).length === 0);
  // A view that carries it.
  await view(page, { rev: 2, panels: panels(), toolsTray: true });
  check(t('toolsTray:true puts the tray out'), await until(page, true));
  await view(page, { rev: 2, panels: panels(), toolsTray: true });
  await sleep(300);
  check(t('the same view again leaves it out'), await open(page));
  await fold(page);
  await sleep(600);
  const i1 = (await intents(page)).at(-1);
  check(t('the tray\'s own close is a toolsTray intent'), i1?.intent === 'toolsTray' && i1.open === false && i1.rev === 2, JSON.stringify(i1));
  check(t('and the tray stays out until the view says so'), await open(page));
  await view(page, { rev: 3, panels: panels(), toolsTray: false });
  check(t('toolsTray:false folds it'), await until(page, false));
  await fold(page);
  await sleep(600);
  const i2 = (await intents(page)).at(-1);
  check(t('the button on a folded tray is an open intent, and nothing opens'), i2?.intent === 'toolsTray' && i2.open === true && i2.rev === 3 && !(await open(page)), JSON.stringify(i2));
  check(t('no page error'), errors.length === 0, errors.join(' | '));
  await ctx.close(); await browser.close();
}
(async () => {
  try { await run('chromium', chromium); await run('webkit', webkit); } catch (e) { check('driver ran to the end', false, String(e && e.stack || e)); }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
