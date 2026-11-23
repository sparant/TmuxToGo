// Verification driver: what moving to xterm 6 could have changed, held to how it
// was under xterm 5. Chromium (real touches over CDP) and WebKit (synthetic
// touch events, as verify-grip-webkit.js builds them).
//
//   1. The terminal's padding is the theme's colour, not xterm 6's black viewport.
//   2. A wheel that goes to a program without the mouse sends one arrow per row
//      it travelled (xterm 5's count), not xterm 6's one arrow per event.
//   3. The reader scrolls under a one-finger drag (xterm 6 has no touch
//      scrolling of its own), content following the finger, and stops at the top.
//   4. The reader's scrollbar is shown while there is history to scroll.
//
// Run exactly like run.sh does, with DRIVER=verify-xterm6.js.
const pw = require('playwright');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
let page, cdp, engine;
let bad = 0, total = 0;
const errors = [];
const check = (n, ok, d = '') => { total++; if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'}  [${engine}] ${n}${d ? ' — ' + d : ''}`); };
const mgr = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);
const unit = (fn, arg) => mgr((m, [f, a]) => eval(f)(m.focusedUnit, a), [fn.toString(), arg]);
const until = async (fn, ms = 8000) => { for (let t = 0; t < ms; t += 200) { if (await fn()) return true; await sleep(200); } return false; };

// A one-finger vertical drag from y0 to y1 at x.
async function drag(x, y0, y1, steps = 10) {
  if (cdp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= steps; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / steps }] });
      await sleep(20);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.evaluate(({ x, y0, y1, steps }) => {
      const el = document.elementFromPoint(x, y0);
      const mk = (type, y, ended) => {
        const t = { identifier: 5, clientX: x, clientY: y, pageX: x, pageY: y, target: el };
        const ev = new Event(type, { bubbles: true, cancelable: true, composed: true });
        Object.defineProperty(ev, 'touches', { value: ended ? [] : [t] });
        Object.defineProperty(ev, 'targetTouches', { value: ended ? [] : [t] });
        Object.defineProperty(ev, 'changedTouches', { value: [t] });
        return ev;
      };
      el.dispatchEvent(mk('touchstart', y0));
      for (let i = 1; i <= steps; i++) el.dispatchEvent(mk('touchmove', y0 + (y1 - y0) * i / steps));
      el.dispatchEvent(mk('touchend', y1, true));
    }, { x, y0, y1, steps });
  }
  await sleep(500);
}

