// Verification driver (item 251, second pass): the Windows sidebar's sections never overlap.
//
// The user (2026-12-01, the desktop sidebar on wave 13's page 9c59f34): "the windows
// 'claude-editors (cont.)' was flowing into the captures and clipboard sections making everything
// unusable as it's all overlapped". Under item 233 the Windows list was a paged tile grid whose
// pages (and their repeated "(cont.)" session header) drew outside the Windows section's box, on
// top of Captures and Clipboard below it. With the sidebar's own list back, the Windows section
// takes its own height in the sidebar's flow and the sections below it follow it.
//
// Desktop (1280×800 and 1280×640, a mouse, no host), many windows across several sessions (a
// session of 26 windows, plus the stock dev / ops / scratch), five captures, three clipboard
// entries; the session view, then the tree (every session's list):
//   1. the boxes of the Windows section (its heading and everything drawn for it, each part
//      clipped to its clipping ancestors), Captures and Clipboard do not intersect, and they
//      come in that order down the sidebar;
//   2. no "(cont.)" header anywhere;
//   3. each section's heading, scrolled into view, is visible and is what a click there hits.
//
// Run exactly like run.sh does, with DRIVER=verify-sidebar-sections-overlap.js. Run against
// 9c59f34 (or feat/grid-flow-250 at b55aec1) it fails: see HANDOFF-250.md, "251 second pass" (retired; in git at 759260fe).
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

function stage() {
  try { tmux('kill-session', '-t', 'claude-editors'); } catch { /* none yet */ }
  tmux('new-session', '-d', '-s', 'claude-editors', '-n', 'editor-00', '-x', '200', '-y', '50');
  for (let i = 1; i < 26; i++) tmux('new-window', '-d', '-t', 'claude-editors:', '-n', `editor-${String(i).padStart(2, '0')}`);
  for (const [i, t] of ['clip-one alpha', 'clip-two bravo', 'clip-three charlie'].entries()) tmux('set-buffer', '-b', `ttg-clip-0${i + 1}`, '--', t);
}

// Every section's box in the sidebar's content coordinates (scrollTop added), built from the
// boxes of its heading and of every element drawn for it, each clipped by its clipping ancestors
// inside the sidebar (a page of a paged grid hidden by its scroller does not count; one drawn
// over the next section does).
const sections = (page) => page.evaluate(() => {
  const sb = window.splitManager.sidebar, sr = sb.shadowRoot;
  const content = sr.querySelector('.sidebar-content');
  const st = sb.scrollTop, top0 = sb.getBoundingClientRect().top;
  const up = (n) => n && (n.parentNode || n.host);
  const clip = (e) => {
    let r = e.getBoundingClientRect();
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    for (let a = up(e); a && a !== sb && a !== sr; a = up(a)) {
      if (a.nodeType !== 1) continue;
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const b = a.getBoundingClientRect();
      if (cs.overflowX !== 'visible') { x0 = Math.max(x0, b.left); x1 = Math.min(x1, b.right); }
      if (cs.overflowY !== 'visible') { y0 = Math.max(y0, b.top); y1 = Math.min(y1, b.bottom); }
    }
    return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x0, y0: y0 - top0 + st, x1, y1: y1 - top0 + st } : null;
  };
  const shown = (e) => { const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.position !== 'fixed'; };
  const box = (els) => {
    let b = null;
    for (const root of els) {
      for (const e of [root, ...root.querySelectorAll('*')]) {
        if (!shown(e)) continue;
        const c = clip(e);
        if (!c) continue;
        b = b ? { x0: Math.min(b.x0, c.x0), y0: Math.min(b.y0, c.y0), x1: Math.max(b.x1, c.x1), y1: Math.max(b.y1, c.y1) } : c;
      }
    }
    return b && { x0: Math.round(b.x0), y0: Math.round(b.y0), x1: Math.round(b.x1), y1: Math.round(b.y1) };
  };
  // The content's top-level parts in order; a section runs from its heading to the next one.
  const kids = [...content.children];
  const isWin = (e) => e.tagName === 'H3' && /^(Windows|All windows)$/.test(e.textContent.trim());
  const isCap = (e) => e.classList.contains('marks-h');
  const isClip = (e) => e.classList.contains('clip-h');
  const isHead = (e) => e.tagName === 'H3' && !e.classList.contains('plus-head');
  const run = (start) => {
    const i = kids.findIndex(start);
    if (i < 0) return null;
    const out = [kids[i]];
    for (let j = i + 1; j < kids.length && !isHead(kids[j]); j++) out.push(kids[j]);
    return out;
  };
  const W = run(isWin), C = run(isCap), K = run(isClip);
  // A capture listed beneath its window in the tree (.mtree) is the Windows section's.
  const head = (f) => { const e = kids.find(f); if (!e) return null; const r = e.getBoundingClientRect(); return { text: e.textContent.trim().slice(0, 40), y: Math.round(r.top - top0 + st), h: Math.round(r.height) }; };
  return {
    windows: W && box(W), captures: C && box(C), clipboard: K && box(K),
    heads: { windows: head(isWin), captures: head(isCap), clipboard: head(isClip) },
    cont: [...sr.querySelectorAll('*')].filter((e) => shown(e) && (e.classList.contains('tg-cont') || /\(cont\.\)/.test(getComputedStyle(e, '::after').content) || (!e.children.length && /\(cont\.\)/.test(e.textContent)))).length,
    rows: sr.querySelectorAll('.window-tab[data-win]').length,
    tree: !!sb.treeView,
  };
});

