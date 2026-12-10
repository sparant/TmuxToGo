// Verification driver (worklist 128): the Clipboard's clip rows take a finger as the windows
// and Captures rows do — a tap selects AND copies at once, touch-and-hold previews the clip in
// a card that does not cover the rows (the card over the focused pane, no hint under the row),
// sliding while held previews each clip the finger passes, lifting a scrub ends the preview and
// copies nothing. A mouse is unchanged: pointing previews, a click copies (checked last).
// Run exactly like run.sh does, with DRIVER=verify-clips-hold.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const tmux = (...a) => execFileSync('tmux', ['-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' });

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const fingerInit = () => {
  window.__fing = null;
  const deep = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) { const i = el.shadowRoot.elementFromPoint(x, y); if (!i || i === el) break; el = i; }
    return el;
  };
  const mk = (type, x, y, ended, target) => {
    const t = { identifier: 91, clientX: x, clientY: y, pageX: x, pageY: y, target };
    const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
    Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
    Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
    Object.defineProperty(ev, 'changedTouches', { value: [t] });
    return ev;
  };
  // The finger's pointer events carry its position: the press rules (tile-grid-view.js
  // TapItems, item 233) read Pointer Events.
  const ptr = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerType: 'touch', pointerId: 91, isPrimary: true, clientX: x, clientY: y }));
  window.__down = (x, y) => { const el = deep(x, y); window.__fing = { el }; ptr(el, 'pointerdown', x, y); el.dispatchEvent(mk('touchstart', x, y, false, el)); };
  window.__move = (x, y) => { const el = window.__fing.el; ptr(el, 'pointermove', x, y); const ev = mk('touchmove', x, y, false, el); el.dispatchEvent(ev); return ev.defaultPrevented; };
  window.__up = (x, y) => {
    const el = window.__fing.el;
    ptr(el, 'pointerup', x, y);
    const ev = mk('touchend', x, y, true, el);
    el.dispatchEvent(ev);
    window.__fing = null;
    return ev.defaultPrevented;
  };
};

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({
    httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 390, height: 800 }, hasTouch: true,
  });
  await ctx.addInitScript(fingerInit);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);
  for (const n of tmux('list-buffers', '-F', '#{buffer_name}').split('\n').filter(Boolean)) tmux('delete-buffer', '-b', n);
  for (const [i, t] of ['clip-one alpha', 'clip-two bravo', 'clip-three charlie'].entries()) tmux('set-buffer', '-b', `ttg-clip-0${i + 1}`, '--', t);
  await sleep(1500);
  const sb = (fn, arg) => page.evaluate(([f, a]) => { const n = window.splitManager.sidebar; return eval(f)(n, n.shadowRoot, a); }, [fn.toString(), arg]);
  await sb((n) => { n.collapsed = false; });
  await sleep(1200);
  const rowsOf = () => sb((n, rr) => [...rr.querySelectorAll('.buf[data-buf]')].filter((el) => /clip-(one|two|three)/.test(el.textContent)).map((el, i, all) => {
    if (i === 0) all[1].scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { id: el.dataset.buf, text: el.textContent, x: Math.round(r.left + Math.min(60, r.width / 2)), y: Math.round(r.top + r.height / 2) };
  }));
  const rows = (await rowsOf()).filter((r) => /clip-(one|two|three)/.test(r.text));
  check(`setup: three clip rows listed (${rows.length})`, rows.length === 3, JSON.stringify(rows.map((r) => r.id)));
  if (rows.length < 3) { await browser.close(); process.exit(1); }
  const focusOf = () => sb((n, rr) => rr.querySelector('.buf.focused[data-buf]')?.dataset.buf || '');
  const down = (p) => page.evaluate(({ x, y }) => window.__down(x, y), p);
  const up = (p) => page.evaluate(({ x, y }) => window.__up(x, y), p);
  const move = (p) => page.evaluate(({ x, y }) => window.__move(x, y), p);
  const stt = async () => { const s = await page.evaluate(() => {
    const m = window.splitManager; const rr = m.sidebar.shadowRoot;
    const tip = rr.querySelector('.ttg-tip');
    const card = m._bufPreview?.el;
    const cr = card?.isConnected ? card.getBoundingClientRect() : null;
    const hit = cr ? [...rr.querySelectorAll('.buf[data-buf]')].map((e) => e.getBoundingClientRect())
      .filter((b) => b.width && cr.left < b.right && cr.right > b.left && cr.top < b.bottom && cr.bottom > b.top).length : 0;
    const ar = rr.querySelector('.buf.armed')?.getBoundingClientRect();
    const cov = (b) => cr && b && cr.left < b.right && cr.right > b.left && cr.top < b.bottom && cr.bottom > b.top;
    return { armedCovered: !!cov(ar), cardH: cr && Math.round(cr.height), vh: innerHeight, cr: cr && [cr.left, cr.top, cr.width, cr.height], armed: [...rr.querySelectorAll('.armed')].map((e) => e.dataset.buf || ''), card: m._bufPreview?.id || '', overlap: hit, tip: !!tip?.classList.contains('show') };
  }); s.focus = await focusOf(); return s; };

  const [r1, r2, r3] = rows;
  // Tap: selects and copies at once.
  await down(r1); await sleep(80); await up(r1); await sleep(800);
  let s = await stt();
  check('a tap copies the clip at once (focused), nothing armed', s.focus === r1.id && !s.armed.length && !s.card, JSON.stringify(s));

  // Hold: previews, card clear of the rows, no hint under the row.
  await down(r2); await sleep(700);
  s = await stt();
  check('a touch-and-hold previews the clip (armed + card)', s.armed[0] === r2.id && s.card === r2.id, JSON.stringify(s));
  check('the card leaves the held row and the rows on its side uncovered (a block in the other half)', !s.armedCovered && s.cardH <= s.vh * 0.45 && s.overlap < 3, JSON.stringify(s));
  check('no hint card under the row', !s.tip, JSON.stringify(s));
  await page.screenshot({ path: '/tmp/clips-hold.png' }).catch(() => {});
  let prevented = true;
  for (const t of [r3, r1]) {
    for (let i = 1; i <= 4; i++) { prevented = (await move({ x: t.x, y: t.y + (i < 4 ? 8 - i : 0) })) && prevented; await sleep(30); }
    await sleep(300);
    s = await stt();
    check(`sliding onto ${t.id} previews it, card clear of rows`, s.armed.length === 1 && s.armed[0] === t.id && s.card === t.id && !s.armedCovered && !s.tip, JSON.stringify(s));
  }
  check('the held finger\'s moves are cancelled (no panning)', prevented);
  const before = (await stt()).focus;
  await up(r1); await sleep(500);
  s = await stt();
  check('lifting ends the preview and copies nothing', !s.armed.length && !s.card && s.focus === before, JSON.stringify({ before, ...s }));

  // Mouse unchanged: pointing previews, click copies.
  const m3 = (await rowsOf()).filter((r) => /clip-three/.test(r.text))[0];
  await page.mouse.move(m3.x, m3.y - 3); await page.mouse.move(m3.x, m3.y); await sleep(1200);
  s = await stt();
  check('a mouse pointing at a clip still previews it', s.card === m3.id, JSON.stringify(s));
  await page.mouse.click(m3.x, m3.y); await sleep(600);
  s = await stt();
  check('a mouse click still copies it', s.focus === m3.id, JSON.stringify(s));

  await browser.close();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
main().catch((e) => { console.log('FAIL  driver error', e.message); process.exit(2); });
