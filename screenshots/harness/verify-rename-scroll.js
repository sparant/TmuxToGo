// Verification driver: starting a rename keeps its input in view, and keeps it in view
// when the keyboard arrives (visualViewport / viewport shrink). Touch, Chromium AND WebKit.
// Run exactly like run.sh does, with DRIVER=verify-rename-scroll.js.
const pw = require('playwright');
const { execFileSync } = require('child_process');
const { holdAt } = require('./hold-touch');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 400000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' });

async function part(engine, L) {
  let browser;
  try { browser = await pw[engine].launch(); } catch (e) { check(`${L}: engine available`, false, String(e.message).split('\n')[0]); return; }
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 700, height: 800 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const cdp = engine === 'chromium' ? await ctx.newCDPSession(page) : null;
  const tap = async (p) => {
    if (!cdp) return holdAt(page, p.x, p.y, 60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
    await sleep(60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const ev = (fn, arg) => page.evaluate(([f, a]) => eval(f)(window.splitManager, a), [fn.toString(), arg]);

  for (let i = 0; i < 30; i++) { try { tmux('new-window', '-d', '-t', 'dev', '-n', `w${i}`); } catch (e) { /* ignore */ } }
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(4000);
  await ev((m) => { m.sidebar.collapsed = false; });
  await sleep(1500);
  const probe = () => ev((m) => {
    const host = m.sidebar, sr = host.shadowRoot;
    const i = sr.querySelector('.window-edit');
    if (!i) return null;
    const r = i.getBoundingClientRect(), h = host.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, hTop: h.top, hBottom: Math.min(h.bottom, window.visualViewport.height) };
  });
  const inView = (q) => q && q.top >= q.hTop - 1 && q.bottom <= q.hBottom + 1;
  const pg = page;
  const run = ev;
  // a row near the bottom of the scroll box: the lowest row the list's grid shows (its rows
  // page, item 233)
  const p = await run((m) => {
    const host = m.sidebar, tabs = [...host.shadowRoot.querySelectorAll('.window-tab[data-win]')];
    host.scrollTop = 0;
    const hr = host.getBoundingClientRect();
    const shown = (t) => {
      const r = t.getBoundingClientRect(), g = t.closest('.tg-scroller')?.getBoundingClientRect() || hr;
      return r.width > 0 && r.top >= Math.max(hr.top, g.top) - 1 && r.bottom <= Math.min(hr.bottom, g.bottom, innerHeight) + 1;
    };
    const t = tabs.filter(shown).sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0] || tabs[0];
    const r = t.getBoundingClientRect();
    return { x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2), n: tabs.length };
  });
  check(`${L}: setup: a long windows list`, p.n >= 25, `n=${p.n}`);
  await tap(p); await sleep(90); await tap(p);
  await sleep(800);
  let q = await probe();
  check(`${L}: the rename input is in view at once`, inView(q), JSON.stringify(q));
  // the keyboard arrives: the viewport shrinks
  await pg.setViewportSize({ width: 700, height: 380 });
  await sleep(900);
  q = await probe();
  check(`${L}: still in view after the viewport shrinks (keyboard)`, inView(q), JSON.stringify(q));
  await pg.setViewportSize({ width: 700, height: 800 });
  await sleep(500);
  check(`${L}: no page errors`, errors.length === 0, errors.join(' | '));
  await ctx.close();
  await browser.close();
}

(async () => {
  try {
    await part('chromium', 'Chromium');
    await part('webkit', 'WebKit');
  } catch (e) {
    check('driver ran to the end', false, String((e && e.stack) || e));
  }
  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