// Scroll a heading into the sidebar's view and ask what a click at its middle would hit.
const hit = (page, which) => page.evaluate((which) => {
  const sb = window.splitManager.sidebar, sr = sb.shadowRoot;
  const content = sr.querySelector('.sidebar-content');
  const kids = [...content.children];
  const h = which === 'windows' ? kids.find((e) => e.tagName === 'H3' && /^(Windows|All windows)$/.test(e.textContent.trim()))
    : sr.querySelector(which === 'captures' ? '.marks-h' : '.clip-h');
  if (!h) return { found: false };
  h.scrollIntoView({ block: 'center' });
  const r = h.getBoundingClientRect();
  const x = Math.round(r.left + Math.min(30, r.width / 4)), y = Math.round(r.top + r.height / 2);
  const s = sb.getBoundingClientRect();
  const at = sr.elementFromPoint(x, y);
  const inView = r.top >= s.top - 1 && r.bottom <= Math.min(s.bottom, innerHeight) + 1 && r.height > 0;
  return { found: true, inView, x, y, hits: !!at && (at === h || h.contains(at)), at: at ? `${at.tagName}.${at.className}`.slice(0, 60) : null };
}, which);

const meets = (a, b) => !!a && !!b && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

async function part(browser, errors, vp) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const id = tmux('display-message', '-p', '-t', 'claude-editors:3', '#{window_id}').trim();
  await page.evaluate((id) => window.splitManager.goToWindow(id, 'claude-editors'), id);
  await sleep(1500);
  await page.evaluate(() => { const sb = window.splitManager.sidebar; if (sb.collapsed) sb.collapsed = false; if (sb.treeView) sb.toggleTree(); });
  await sleep(500);
  for (let i = 0; i < 5; i++) { await page.evaluate(() => window.splitManager.captureHere()); await sleep(250); }
  const caps = await page.evaluate(async () => { for (let i = 0; i < 40 && window.splitManager.captures.length < 5; i++) await new Promise((r) => setTimeout(r, 250)); return window.splitManager.captures.length; });
  await sleep(800);
  const L0 = `${vp.width}×${vp.height}`;
  check(`${L0}: setup — five captures`, caps >= 5, String(caps));
  for (const view of ['session view', 'tree']) {
    if (view === 'tree') { await page.evaluate(() => { const sb = window.splitManager.sidebar; if (!sb.treeView) sb.toggleTree(); }); await sleep(900); }
    const L = `${L0} ${view}`;
    await page.evaluate(() => { window.splitManager.sidebar.scrollTop = 0; });
    await sleep(300);
    const s = await sections(page);
    check(`${L}: the three sections are drawn (Windows with its rows, Captures, Clipboard)`, !!s.windows && !!s.captures && !!s.clipboard && s.rows >= 26, JSON.stringify({ rows: s.rows, heads: s.heads }));
    check(`${L}: Windows and Captures do not overlap`, !!s.windows && !!s.captures && !meets(s.windows, s.captures), JSON.stringify({ windows: s.windows, captures: s.captures }));
    check(`${L}: Windows and Clipboard do not overlap`, !!s.windows && !!s.clipboard && !meets(s.windows, s.clipboard), JSON.stringify({ windows: s.windows, clipboard: s.clipboard }));
    check(`${L}: Captures and Clipboard do not overlap`, !!s.captures && !!s.clipboard && !meets(s.captures, s.clipboard), JSON.stringify({ captures: s.captures, clipboard: s.clipboard }));
    check(`${L}: Windows, then Captures, then Clipboard, down the sidebar`, !!s.windows && !!s.captures && !!s.clipboard && s.windows.y1 <= s.captures.y0 + 1 && s.captures.y1 <= s.clipboard.y0 + 1,
      JSON.stringify({ w: s.windows && [s.windows.y0, s.windows.y1], c: s.captures && [s.captures.y0, s.captures.y1], k: s.clipboard && [s.clipboard.y0, s.clipboard.y1] }));
    check(`${L}: no "(cont.)" header`, s.cont === 0, String(s.cont));
    for (const w of ['windows', 'captures', 'clipboard']) {
      const r = await hit(page, w);
      await sleep(150);
      check(`${L}: the ${w} heading is visible and takes a click`, r.found && r.inView && r.hits, JSON.stringify(r));
    }
    await page.screenshot({ path: `/src/screenshots/verify/sidebar-sections-${vp.height}-${view.replace(/\W+/g, '-')}.png` });
  }
  await ctx.close();
}

(async () => {
  stage();
  const browser = await chromium.launch();
  const errors = [];
  await part(browser, errors, { width: 1280, height: 800 });
  await part(browser, errors, { width: 1280, height: 640 });
  await browser.close();
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  const fail = results.filter((r) => !r.ok).length;
  console.log(`\nverify-sidebar-sections-overlap: ${results.length - fail} passed, ${fail} failed (of ${results.length})`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(`FAIL  driver crashed — ${e && e.stack || e}`); process.exit(2); });
