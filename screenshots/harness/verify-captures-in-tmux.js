// Verification driver: captures and marks live in tmux, so they survive a page
// refresh and are the same in every browser on the server.
//
//   1. A capture is a named tmux paste buffer (tmuxtogo-cap-w<N>-<ms>-<name>)
//      holding the pane's text, made by the server (no argv cap: a capture over
//      128 KiB is kept whole).
//   2. The clipboard panel never lists it; the Captures list does.
//   3. A mark set in the capture is in the tmux option @tmuxtogo-marks, and names
//      the capture by its buffer name.
//   4. Reload: the capture and its mark are listed again, read back from tmux,
//      and the mark is found in it.
//   5. A second browser (its own context) lists the same capture and mark; a
//      mark removed there is gone here.
//   6. Forgetting the capture deletes its tmux buffer and its mark, in both.
//
// Run exactly like run.sh does, with DRIVER=verify-captures-in-tmux.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8' });

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function until(fn, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    try { v = await fn(); } catch (e) { v = null; }
    if (v) return v;
    await sleep(250);
  }
  return v;
}

const mgr = (page, fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

const capBuffers = () => tmux('list-buffers', '-F', '#{buffer_name} #{buffer_size}').split('\n')
  .filter((l) => l.startsWith('tmuxtogo-cap-')).map((l) => { const [name, size] = l.split(' '); return { name, size: Number(size) }; });

async function open(ctx) {
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await until(() => mgr(page, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
  await sleep(1500);
  return page;
}

// What a page lists: captures (name, rows), the marks, and the clipboard's rows.
const state = (page) => mgr(page, (m) => ({
  caps: m.captures.map((r) => ({ name: r.bufferName, rows: r.rowCount, loaded: r._loaded, held: [...(r._markRows?.keys() || [])] })),
  marks: m.marks.marks.map((x) => ({ id: x.id, cap: x.cap, text: x.text })),
  listed: (m.sidebar?.captures || []).map((c) => c.id),
}));

async function main() {
  const browser = await chromium.launch();
  const mk = () => browser.newContext({
    viewport: { width: 1600, height: 1000 },
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  const ctxA = await mk();
  let a = await open(ctxA);

  // Work in the shell window of the scratch session (the dev windows run fake
  // programs that swallow keys).
  const shellId = tmux('display-message', '-p', '-t', 'scratch:0', '#{window_id}').trim();
  await mgr(a, (m, w) => m.goToWindow(w.id, w.session), { id: shellId, session: 'scratch' });
  await sleep(2000);
  // A line to find, and a wide, long output so the capture is over 128 KiB.
  tmux('send-keys', '-t', 'scratch:0', 'echo CAPMARK-ONE; yes "$(printf "w%.0s" $(seq 1 190))" | head -1500; echo CAPMARK-TWO', 'Enter');
  await sleep(2500);

  // ---- 1. a capture is a tmux buffer ---------------------------------------------
  await mgr(a, (m) => m.captureHere());
  const made = await until(() => capBuffers()[0]);
  check('a capture makes a tmuxtogo-cap- paste buffer in tmux', !!made, JSON.stringify(capBuffers()));
  const winId = shellId;
  check('…named for its window', made && made.name.startsWith(`tmuxtogo-cap-w${winId.slice(1)}-`), made && made.name);
  check('…over 128 KiB, kept whole (no argv cap)', made && made.size > 128 * 1024, made && String(made.size));
  const text = made ? tmux('show-buffer', '-b', made.name) : '';
  check('…holding the pane\'s text', text.includes('CAPMARK-ONE') && text.includes('CAPMARK-TWO'), text.slice(0, 80));
  const loaded = await until(async () => (await state(a)).caps.some((c) => c.loaded && c.rows > 100));
  check('the reader holds the copy', !!loaded, JSON.stringify((await state(a)).caps) + (await mgr(a, (m) => m.captures.map((r) => r._statusEl.textContent + '|' + r._loading + '|' + r._gone))));

  // ---- 3. a mark in it -----------------------------------------------------------
  const marked = await mgr(a, (m) => {
    const cap = m.captures.at(-1);
    const buf = cap.terminal.buffer.active;
    for (let y = 0; y < buf.length; y++) {
      if ((buf.getLine(y)?.translateToString(true) || '').trim() === 'CAPMARK-ONE') { cap._pointRow = y; break; }
    }
    cap.markHere();
    return m.marks.marks.map((x) => ({ id: x.id, cap: x.cap }));
  });
  check('a mark set in the capture names its buffer', marked.length === 1 && marked[0].cap === made.name, JSON.stringify(marked));
  const opt = await until(() => { try { return tmux('show-options', '-sqv', '@tmuxtogo-marks'); } catch (e) { return ''; } });
  check('…and is in the tmux option @tmuxtogo-marks', !!opt && opt.includes(marked[0].id) && opt.includes(made.name), opt);

  // ---- 2. the clipboard panel does not list it -----------------------------------
  await sleep(1500);
  const clip = await a.evaluate(() => {
    const sb = document.querySelector('tmuxtogo-sidebar');
    const rows = [...(sb?.shadowRoot?.querySelectorAll('.clipboard .brow') || [])].map((r) => r.textContent);
    return { rows };
  });
  check('the clipboard panel does not list the capture', !clip.rows.some((r) => r.includes('CAPMARK') || r.includes('www')), JSON.stringify(clip.rows).slice(0, 200));
  const listed = (await state(a)).listed;
  check('the Captures list does', listed.length === 1, JSON.stringify(listed));

  // ---- 4. reload -----------------------------------------------------------------
  await a.reload({ waitUntil: 'domcontentloaded' });
  await until(() => mgr(a, (m) => m.focusedUnit?.layout?.activeWindowId), 15000);
  const back = await until(async () => {
    const s = await state(a);
    return s.caps.length === 1 && s.caps[0].loaded && s.caps[0].held.length === 1 ? s : null;
  }, 20000);
  check('after a reload the capture is listed again, read back from tmux', !!back && back.caps[0].name === made.name && back.caps[0].rows > 100, JSON.stringify(back && back.caps));
  check('…with its mark found in it', !!back && back.marks.length === 1 && back.marks[0].id === marked[0].id && back.caps[0].held[0] === marked[0].id, JSON.stringify(back));
  check('…in the Captures list', !!back && back.listed.length === 1);
  check('…and no second buffer was made by the restore', capBuffers().length === 1, JSON.stringify(capBuffers()));
  await a.screenshot({ path: '/src/screenshots/out/captures-in-tmux.png' }).catch(() => {});

  // ---- 5. a second browser -------------------------------------------------------
  const ctxB = await mk();
  const b = await open(ctxB);
  const bs = await until(async () => {
    const s = await state(b);
    return s.caps.length === 1 && s.caps[0].loaded && s.caps[0].held.length === 1 ? s : null;
  }, 20000);
  check('a second browser lists the same capture and mark', !!bs && bs.caps[0].name === made.name && bs.marks[0]?.id === marked[0].id, JSON.stringify(bs));
  const bclip = await b.evaluate(() => [...(document.querySelector('tmuxtogo-sidebar')?.shadowRoot?.querySelectorAll('.clipboard .brow') || [])].map((r) => r.textContent));
  check('…and its clipboard panel does not list it', !bclip.some((r) => r.includes('CAPMARK')));

  // A new capture in A shows up in B, with a mark in B reaching A.
  await mgr(a, (m) => m.captureHere());
  const two = await until(async () => (await state(b)).caps.length === 2 ? true : null, 20000);
  check('a capture taken in one browser appears in the other', !!two, JSON.stringify(capBuffers()));
  const second = (await state(b)).caps.map((c) => c.name).find((n) => n !== made.name);
  await b.evaluate((name) => {
    const m = window.splitManager;
    const r = m.captures.find((x) => x.bufferName === name);
    if (r) m.deleteCapture(`cap:${r.id}`);
  }, second);
  const gone2 = await until(async () => (capBuffers().length === 1 && (await state(a)).caps.length === 1) ? true : null, 15000);
  check('forgetting a capture in one browser removes it from tmux and from the other', !!gone2, JSON.stringify(capBuffers()));

  // A mark removed in B is gone in A.
  await mgr(b, (m) => m.removeMark(m.marks.marks[0].id));
  const aNoMarks = await until(async () => (await state(a)).marks.length === 0 ? true : null, 10000);
  check('a mark removed in one browser is gone in the other', !!aNoMarks);
  const optGone = (() => { try { return tmux('show-options', '-sqv', '@tmuxtogo-marks').trim(); } catch (e) { return ''; } })();
  check('…and from the tmux option', optGone === '', optGone);

  // A mark added in A shows in B.
  await mgr(a, (m) => {
    const cap = m.captures.at(-1);
    cap._pointRow = 0;
    cap.markHere();
  });
  const bHas = await until(async () => (await state(b)).marks.length === 1 ? true : null, 10000);
  check('a mark set in one browser reaches the other', !!bHas);

  // ---- 6. forget ------------------------------------------------------------------
  await mgr(a, (m) => m.deleteCapture(`cap:${m.captures.at(-1).id}`));
  const bye = await until(() => capBuffers().length === 0 ? true : null, 8000);
  check('forgetting the capture deletes its tmux buffer', !!bye, JSON.stringify(capBuffers()));
  const byeMarks = await until(async () => (await state(a)).marks.length === 0 && (await state(b)).marks.length === 0 && (await state(b)).caps.length === 0 ? true : null, 15000);
  check('…its marks, and the capture in the other browser', !!byeMarks, JSON.stringify(await state(b)));
  await sleep(2500);
  check('…and nothing comes back', capBuffers().length === 0 && (await state(a)).caps.length === 0);

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
