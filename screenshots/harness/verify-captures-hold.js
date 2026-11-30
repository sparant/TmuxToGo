// Verification driver: the Captures panel's rows (captures and marks, in the windows
// sidebar) take a finger as the windows rows do — tap selects, touch-and-hold previews,
// sliding while held previews each row the finger passes, lifting ends the preview and
// selects nothing (tap-arm.js selectOnTap, tap-hover.js selectsOnTap, hold-scrub.js).
// A mouse is unchanged: pointing previews, a click keeps (checked last).
// Run exactly like run.sh does, with DRIVER=verify-captures-hold.js.
const { chromium } = require('playwright');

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
    httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 700, height: 900 }, hasTouch: true,
  });
  await ctx.addInitScript(fingerInit);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4500);
  const ev = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
  const sb = (fn, arg) => page.evaluate(([f, a]) => { const n = window.splitManager.sidebar; return eval(f)(n, n.shadowRoot, a); }, [fn.toString(), arg]);

  // Marks: one line in each of three windows; plus a reader's capture of the last.
  const wins = await ev((m) => (m.focusedUnit.layout.allWindows || m.focusedUnit.layout.windows).slice(0, 3).map((w) => ({ id: w.id, session: w.session })));
  for (const w of wins) {
    await ev((m, a) => m.goToWindow(a.id, a.session), w);
    await sleep(1500);
    const n0 = await ev((m) => m.marks.marks.length);
    await ev((m) => m.markHere());
    for (let i = 0; i < 20 && (await ev((m) => m.marks.marks.length)) <= n0; i++) await sleep(200);
  }
  await ev((m) => m.openReader());
  await sleep(2500);
  await sb((n) => { n.collapsed = false; });
  await sleep(1200);
  const rowsOf = () => sb((n, rr) => [...rr.querySelectorAll('.buf[data-mark]')].map((el) => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.mark, x: Math.round(r.left + Math.min(60, r.width / 2)), y: Math.round(r.top + r.height / 2) };
  }));
  // A hold near the list's edge scrolls it under the finger (by design, hold-scrub.js), so
  // put the rows being scrubbed in the middle of the list, well clear of both edge zones.
  await sb((n, rr) => { rr.querySelectorAll('.buf[data-mark]')[1]?.scrollIntoView({ block: 'center' }); });
  await sleep(500);
  const rows = await rowsOf();
  check(`setup: Captures lists at least 3 rows (${rows.length})`, rows.length >= 3, JSON.stringify(rows.map((r) => r.id)));
  const hasCap = rows.some((r) => r.id.startsWith('cap:'));
  check('setup: one of them is a capture', hasCap);
  const st = () => sb((n, rr) => ({
    armed: [...rr.querySelectorAll('.armed')].map((e) => e.dataset.mark || ''),
    preview: n.previewMarkId || '',
    cursor: n._copy?.markCursor || '',
  }));
  const down = (p) => page.evaluate(({ x, y }) => window.__down(x, y), p);
  const up = (p) => page.evaluate(({ x, y }) => window.__up(x, y), p);
  const move = (p) => page.evaluate(({ x, y }) => window.__move(x, y), p);

  // Tap selects at once (no arm first).
  const [r1, r2, r3] = rows;
  await down(r1); await sleep(80); await up(r1); await sleep(700);
  let s = await st();
  check('a tap on a row selects it at once', s.cursor === r1.id && !s.armed.length, JSON.stringify(s));

  // Hold previews.
  await down(r2); await sleep(700);
  s = await st();
  check('a touch-and-hold previews the row (armed + previewing)', s.armed[0] === r2.id && s.preview === r2.id, JSON.stringify(s));
  // Slide across the others.
  let prevented = true;
  for (const want of [r3, r1]) {
    // Re-measure: arming a row can scroll the list or resize rows, so the first
    // measurement is stale by now.
    const t = (await rowsOf()).find((r) => r.id === want.id) || want;
    for (let i = 1; i <= 4; i++) { prevented = (await move({ x: t.x, y: t.y + (i < 4 ? 8 - i : 0) })) && prevented; await sleep(30); }
    await sleep(300);
    s = await st();
    check(`sliding onto ${t.id} previews it`, s.armed.length === 1 && s.armed[0] === t.id && s.preview === t.id, JSON.stringify(s));
  }
  check('the held finger\'s moves are cancelled (no panning)', prevented);
  const before = (await st()).cursor;
  await up(r1); await sleep(500);
  s = await st();
  check('lifting ends the preview and selects nothing', !s.armed.length && s.preview === '' && s.cursor === before, JSON.stringify({ before, ...s }));

  // Mouse unchanged: pointing previews, click keeps.
  const m3 = (await rowsOf())[2];
  await page.mouse.move(m3.x, m3.y); await sleep(900);
  s = await st();
  check('a mouse pointing at a row still previews it', s.preview === m3.id, JSON.stringify(s));
  await page.mouse.click(m3.x, m3.y); await sleep(500);
  s = await st();
  check('a mouse click still keeps it', s.cursor === m3.id, JSON.stringify(s));

  await browser.close();
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}
main().catch((e) => { console.log('FAIL  driver error', e.message); process.exit(2); });
