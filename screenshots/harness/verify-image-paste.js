// Image paste, end to end (run-image-paste.sh boots everything): a clipboard
// image pasted in the browser becomes [Image #N] in a real Claude Code prompt in
// a real tmux pane. See webtty/pasteimage.go for why this is a path paste.
//
//   1. Ctrl+V with an image on the clipboard  -> [Image #1]; the file is in /share
//   2. the browser's own paste event (Edit ▸ Paste) with an image -> [Image #2]
//   3. dropping an image file on the terminal -> [Image #3]
//   4. Ctrl+V with TEXT still pastes the text
//   5. without @ttg_path_map the pane gets the tmux host's path, which this
//      "container" cannot open -> stays text (why the pane option exists)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/ttg-img.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });
const prompt = () => tmux('capture-pane', '-p', '-t', 'img:claude').split('\n').filter((l) => l.startsWith('❯')).join(' | ');
const pasted = () => (fs.existsSync('/share/.tmuxtogo-paste') ? fs.readdirSync('/share/.tmuxtogo-paste') : []).filter((f) => f.startsWith('paste-'));

let fails = 0;
function check(name, ok, detail = '') {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(fn, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(200); }
  return fn();
}

// A small PNG made by the page itself, so the clipboard holds a real image.
const makePng = () => new Promise((res) => {
  const c = document.createElement('canvas'); c.width = 60; c.height = 40;
  const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 60, 40);
  c.toBlob(res, 'image/png');
});

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:8090' });
  const page = await ctx.newPage();
  page.on('dialog', (d) => { console.log('DIALOG', d.message()); d.dismiss(); });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => { if (/paste|clipboard|image/i.test(m.text())) console.log('CONSOLE', m.text()); });
  page.on('request', (r) => { if (r.url().includes('paste/image')) console.log('REQUEST', r.method(), r.url()); });
  await page.goto(URL.replace('://', '://wt:wt@'));
  await page.waitForSelector('.xterm-helper-textarea', { timeout: 15000 });
  await sleep(2500);
  const focusTerm = async () => { await page.focus('.xterm-helper-textarea'); await sleep(300); };


  // 1. Ctrl+V with an image on the clipboard.
  await page.evaluate(async (mk) => {
    const blob = await eval(mk)();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }, `(${makePng})`);
  console.log('clipboard types:', JSON.stringify(await page.evaluate(async () => (await navigator.clipboard.read()).map((i) => i.types))));
  await focusTerm();
  await page.keyboard.press('Control+v');
  check('Ctrl+V with a clipboard image becomes [Image #1] in Claude Code',
    await waitFor(() => prompt().includes('[Image #1]')), prompt());
  const files = pasted();
  check('the image was written to the shared directory', files.length === 1, files.join(','));

  // 2. The browser's own paste event carrying an image file (Edit ▸ Paste).
  await page.evaluate(async (mk) => {
    const blob = await eval(mk)();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
    document.querySelector('.xterm-helper-textarea').dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, `(${makePng})`);
  check('a native paste event with an image becomes [Image #2]',
    await waitFor(() => prompt().includes('[Image #2]')), prompt());

  // 3. Dropping an image file on the terminal.
  await page.evaluate(async (mk) => {
    const blob = await eval(mk)();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'drop.png', { type: 'image/png' }));
    const el = document.querySelector('.xterm-screen');
    for (const type of ['dragenter', 'dragover', 'drop']) {
      el.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    }
  }, `(${makePng})`);
  check('dropping an image on the terminal becomes [Image #3]',
    await waitFor(() => prompt().includes('[Image #3]')), prompt());

  // 4. Text still pastes as text.
  await page.evaluate(() => navigator.clipboard.writeText(' plain words'));
  await focusTerm();
  await page.keyboard.press('Control+v');
  check('Ctrl+V with text still pastes the text', await waitFor(() => prompt().includes('plain words')), prompt());

  // 5. Without the pane's @ttg_path_map: the host path, which this pane cannot open.
  tmux('send-keys', '-t', 'img:claude', 'C-u');
  await sleep(300);
  tmux('set', '-p', '-u', '-t', 'img:claude', '@ttg_path_map');
  await page.evaluate(async (mk) => {
    const blob = await eval(mk)();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  }, `(${makePng})`);
  await focusTerm();
  await page.keyboard.press('Control+v');
  check('without @ttg_path_map the pane is given the tmux host path (and Claude keeps it as text)',
    await waitFor(() => prompt().includes('/hostproj/.tmuxtogo-paste/paste-')), prompt());

  await page.screenshot({ path: '/src/screenshots/verify-image-paste.png' });
  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
