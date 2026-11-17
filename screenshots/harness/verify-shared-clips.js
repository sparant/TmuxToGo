// Verification driver for SHARED clips: the copy buffers are tmux's paste
// buffers, so two browsers on one tmux server see one list, and so does tmux.
//
//   1. A copy in browser A becomes a tmux buffer, and shows up in browser B —
//      without moving B's focus (B's ⌘V must not change under it).
//   2. A buffer made in tmux itself (set-buffer) shows up in both browsers.
//   3. A tmux copy that also arrives over OSC 52 (load-buffer -w) is ONE buffer,
//      not two: the browser's write finds the yank's own buffer.
//   4. × in B deletes the tmux buffer, and A's row goes too.
//   5. A copy after a paste reuses the slot: the old buffer is replaced, the
//      count of tmux buffers does not grow.
//   6. A reload rebuilds the list from tmux.
//   7. A clip over 100 KB stays local to its tab (one argv element must stay
//      under Linux's 128 KiB) and is not written to tmux.
//
// Run exactly like run.sh does, with DRIVER=verify-shared-clips.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// tmux's buffers as {name: text}, newest first.
function tmuxBuffers() {
  const out = tmux('list-buffers', '-F', '#{buffer_name}').split('\n').filter(Boolean);
  // A buffer can be deleted between the list and the read (that is what a
  // replace does): skip it.
  const bufs = [];
  for (const n of out) { try { bufs.push({ name: n, text: tmux('show-buffer', '-b', n) }); } catch (e) {} }
  return bufs;
}

// The clip store, through the same module instance the page uses.
const store = (page, fn, arg) => page.evaluate(async ([f, a]) => {
  const m = await import('/js/copy-buffer-store.js');
  return eval(f)(m.copyBuffers, a);
}, [fn.toString(), arg]);
const texts = (page) => store(page, (c) => c.entries.map((e) => e.text));
const focusedText = (page) => store(page, (c) => c.focused?.text ?? null);

async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(150);
  }
}

async function open(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1200, height: 800 },
    httpCredentials: { username: 'wt', password: 'wt' },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
  await sleep(1500);
  return page;
}

async function main() {
  for (const b of tmuxBuffers()) tmux('delete-buffer', '-b', b.name);
  const browser = await chromium.launch();
  const A = await open(browser);
  const B = await open(browser);
  const bFocusBefore = await store(B, (c) => c.focusId);

  // ---- 1. A's copy reaches tmux and B ----------------------------------------
  await store(A, (c) => { c.copy('clip-from-A'); });
  const inTmux = await waitFor(() => tmuxBuffers().some((b) => b.text === 'clip-from-A'));
  check('a copy in browser A becomes a tmux paste buffer', !!inTmux, JSON.stringify(tmuxBuffers()));
  const inB = await waitFor(async () => (await texts(B)).includes('clip-from-A'));
  check('…and shows up in browser B', !!inB, JSON.stringify(await texts(B)));
  check('…without moving B\'s focus', (await store(B, (c) => c.focusId)) === bFocusBefore);

  // ---- 2. a buffer made in tmux ------------------------------------------------
  tmux('set-buffer', '--', 'clip-from-tmux');
  const both = await waitFor(async () => (await texts(A)).includes('clip-from-tmux') && (await texts(B)).includes('clip-from-tmux'));
  check('a buffer made in tmux shows up in both browsers', !!both,
    JSON.stringify({ A: await texts(A), B: await texts(B) }));
  const order = await texts(B);
  check('newest first, as tmux lists them',
    order.indexOf('clip-from-tmux') < order.indexOf('clip-from-A'), JSON.stringify(order));

  // ---- 3. a tmux copy heard over OSC 52 is one buffer --------------------------
  tmux('send-keys', '-t', 'dev', `printf %s yank-once | tmux -S ${SOCK} load-buffer -w -`, 'Enter');
  await waitFor(async () => (await texts(A)).includes('yank-once'), 5000);
  await sleep(1500);
  const yanks = tmuxBuffers().filter((b) => b.text === 'yank-once').length;
  check('a tmux copy that also arrives over OSC 52 is ONE tmux buffer', yanks === 1, `count ${yanks}`);
  const aYanks = (await texts(A)).filter((t) => t === 'yank-once').length;
  check('…and one row', aYanks === 1, JSON.stringify(await texts(A)));

  // ---- 4. × in B deletes it everywhere -----------------------------------------
  await store(B, (c) => { const e = c.entries.find((x) => x.text === 'clip-from-tmux'); if (e) c.remove(e.id); });
  const goneTmux = await waitFor(() => !tmuxBuffers().some((b) => b.text === 'clip-from-tmux'));
  check('× in browser B deletes the tmux buffer', !!goneTmux);
  const goneA = await waitFor(async () => !(await texts(A)).includes('clip-from-tmux'));
  check('…and browser A\'s row goes too', !!goneA, JSON.stringify(await texts(A)));

  // ---- 5. a copy after a paste reuses the slot ---------------------------------
  await store(A, (c) => { const e = c.entries.find((x) => x.text === 'clip-from-A'); c.focus(e.id); c.pasted('clip-from-A'); });
  const countBefore = tmuxBuffers().length;
  await store(A, (c) => { c.copy('replaces-A'); });
  const replaced = await waitFor(() => {
    const t = tmuxBuffers().map((b) => b.text);
    return t.includes('replaces-A') && !t.includes('clip-from-A');
  });
  check('a copy after a paste replaces the pasted buffer in tmux', !!replaced, JSON.stringify(tmuxBuffers()));
  check('…so the tmux list does not grow', tmuxBuffers().length === countBefore, `${countBefore} -> ${tmuxBuffers().length}`);
  const bSees = await waitFor(async () => {
    const t = await texts(B);
    return t.includes('replaces-A') && !t.includes('clip-from-A');
  });
  check('…and browser B sees the replacement', !!bSees, JSON.stringify(await texts(B)));

  // ---- 6. a reload rebuilds from tmux ------------------------------------------
  await B.evaluate(() => sessionStorage.clear());
  await B.reload({ waitUntil: 'domcontentloaded' });
  await B.waitForFunction(() => window.splitManager?.focusedUnit?.layout, null, { timeout: 15000 });
  const rebuilt = await waitFor(async () => {
    const t = await texts(B);
    return t.includes('replaces-A') && t.includes('yank-once');
  }, 6000);
  check('a fresh tab (nothing saved) gets the list from tmux', !!rebuilt, JSON.stringify(await texts(B)));

  // ---- 7. a big clip stays local ----------------------------------------------
  const big = 'x'.repeat(120 * 1024);
  await store(A, (c, s) => { c.copy(s); }, big);
  await sleep(1500);
  check('a clip over 100 KB is not written to tmux', !tmuxBuffers().some((b) => b.text.length >= 120 * 1024));
  check('…but stays in its own tab', (await focusedText(A))?.length === big.length);

  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
}

main().catch((e) => { console.error('DRIVER CRASH', e); process.exit(2); });