async function session(name) {
  engine = name;
  const browser = await pw[name].launch();
  const ctx = await browser.newContext({
    viewport: { width: 1000, height: 700 }, hasTouch: true,
    httpCredentials: { username: 'wt', password: 'wt' },
  });
  page = await ctx.newPage();
  cdp = name === 'chromium' ? await ctx.newCDPSession(page) : null;
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGE ERROR:', e.message); });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await mgr((m) => { m.sidebar.collapsed = true; });
  await sleep(600);

  check('xterm 6 is the one loaded (its scroll area is there)',
    await page.evaluate(() => !!document.querySelector('.xterm .xterm-scrollable-element')));

  // ---- 1. padding colour -------------------------------------------------------
  const colours = await unit((u) => {
    const el = u.terminal.element;
    const vp = el.querySelector('.xterm-viewport');
    return { term: getComputedStyle(el).backgroundColor, vp: vp && getComputedStyle(vp).backgroundColor, theme: u.terminal.options.theme?.background };
  });
  check('the viewport under the padding is the terminal\'s colour', !!colours.vp && colours.vp === colours.term, JSON.stringify(colours));

  // ---- 2. wheel -> arrows --------------------------------------------------------
  await unit((u) => u.terminal.focus());
  await page.keyboard.type('clear; cat -v');
  await page.keyboard.press('Enter');
  await sleep(800);
  await unit((u) => u.setScrollMode('app'));
  const sent = await unit((u) => {
    const t = u.terminal, screen = t.element.querySelector('.xterm-screen');
    const rowH = screen.offsetHeight / t.rows;
    const box = screen.getBoundingClientRect();
    for (let i = 0; i < 2; i++) {
      screen.dispatchEvent(new WheelEvent('wheel', { deltaY: -50, deltaMode: 0, clientX: box.left + 50, clientY: box.top + 50, bubbles: true, cancelable: true }));
    }
    return { rowH, mode: t.modes.mouseTrackingMode, want: Math.floor(100 / rowH) };
  });
  const echoed = async () => unit((u) => {
    const b = u.terminal.buffer.active; let s = '';
    for (let i = 0; i < u.terminal.rows; i++) s += b.getLine(b.viewportY + i)?.translateToString(true) || '';
    return (s.match(/\^\[\[A/g) || []).length;
  });
  await until(async () => (await echoed()) >= sent.want, 3000);
  const got = await echoed();
  check('a wheel to a program without the mouse sends one arrow per row (xterm 5\'s count)',
    got === sent.want && got > 2, `${got} arrows for 100px at ${sent.rowH.toFixed(1)}px rows (want ${sent.want}; mouse ${sent.mode})`);
  await page.keyboard.press('Control+C');
  await unit((u) => u.setScrollMode('buffer'));

  // ---- 3/4. the reader ---------------------------------------------------------
  await page.keyboard.type("clear; seq 1 400; printf 'READEREND\\n'");
  await page.keyboard.press('Enter');
  await sleep(1200);
  await mgr((m) => m.openReader());
  const opened = await until(() => mgr((m) => !!m.findReader?._loaded && !m.findReader._writing));
  check('setup: a reader is open on the history', opened);
  if (opened) {
    const pos = () => mgr((m) => { const b = m.findReader.terminal.buffer.active; return { y: b.viewportY, base: b.baseY }; });
    const p0 = await pos();
    check('the reader opens at the end', p0.base > 50 && p0.y === p0.base, JSON.stringify(p0));
    // Long enough for xterm's own show/hide fades (100 ms in, 800 ms out) to end.
    await sleep(1500);
    const g = await mgr((m) => {
      const t = m.findReader.terminal, s = t.element.querySelector('.xterm-screen').getBoundingClientRect();
      const bar = t.element.querySelector('.xterm-scrollable-element > .scrollbar.vertical');
      const bb = bar?.getBoundingClientRect();
      return { x: s.left + s.width / 2, top: s.top, h: s.height, cellH: s.height / t.rows,
        bar: bar ? { cls: bar.className, op: getComputedStyle(bar).opacity, w: bb.width, left: bb.left, screenRight: s.right } : null };
    });
    check('the reader\'s scrollbar is shown while there is history', !!g.bar && Number(g.bar.op) === 1 && g.bar.w > 0, JSON.stringify(g.bar));
    check('…beside the columns, not over them', !!g.bar && g.bar.left >= g.bar.screenRight - 0.5, JSON.stringify(g.bar));
    // Drag DOWN 10 rows: older history comes into view.
    await drag(g.x, g.top + g.h * 0.2, g.top + g.h * 0.2 + g.cellH * 10);
    const p1 = await pos();
    check('a one-finger drag down shows older rows, content following the finger',
      p1.y <= p0.y - 9 && p1.y >= p0.y - 11, `${p0.y} -> ${p1.y}`);
    await drag(g.x, g.top + g.h * 0.6, g.top + g.h * 0.6 - g.cellH * 4);
    const p2 = await pos();
    check('a drag up shows newer rows again', p2.y >= p1.y + 3 && p2.y <= p1.y + 5, `${p1.y} -> ${p2.y}`);
    await mgr((m) => m.findReader.terminal.scrollToTop());
    await sleep(300);
    await drag(g.x, g.top + g.h * 0.2, g.top + g.h * 0.2 + g.cellH * 5);
    const p3 = await pos();
    check('at the top a drag down stays at the top', p3.y === 0, JSON.stringify(p3));
    await sleep(1500);
    const op = await mgr((m) => {
      const bar = m.findReader.terminal.element.querySelector('.xterm-scrollable-element > .scrollbar.vertical');
      return bar ? { cls: bar.className, op: getComputedStyle(bar).opacity } : null;
    });
    check('…and the scrollbar stays shown once the scrolling stops', !!op && Number(op.op) === 1, JSON.stringify(op));

    // ---- 5. a reader closed while its copy is being written ----------------------
    // xterm 6 scrolls through its renderer, which a disposed terminal no longer has:
    // the scroll after the write must not run once the reader is closed.
    errors.length = 0;
    const closed = await mgr((m) => {
      const r = m.findReader, s = r?._shot;
      if (!s) return false;
      r._afterLoad = 'bottom';
      r._applySnapshot(s.msg, s.info, s.binary);
      m.closeView(r, { discard: true });
      return r._closed === true;
    });
    await sleep(1500);
    check('a reader closed mid-write is closed', closed);
    check('…and its write ending throws nothing', errors.length === 0, errors.join(' | '));
  }
  await browser.close();
}

(async () => {
  await session('chromium');
  await session('webkit');
  console.log(`\n${total - bad}/${total} checks passed`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
