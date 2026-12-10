// Verification driver: the recents strip's tabs share the whole strip (worklist item 250).
//
// The user (2026-12-01, wave 12 on the phone): "In the toolbar I have set it to 3. We are using
// only half the screen width … Too small. Can't read the text." Cause: the strip on the shared
// tile grid laid one page out for as many 104 px cells as fit and left the unused ones empty, so
// three tabs (and the "⋯") got the width of six. Now the drawn tabs share the strip when all of
// them fit (the "⋯" keeps its own 44 px), and the strip pages only when there are more.
//
// Touch (the strip pans), hosted closed-portrait profile, the recents cap at 3, three windows
// with long names visited:
//   • ~700 px wide: one page; the three tabs and the "⋯" span the strip end to end (no empty
//     cells after them); the tabs are one width, at least (strip − 44 − gaps) / 3; each tab's
//     whole name shows (nothing ellipsized) and no 11ch cap applies to a grid tab;
//   • ~370 px wide: the three tabs span the first page end to end (each a third of it); the
//     "⋯" is past them (the next page);
//   • the strip still snaps (scroll-snap-type x), unlike the panels (item 252).
// BREAK=1 serves tile-grid.js with the share rule cut (cells for as many as fit): the span and
// width checks must fail. Run exactly like run.sh does, with DRIVER=verify-recents-share.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' });
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const CLOSED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], sidebar: 'floating', hostInput: true, insets: Z, panelRegion: null, hinge: null };
const fakeHost = (profile) => {
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: () => {} } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const NAMES = ['integration', 'Claude-chat', 'Server-logs'];

const look = (page) => page.evaluate(() => {
  const m = window.splitManager, tb = m.toolbar, rr = tb.shadowRoot;
  const host = rr.querySelector('.tabs-grid.tg-host');
  const sc = host?.querySelector('.tg-scroller');
  const hb = sc?.getBoundingClientRect();
  const cells = [...(host?.querySelectorAll('.tg-cell') || [])].map((c) => {
    const r = c.getBoundingClientRect();
    const wn = c.querySelector('.wname');
    return {
      left: r.left, right: r.right, w: r.width, page: Number(c.dataset.page), more: !!c.querySelector('.strip-more'),
      name: wn?.textContent || '', cut: wn ? wn.scrollWidth > wn.clientWidth + 1 : false, maxw: wn ? getComputedStyle(wn).maxWidth : '',
    };
  });
  return {
    pans: tb.hasAttribute('pans'), cap: m.recentsCap(), n: tb.recent.length,
    strip: hb ? { left: hb.left, right: hb.right, w: hb.width } : null,
    snap: sc ? getComputedStyle(sc).scrollSnapType : '', scroll: sc ? sc.scrollLeft : 0,
    pages: tb._grid?.pages.length || 0, cells,
  };
});

async function part(browser, vp, label, wide) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (process.env.BREAK === '1') {
    await ctx.route('**/js/tile-grid.js', async (route) => {
      const res = await route.fetch();
      let body = await res.text();
      const a = 'const count = Math.max(0, settings.count | 0);';
      if (!body.includes(a)) console.log('BREAK: replacement did not apply');
      body = body.replace(a, 'const count = 0;');
      await route.fulfill({ response: res, body });
    });
  }
  await ctx.addInitScript(fakeHost, CLOSED);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.activeWindowId, null, { timeout: 30000 });
  await sleep(1500);
  await page.evaluate(() => { const m = window.splitManager; m.clearRecents?.(); m.setRecentsMax(3); });
  const wins = tmux('list-windows', '-t', 'dev', '-F', '#{window_id}').trim().split('\n').slice(0, 3);
  wins.forEach((id, i) => tmux('rename-window', '-t', id, NAMES[i]));
  await sleep(800);
  for (const id of [...wins].reverse()) {
    await page.evaluate((id) => window.splitManager.goToWindow(id, 'dev'), id);
    await sleep(500);
  }
  await page.evaluate(() => window.tmuxToGoHost?.command('setSetting', { id: 'toolbar.recentMax', value: 3 }));
  await page.evaluate(() => window.splitManager.setRecentsMax(3));
  await sleep(1200);
  const r = await look(page);
  const tabs = r.cells.filter((c) => !c.more);
  const more = r.cells.find((c) => c.more);
  check(`${label}: the strip pans with three tabs (cap 3)`, r.pans && r.cap === 3 && tabs.length === 3, `pans=${r.pans} cap=${r.cap} tabs=${tabs.length}`);
  check(`${label}: the strip still snaps`, /x/.test(r.snap) && !/^none/.test(r.snap), `scroll-snap-type ${r.snap}`);
  const one = tabs.every((t) => Math.abs(t.w - tabs[0].w) <= 1);
  if (wide && r.strip && more) {
    check(`${label}: one page holds the three tabs and the "⋯"`, r.pages === 1 && more.page === 0, `pages ${r.pages}, ⋯ on page ${more.page}`);
    const spanR = Math.max(...r.cells.map((c) => c.right));
    check(`${label}: tabs and "⋯" reach the strip's end (no empty cells)`, spanR >= r.strip.right - 8 && spanR <= r.strip.right + 1,
      `cells end ${Math.round(spanR)}, strip ${Math.round(r.strip.left)}–${Math.round(r.strip.right)}`);
    const want = (r.strip.w - 8 - 44 - 3 * 4) / 3;
    check(`${label}: the tabs share the room (one width, ≥ (strip − ⋯ − gaps) / 3)`, one && tabs[0].w >= want - 2,
      `tabs ${tabs.map((t) => Math.round(t.w)).join('/')}, want ≥ ${Math.round(want)}`);
    check(`${label}: the "⋯" keeps its own width`, Math.abs(more.w - 44) <= 1, `⋯ ${Math.round(more.w)}`);
    check(`${label}: every name shows whole (no ellipsis)`, tabs.every((t) => !t.cut), tabs.map((t) => `${t.name}${t.cut ? '…' : ''}`).join(', '));
  } else if (r.strip) {
    const p0 = tabs.filter((t) => t.page === 0);
    const spanL = Math.min(...p0.map((t) => t.left)), spanR = Math.max(...p0.map((t) => t.right));
    check(`${label}: the three tabs fill the first page end to end`, p0.length === 3 && spanL <= r.strip.left + 8 && spanR >= r.strip.right - 8,
      `page-0 tabs ${p0.length}, span ${Math.round(spanL)}–${Math.round(spanR)}, strip ${Math.round(r.strip.left)}–${Math.round(r.strip.right)}`);
    check(`${label}: one tab width, a third of the strip`, one && tabs[0].w >= (r.strip.w - 8 - 8) / 3 - 2, `tabs ${tabs.map((t) => Math.round(t.w)).join('/')}`);
    check(`${label}: the grid tab's name has no 11ch cap`, tabs.every((t) => t.maxw === 'none'), tabs.map((t) => t.maxw).join(', '));
  } else check(`${label}: strip drawn`, false, 'no .tabs-grid');
  check(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.screenshot({ path: `/tmp/recents-share-${vp.width}.png` }).catch(() => {});
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await part(browser, { width: 700, height: 400 }, 'hosted 700×400', true);
    await part(browser, { width: 370, height: 640 }, 'hosted 370×640', false);
  } catch (e) {
    check('driver', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | '));
  }
  await browser.close();
  const fail = results.filter((r) => !r.ok).length;
  if (process.env.BREAK) console.log(`BREAK=${process.env.BREAK}`);
  console.log(`\nverify-recents-share.js: ${results.length - fail} passed, ${fail} failed (of ${results.length})`);
  process.exit(fail ? 1 : 0);
})();
