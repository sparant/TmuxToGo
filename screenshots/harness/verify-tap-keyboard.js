// Verification driver: a tap raises the host's keyboard (resources/js/tap-keyboard.js;
// hello feature tapKeyboard, profile tapKeyboard, message { type: 'raiseKeyboard' }).
//
// A fake native host (window.webkit.messageHandlers.tmuxToGoHost recording every message) at
// phone size with real touch taps on the terminal:
//   - hello lists the feature tapKeyboard and the applied profile carries tapKeyboard;
//   - a shell pane: a tap posts raiseKeyboard (one per tap);
//   - after the shell prints \e[?1000h (a program asked for mouse): a tap posts nothing;
//     after \e[?1000l it posts again;
//   - tmux `mouse on` with a plain shell (xterm now tracks the mouse, the program did not
//     ask): a tap still posts;
//   - a drag over the terminal posts nothing, and a tap on the page's own button posts nothing;
//   - without the profile flag no tap posts anything.
// Run exactly like run.sh does, with DRIVER=verify-tap-keyboard.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

const fakeHost = ({ tapKeyboard }) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  window.__tmuxToGoHostInit = { v: 2, profile: { toolbar: 'recents', tapKeyboard } };
};
const msgs = (page) => page.evaluate(() => window.__hostMsgs || []);
const raises = async (page) => (await msgs(page)).filter((m) => m.type === 'raiseKeyboard').length;
const termBox = (page) => page.evaluate(() => { const r = window.splitManager.focusedView.terminal.element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 3 }; });
const mouseFlag = (page) => page.evaluate(() => window.splitManager.focusedView.layout?.activePaneMouse === true);

async function untilFlag(page, want) {
  for (let i = 0; i < 60; i++) { if ((await mouseFlag(page)) === want) return true; await sleep(100); }
  return false;
}
// A tap; returns how many raiseKeyboard messages it posted.
async function tapAndCount(page) {
  const before = await raises(page);
  const b = await termBox(page);
  await page.touchscreen.tap(b.x, b.y);
  await sleep(500);
  return (await raises(page)) - before;
}
async function newPage(browser, arg, errors) {
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' },
    viewport: { width: 390, height: 664 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  });
  await ctx.addInitScript(fakeHost, arg);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}
// A tap while the program tracks the mouse types mouse reports (\e[M...) into the shell's
// line, so C-c first: the command runs from a clean prompt, not behind that junk.
const send = (text) => { tmux('send-keys', '-t', 'dev:tapkb', 'C-c'); tmux('send-keys', '-t', 'dev:tapkb', text, 'Enter'); };

async function flagged(browser, errors) {
  const { ctx, page } = await newPage(browser, { tapKeyboard: true }, errors);
  const h = (await msgs(page)).find((m) => m.type === 'hello');
  check('hello lists the feature tapKeyboard', !!h?.features?.includes('tapKeyboard'), JSON.stringify(h?.features));
  check('the applied profile carries tapKeyboard: true', h?.profile?.tapKeyboard === true, JSON.stringify(h?.profile));
  check('no raiseKeyboard before any tap', (await raises(page)) === 0);
  tmux('select-window', '-t', 'dev:tapkb');
  check('a shell pane asks for no mouse', await untilFlag(page, false));
  check('a tap in a shell posts raiseKeyboard once', (await tapAndCount(page)) === 1);
  check('a second tap posts again', (await tapAndCount(page)) === 1);

  send("printf '\\033[?1000h'");
  check('after the program asks for mouse the pane flag is set', await untilFlag(page, true));
  check('a tap in a mouse-requesting program posts nothing', (await tapAndCount(page)) === 0);
  send("printf '\\033[?1000l'");
  check('after the program lets go the flag clears', await untilFlag(page, false));
  check('a tap posts again', (await tapAndCount(page)) === 1);

  tmux('set-option', '-g', 'mouse', 'on');
  await sleep(1500);
  const tracking = await page.evaluate(() => window.splitManager.focusedView.terminal.modes.mouseTrackingMode);
  check('tmux mouse on: xterm tracks the mouse but the pane program did not ask', tracking !== 'none' && (await mouseFlag(page)) === false, tracking);
  check('a tap in a shell under tmux mouse on still posts', (await tapAndCount(page)) === 1);
  tmux('set-option', '-gu', 'mouse');

  const n = await raises(page);
  const b = await termBox(page);
  const cdp = await ctx.newCDPSession(page);
  const t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await t('touchStart', [{ x: b.x, y: b.y }]);
  for (let i = 1; i <= 6; i++) { await t('touchMove', [{ x: b.x, y: b.y - i * 12 }]); await sleep(20); }
  await t('touchEnd', []);
  await sleep(500);
  check('a drag over the terminal posts nothing', (await raises(page)) === n);

  await page.touchscreen.tap(195, 20);   // the top of the page: not the terminal
  await sleep(400);
  const top = await page.evaluate(() => { const e = document.elementFromPoint(195, 20); return !!e && !e.closest('.xterm'); });
  check('a tap off the terminal posts nothing', !top || (await raises(page)) === n, `offTerminal=${top}`);
  await ctx.close();
}

async function unflagged(browser, errors) {
  const { ctx, page } = await newPage(browser, { tapKeyboard: false }, errors);
  const h = (await msgs(page)).find((m) => m.type === 'hello');
  check('without the flag the profile says tapKeyboard: false', h?.profile?.tapKeyboard === false, JSON.stringify(h?.profile));
  tmux('select-window', '-t', 'dev:tapkb');
  await untilFlag(page, false);
  check('without the flag a tap in a shell posts nothing', (await tapAndCount(page)) === 0);
  await ctx.close();
}

(async () => {
  tmux('new-window', '-d', '-t', 'dev', '-n', 'tapkb', 'bash');
  await sleep(600);
  const browser = await chromium.launch();
  const errors = [];
  try {
    await flagged(browser, errors);
    await unflagged(browser, errors);
  } finally {
    try { tmux('kill-window', '-t', 'dev:tapkb'); } catch (e) { /* gone */ }
    try { tmux('set-option', '-gu', 'mouse'); } catch (e) { /* unset */ }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
