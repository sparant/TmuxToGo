// Verification driver: a native host's pictures (host bridge feature `pasteImage`).
//
// A fake native host with hostInput; a raw-mode program in tmux (bracketed paste on) writes
// every byte it receives to a file. Each check reads what reached the program, what the page
// answered and what is on disk:
//
//   • hello lists the feature and the command;
//   • pasteImage uploads: the file holds exactly the bytes sent, the program receives its
//     path as one bracketed paste, and the answer carries the same text;
//   • draft: true uploads and answers the text, and nothing is typed;
//   • a large picture (7 MB) arrives whole;
//   • something that is not a picture is answered with the server's reason, nothing typed;
//   • a type the upload does not take (HEIC) is refused at once.
//
// BREAK=1 serves host-bridge.js with the command stubbed out: the driver must then fail.
// Needs TMUXTOGO_PASTE_DIR (run.sh sets it for this driver).
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const crypto = require('crypto');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const OUT = '/tmp/hpi-keys.bin';
const PROG = '/tmp/hpi-keyprint.py';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
function check(name, ok, detail = '') {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 240000).unref();
const tmux = (...a) => execFileSync('tmux', ['-S', SOCK, ...a], { encoding: 'utf8' });

fs.writeFileSync(PROG, `
import os, sys, tty
out = sys.argv[1]
tty.setraw(0)
os.write(1, b'\\x1b[?2004hPASTE ready\\r\\n')
open(out + '.ready', 'w').write('1')
while True:
    b = os.read(0, 4096)
    if not b:
        break
    with open(out, 'ab') as f:
        f.write(b)
`);

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWAvyQAAAABJRU5ErkJggg==', 'base64');
// The server sniffs the first bytes: a PNG header followed by noise is a large "photo".
const BIG = Buffer.concat([PNG, crypto.randomBytes(7 * 1024 * 1024)]);

const typed = () => (fs.existsSync(OUT) ? fs.readFileSync(OUT) : Buffer.alloc(0));
async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); }
  return fn();
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 390, height: 780 } });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/host-bridge.js', async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace("case 'pasteImage': {", "case 'pasteImage': return false;\n        case 'pasteImage-stubbed': {");
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(() => {
    window.__hostMsgs = [];
    window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
    window.__tmuxToGoHostInit = { v: 2, profile: { hostInput: true } };
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => check('no page error', false, e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  const hello = await until(() => page.evaluate(() => window.__hostMsgs.find((m) => m.type === 'hello') || null));
  check('hello lists the pasteImage feature and command', !!hello?.features?.includes('pasteImage') && !!hello?.commands?.includes('pasteImage'));

  tmux('new-window', '-d', '-t', 'dev', '-n', 'hpi', `python3 ${PROG} ${OUT}`);
  tmux('select-window', '-t', 'dev:hpi');
  await until(() => fs.existsSync(OUT + '.ready'));
  await sleep(1500);   // the page's view of the window settles
  fs.writeFileSync(OUT, '');

  let n = 0;
  const send = async (type, bytes, draft) => {
    const id = `d${++n}`;
    const taken = await page.evaluate((a) => window.tmuxToGoHost.command('pasteImage', a), { id, type, data: bytes.toString('base64'), draft });
    if (!taken) return { taken };
    const result = await until(() => page.evaluate((i) => window.__hostMsgs.find((m) => m.type === 'pasteImageResult' && m.id === i) || null, id), 60000);
    return { taken, result };
  };
  const fileOf = (text) => String(text || '').trim().replace(/\\(.)/g, '$1');
  const holds = (path, bytes) => fs.existsSync(path) && fs.readFileSync(path).equals(bytes);

  const a = await send('image/png', PNG, false);
  check('a picture is taken and answered ok', a.taken === true && a.result?.ok === true, JSON.stringify(a.result));
  check('the file on the server holds the bytes sent', holds(fileOf(a.result?.text), PNG), fileOf(a.result?.text));
  const want = `\x1b[200~${a.result?.text}\x1b[201~`;
  const got = await until(() => typed().toString() === want, 5000);
  check('the program receives the path as one bracketed paste', got, JSON.stringify(typed().toString()));

  fs.writeFileSync(OUT, '');
  const b = await send('image/png', PNG, true);
  check('a draft picture is answered with its path', b.result?.ok === true && holds(fileOf(b.result?.text), PNG), JSON.stringify(b.result));
  await sleep(800);
  check('a draft picture types nothing', typed().length === 0, JSON.stringify(typed().toString()));

  const c = await send('image/png', BIG, true);
  check('a 7 MB picture arrives whole', c.result?.ok === true && holds(fileOf(c.result?.text), BIG), JSON.stringify(c.result)?.slice(0, 200));

  const d = await send('image/png', Buffer.from('not a picture at all, just words'), false);
  check('what is not a picture is answered with the reason', d.result?.ok === false && /not a PNG/.test(d.result?.error || ''), JSON.stringify(d.result));
  await sleep(500);
  check('and nothing is typed', typed().length === 0, JSON.stringify(typed().toString()));

  const e = await send('image/heic', PNG, false);
  check('a type the upload does not take is refused', e.taken === false);

  await browser.close();
  console.log(fails ? `${fails} FAILED` : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
