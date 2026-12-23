// Verification driver (item 254): DESKTOP LAYOUT INVARIANTS over whole screens, with
// realistic data. The user (2026-12-01): "our tests on desktop are insufficient — even if I
// liked what you'd done on the refactoring, the overlapping on the desktop version would have
// been a bug either way." Wave 13's sidebar drew its paged Windows list over Captures and
// Clipboard while every page verify passed: the drivers checked grids alone, at phone sizes,
// with small data. This one asks generic questions of every desktop surface, at every size:
//
//   sections   sibling sections of a panel (the sidebar's blocks) never intersect (1px);
//   inside     no section's content paints outside its own section box (clipped by whatever
//              clips between them), unless it is a declared overlay (OVERLAYS, with reasons);
//   headers    every section header is visible and hit-testable: elementFromPoint at its
//              centre (through shadow roots) lands on the header or its child;
//   scroll     scrolling one section (a list's own scroller, the sidebar column) moves no
//              other section, and the scrolled section still paints inside its box;
//   page       the page's big boxes (toolbar, terminal area, sidebar, pinned bar, regions)
//              never intersect, except pairs declared as overlays (PAGE_OVERLAYS);
//   onscreen   nothing important is clipped off-screen at load (toolbar, sidebar, bar,
//              Exposé, each region, overlay panels);
//   names      (content) sidebar window rows show the FULL window name at a normal desktop
//              sidebar width: no row clips its name (no ellipsis). The user's preferred pre-233
//              sidebar; expected to fail on 233's fixed-width tile cells.
//
// Sizes: 1024×700, 1280×800, 1440×900, 1920×1080 (a plain browser, no host: what the user's
// desktop serves), and a tablet-ish 1180×820 with a host panel region (Last used, Pinned grid,
// Work Queue, Exposé and the sidebar in a region). Data: 6 sessions, 50+ windows with long
// names (the attached session 13, "claude-editors" 24 — enough to page), 2 captures, a mark,
// clipboard entries, 3 pinned windows and a pinned service instance, 2 registered services and 3 instances from a faked launcher.
//
// Every run PROVES ITSELF first (selfProof): in a fresh page it injects a deliberate overlap
// (one sidebar section pulled up over the previous one, and one section's content let out of
// its box) and asserts the same checks report both. If either is missed it prints
// "FAIL  layout check is blind" and the driver fails: the check cannot quietly go stale.
//
// Surfaces come from desktop-layout-surfaces.js (the registry the coverage lint
// test/desktop-layout-coverage.test.mjs holds every component in resources/js/components to).
// PROSE=1 runs every scenario with the prose font's Smart text (item 278; the default run
// checks Smart on and off at each size in proseChecks). ONLY=<surface,...> runs a subset; SIZES=1024x700,... picks sizes (none: no desktop sizes);
// REGION=0 skips the tablet region pose. Run like run.sh does, with
// DRIVER=verify-desktop-layout.js. Required on every page change (REQUIRED-DRIVERS).
const { chromium } = require('playwright');
const { CONFIG_ROUTE } = require('./launch-config-route.js');
const { execFileSync } = require('child_process');
const { install } = require('./layout-invariants.js');
const { SURFACES } = require('./desktop-layout-surfaces.js');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const TOKEN = 'layout-tok';
const SHOTS = '/src/screenshots/verify';
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', SOCK, ...a], { encoding: 'utf8' }).trim();
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 900000).unref();

// KNOWN: open bugs this driver found on local-main itself (older than item 254), each with
// the worklist item that owns it. A KNOWN check that fails prints KNOWN (the run still
// passes); an entry whose checks ALL pass in a run prints "FAIL  stale KNOWN" so the entry
// goes when its fix lands.
// Never add an entry to make a new branch pass: only a failure local-main already has.
const KNOWN = [];
const results = [];
function check(name, ok, detail = '') {
  const k = KNOWN.find((e) => e.re.test(name));
  if (k) { k.seen = (k.seen || 0) + 1; if (!ok) k.failed = (k.failed || 0) + 1; }
  if (k && !ok) { results.push({ name, ok: true }); console.log(`KNOWN ${name} — ${k.item}${detail ? ' — ' + detail : ''}`); return; }
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? ' — ' + detail : ''}`);
}
// Wait on page state; a timeout is a FAIL with a name, never a crash of the whole run.
async function waitOr(page, label, fn, arg, timeout = 15000) {
  try { await page.waitForFunction(fn, arg, { timeout }); return true; } catch (e) { check(label, false, 'timed out'); return false; }
}
const J = (x) => JSON.stringify(x).slice(0, 900);

const DESKTOP = (process.env.SIZES || '1024x700,1280x800,1440x900,1920x1080').split(',').filter((s) => s !== 'none').map((s) => { const [w, h] = s.split('x').map(Number); return { width: w, height: h }; });
const ONLY = process.env.ONLY ? new Set(process.env.ONLY.split(',')) : null;
const want = (id) => !ONLY || ONLY.has(id);
// "A normal desktop sidebar width": the names check runs where the window is at least this wide.
const NAMES_FROM = 1280;

// Declared overlays INSIDE a section: elements allowed to paint outside their section's box.
const OVERLAYS = [
  { sel: '.ttg-tip', why: 'the shared hover hint: position:fixed by design, it escapes the panel to sit beside the row it explains' },
  { sel: '.ttg-confirm', why: 'the kill confirmation: position:fixed at the × that asked' },
  { sel: '.ttg-imenu', why: "a row's touch ⋯ menu: position:fixed at the row" },
  { sel: '.ttg-grip', why: "an armed row's drag grip (touch): sits on the row's edge" },
  { sel: '.find.hung', why: 'the find field in a toolbar row too crowded to hold it: it hangs under the row (item 255); findChecks holds its controls and the toolbar buttons hit-testable' },
  { sel: '.grip', why: "the pinned bar's resize grip: straddles the bar's inner edge by a few px so it can be grabbed" },
];
// Declared page-level overlay pairs: [a, b, when, why].
const PAGE_OVERLAYS = [
  ['sidebar', 'terminal', 'float', 'the floating sidebar is a declared overlay over the terminal (the "float" choice)'],
  ['sidebar', 'pinned', 'float', 'the floating sidebar floats over the docked pinned bar as it does over the terminal'],
];

// ---- the fixture ------------------------------------------------------------------------
const LONG = (i) => `claude-cli-${i} - plan-10-31-campaign-3-master-lane-${i}-very-long-name`;
function seedTmux() {
  const sessions = { 'claude-editors': 24, 'llmrefine-lanes': 6, infra: 4 };
  for (const [s, n] of Object.entries(sessions)) {
    tmux('new-session', '-d', '-s', s, '-n', `${s}-main`, '-x', '200', '-y', '50');
    for (let i = 1; i < n; i++) tmux('new-window', '-d', '-t', `${s}:`, '-n', s === 'claude-editors' ? LONG(i) : `${s}-${i} - worker log tail`);
  }
  for (let i = 0; i < 9; i++) tmux('new-window', '-d', '-t', 'dev:', '-n', `dev-${i} - tmuxtogo seperation of everything ${i}`);
  // Two services for the faked launcher (the page's Services group).
  tmux('set-option', '-g', '@ttg_services', JSON.stringify([{ name: 'notebook', port: 18181 }, { name: 'grafana-dashboards-staging', port: 18182 }]));
  return tmux('list-windows', '-a', '-F', '#{session_name}').split('\n').length;
}

// Each page starts from the same tmux-held view state: no split, session or sidebar choice
// left over from the previous size (the page keeps them in @ttg_state* / @ttg_common_state).
function resetViewState() {
  for (const line of tmux('show-options', '-g').split('\n')) {
    const name = line.split(' ')[0];
    if (/^@ttg_(state|common_state)/.test(name)) { try { tmux('set-option', '-gu', name); } catch (e) { /* gone */ } }
  }
}

async function newPage(browser, vp, profile = null) {
  resetViewState();
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: vp, deviceScaleFactor: 1 });
  if (profile) {
    await ctx.addInitScript((p) => {
      window.__hostMsgs = [];
      window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(m) } } };
      window.__tmuxToGoHostInit = { v: 1, profile: p };
    }, profile);
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route(CONFIG_ROUTE, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, `var tmuxtogo_launch_token = '${TOKEN}';`);
    await route.fulfill({ response: res, body });
  });
  await page.route(/\/_launcher\/services(\/detect)?(\?|$)/, (route) => {
    let list = [];
    try { list = JSON.parse(tmux('show-options', '-gqv', '@ttg_services') || '[]'); } catch (e) { list = []; }
    return route.fulfill({ status: 200, contentType: 'application/json',
      // The second sits on another port here and has not been answered: its Fix links dialogue (item 298) is drawn.
      body: JSON.stringify(list.map((s, i) => ({ name: s.name, port: s.port, path: '', url: `http://127.0.0.1:${s.port}/`, frameable: true, alive: true,
        ...(i === 1 ? { remotePort: s.port, localPort: s.port + 40000, mismatch: true, canFixLinks: true } : {}) }))) });
  });
  // PROSE=1: the whole run with Terminal > Text Smart (item 278), through the page's URL flag.
  await page.goto(process.env.PROSE === '1' ? `${URL}?prose=1` : URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.windows?.length > 3 && window.splitManager.sidebar?.layout, null, { timeout: 30000 });
  // On the attached session (dev), whatever the shared state said.
  await page.evaluate(() => { const m = window.splitManager; if (m.focusedUnit.layout.sessionName !== 'dev') [...m.sidebar.shadowRoot.querySelectorAll('.session-tab')].find((e) => /^dev\b/.test(e.textContent.trim()))?.click(); });
  await page.waitForFunction(() => window.splitManager.focusedUnit.layout.sessionName === 'dev', null, { timeout: 15000 }).catch(() => {});
  await install(page);
  return { ctx, page, errors };
}

// Wait until the page has drawn what it was just told and stopped moving: every component's
// render done, then the same layout (the boxes the checks read: the sidebar's blocks and
// headers, the toolbar, the regions, the pinned bar) on two animation frames in a row. A
// ResizeObserver's re-grid or a smooth scroll lands between frames, so one frame is not
// enough (item 258: a fixed two frames once measured a half-drawn page). State, not time: the
// loop ends when the layout holds still; the bound only stops a page that never does, and the
// checks after it then report what they see.
const settle = (page) => page.evaluate(async () => {
  const m = window.splitManager;
  const els = () => [m.sidebar, m.toolbar, m.pip, m.expose, m.lastUsedPanel];
  const done = async () => { for (const el of els()) { try { await el?.updateComplete; } catch (e) { /* none */ } } };
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const box = (e) => { if (!e) return '-'; const b = e.getBoundingClientRect(); return `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.width)},${Math.round(b.height)}`; };
  const sig = () => {
    const sr = m.sidebar?.shadowRoot, content = sr?.querySelector('.sidebar-content');
    const parts = [m.sidebar?.collapsed ? 'c' : 'o', m.sidebar?.layout ? 'L' : 'connecting', box(m.sidebar), box(m.toolbar)];
    if (content) for (const k of content.children) parts.push(`${k.tagName}:${box(k)}:${k.scrollTop | 0}`);
    if (sr) parts.push(`h${sr.querySelectorAll('h3').length}`, `b${sr.querySelectorAll('.tg-head').length}`, `w${sr.querySelectorAll('.window-tab[data-win]').length}`);
    for (const rg of document.querySelectorAll('.split-root .region')) parts.push(box(rg));
    parts.push(box(m.pip?.shadowRoot?.querySelector('.bar')));
    return parts.join('|');
  };
  await done();
  let last = sig(), still = 0;
  for (let i = 0; i < 240 && still < 2; i++) {
    await frame();
    await done();
    const now = sig();
    still = now === last ? still + 1 : 0;
    last = now;
  }
});

// The sidebar has its tmux layout and has drawn it: a freshly focused view (a split's new
// region) shows "Connecting..." under a lone "tmux" heading until its own socket's first
// layout arrives (sidebar.js render(), !this.layout). Item 258: the split-view header check
// once measured exactly that and saw one header.
const sidebarDrawn = () => {
  const m = window.splitManager, sb = m.sidebar;
  if (!sb || sb.collapsed) return true;   // a closed sidebar: the checks report it
  return !!(m.focusedUnit?.layout && sb.layout && !sb.isUpdatePending && sb.shadowRoot?.querySelector('.window-tab[data-win]'));
};

// Captures, a mark, clipboard entries and pins: what a desktop that has been used carries.
async function seedPage(page) {
  await page.evaluate(() => { const m = window.splitManager; if ((m.captures?.length || 0) < 2) { m.captureHere(); } });
  await page.waitForFunction(() => (window.splitManager.captures?.length || 0) >= 1 && window.splitManager.captures.every((c) => c.capturedAt), null, { timeout: 15000 });
  await page.evaluate(() => {
    const m = window.splitManager, l = m.focusedUnit.layout;
    if ((m.captures?.length || 0) < 2) m.focusedUnit.selectWindowAs('pick', l.windows[1].id);
  });
  await page.waitForFunction(() => window.splitManager.focusedUnit.layout.activeWindowId === window.splitManager.focusedUnit.layout.windows[1].id || (window.splitManager.captures?.length || 0) >= 2, null, { timeout: 10000 });
  await page.evaluate(() => { const m = window.splitManager; if ((m.captures?.length || 0) < 2) m.captureHere(); if (!(m.marks?.marks?.length)) m.markHere(); });
  await page.waitForFunction(() => (window.splitManager.captures?.length || 0) >= 2 && window.splitManager.captures.every((c) => c.capturedAt), null, { timeout: 15000 }).catch(() => {});
  await page.evaluate(async () => {
    const { copyBuffers } = await import(TTG_ASSETS + 'js/copy-buffer-store.js');
    if (!copyBuffers.entries.some((e) => e.text === 'kubectl -n tmuxtogo get pods')) {
      for (const t of ['kubectl -n tmuxtogo get pods', 'a much longer clipboard entry that keeps going past the width of any sidebar row at all', 'ok', 'git log --oneline local-main..integ/wave13-page']) copyBuffers.copy(t);
    }
    const m = window.splitManager, l = m.focusedUnit.layout;
    for (const w of l.windows.slice(2, 5)) if (!m.pip.allWindowIds().includes(w.id)) m.pip.addWindow(w.id, { index: w.index, name: w.name, session: l.sessionName });
    await m.services?.model?.refresh?.();
    // …and a pinned service (item 106): a tile drawn from its name and address, beside the windows'.
    // Item 292: the Services section lists live instances above the registered services (long names
    // too); one is pinned.
    if (m.services?.launcher && !m.services.instances.all().length) {
      const a = m.services.instances.create('grafana-dashboards-staging');
      m.services.instances.create('notebook');
      m.services.instances.create('notebook', { name: 'Reading list with a rather long instance name to wrap' });
      if (a) m.pip.addWindow(`svcinst:${a.id}`, { index: '◍', name: a.name, session: '' });
    }
  });
  await settle(page);
}

// ---- the checks -------------------------------------------------------------------------

// The sidebar's sections: the visible blocks of its column, in order, named by the header
// above them.
async function sidebarSections(page, label, { names = false, scroll = true } = {}) {
  await waitOr(page, `${label}: the sidebar has its layout and draws its window rows`, sidebarDrawn);
  await settle(page);
  const r = await page.evaluate(([OVERLAYS]) => {
    const li = window.__li, sb = window.splitManager.sidebar, sr = sb.shadowRoot;
    const content = sr.querySelector('.sidebar-content');
    if (!content || sb.collapsed) return { missing: true };
    let head = '';
    const blocks = [];
    for (const e of content.children) {
      const b = li.box(e);
      if (getComputedStyle(e).display === 'none' || !(b.h > 0 && b.w > 0)) continue;
      if (e.tagName === 'H3') head = e.textContent.trim().replace(/\s+/g, ' ').slice(0, 20);
      blocks.push({ name: `${head || 'top'}:${li.describe(e)}`, el: e });
    }
    // Declared: in a panel region the session|all switch rides the first heading's line
    // (sidebar.js, :host(.ttg-panel-region) .mode-row); the heading's hit test below still
    // proves the switch does not cover it.
    const region = sb.classList.contains('ttg-panel-region');
    const overlaps = li.overlaps(blocks, { raw: true }).filter((o) => !(region && /mode-row/.test(o.a) && /:h3/.test(o.b)));
    const outside = blocks.map((b) => ({ section: b.name, o: li.outside(b.el, { allow: OVERLAYS }) })).filter((x) => x.o.length);
    // Headers: the column's h3s and the first painted header band of each list grid.
    const heads = [...content.querySelectorAll(':scope > h3, .services-group h3')];
    const hits = heads.map((h) => { h.scrollIntoView({ block: 'center' }); return { h: h.textContent.trim().replace(/\s+/g, ' ').slice(0, 24), ...li.hit(h) }; });
    for (const g of content.querySelectorAll('.tg-host, .tgrid')) {
      g.scrollIntoView({ block: 'start' });
      const band = [...g.querySelectorAll('.tg-head')].find((x) => li.painted(x));
      if (band) hits.push({ h: `band ${band.textContent.trim().slice(0, 24)}`, ...li.hit(band) });
    }
    sb.scrollTop = 0;
    return { overlaps, outside, hits, n: blocks.length, blocks: blocks.map((b) => b.name) };
  }, [OVERLAYS]);
  if (r.missing) { check(`${label}: the sidebar is open`, false); return; }
  check(`${label}: sidebar sections never intersect (${r.n} blocks)`, r.overlaps.length === 0, J(r.overlaps));
  check(`${label}: sidebar sections paint inside their own boxes`, r.outside.length === 0, J(r.outside));
  const missed = r.hits.filter((h) => !h.ok);
  check(`${label}: every sidebar section header is visible and hit-testable (${r.hits.map((h) => h.h).join(', ')})`, missed.length === 0 && r.hits.length >= 3, J(missed));
  if (scroll) await scrollChecks(page, label);
  if (names) await nameChecks(page, label);
}

// Scrolling one section moves no other: each scroller inside the sidebar, then the column.
async function scrollChecks(page, label) {
  const scrollers = await page.evaluate(() => {
    const sr = window.splitManager.sidebar.shadowRoot;
    window.__scrollers = [...sr.querySelectorAll('*')].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 2 && e.getBoundingClientRect().height > 0);
    return window.__scrollers.length;
  });
  for (let i = 0; i < scrollers; i++) {
    const before = await page.evaluate((i) => {
      const li = window.__li, sc = window.__scrollers[i], sr = window.splitManager.sidebar.shadowRoot;
      const content = sr.querySelector('.sidebar-content');
      sc.scrollIntoView({ block: 'start' });
      const own = [...content.children].find((c) => c.contains(sc));
      window.__others = [...content.children].filter((c) => c !== own && li.box(c).h > 0);
      window.__own = own;
      const boxes = window.__others.map((c) => li.box(c));
      sc.scrollTop = sc.scrollHeight;
      sc.dispatchEvent(new Event('scroll'));
      return { boxes, name: li.describe(sc) };
    }, i);
    await settle(page);
    const after = await page.evaluate(([OVERLAYS]) => {
      const li = window.__li;
      const moved = window.__others.map((c, k) => ({ c: li.describe(c), b: li.box(c) })).map((x, k) => x);
      const out = window.__own ? li.outside(window.__own, { allow: OVERLAYS }) : [];
      return { moved, out };
    }, [OVERLAYS]);
    const moved = after.moved.filter((x, k) => Math.abs(x.b.y - before.boxes[k].y) > 1 || Math.abs(x.b.h - before.boxes[k].h) > 1);
    check(`${label}: scrolling ${before.name} to its end moves no other sidebar section`, moved.length === 0, J(moved));
    check(`${label}: …and, scrolled, it still paints inside its own section`, after.out.length === 0, J(after.out));
    await page.evaluate((i) => { const sc = window.__scrollers[i]; sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll')); }, i);
  }
  // The sidebar's own column: the toolbar and the terminal stay where they are.
  const m = await page.evaluate(async () => {
    const li = window.__li, m = window.splitManager, sb = m.sidebar;
    const fixed = [m.toolbar, document.querySelector('.split-root')].filter(Boolean);
    const before = fixed.map((e) => li.box(e));
    sb.scrollTop = sb.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const after = fixed.map((e) => li.box(e));
    sb.scrollTop = 0;
    return fixed.map((e, k) => ({ e: li.describe(e), before: before[k], after: after[k] })).filter((x) => Math.abs(x.before.y - x.after.y) > 1 || Math.abs(x.before.x - x.after.x) > 1 || Math.abs(x.before.h - x.after.h) > 1);
  });
  check(`${label}: scrolling the sidebar column moves neither the toolbar nor the terminal`, m.length === 0, J(m));
}

// The content check: every sidebar window row shows its whole name (nothing clips it).
async function nameChecks(page, label) {
  const r = await page.evaluate(() => {
    const sr = window.splitManager.sidebar.shadowRoot;
    const rows = [...sr.querySelectorAll('.window-tab[data-win]')].filter((e) => e.getBoundingClientRect().width > 0);
    const clipped = [];
    for (const row of rows) {
      const els = [row, ...row.querySelectorAll('*')];
      const cut = els.find((e) => {
        const cs = getComputedStyle(e);
        if (e.getBoundingClientRect().width === 0) return false;
        return (cs.overflowX !== 'visible' || cs.textOverflow === 'ellipsis') && e.scrollWidth > e.clientWidth + 1;
      });
      if (cut) clipped.push((row.textContent || '').replace(/[×⋯]/g, '').replace(/\s+/g, ' ').trim().slice(0, 70));
    }
    const sw = Math.round(window.splitManager.sidebar.getBoundingClientRect().width);
    return { rows: rows.length, clipped, sw };
  });
  check(`${label}: sidebar window rows show the full window name (sidebar ${r.sw}px, ${r.rows} rows; no ellipsis)`, r.rows > 0 && r.clipped.length === 0,
    `${r.clipped.length} rows cut, e.g. ${J(r.clipped.slice(0, 3))}`);
}

// The page's big boxes. `extra`: more [name, element-finder source] pairs; `mode` names the
// PAGE_OVERLAYS that apply.
async function pageChecks(page, label, { mode = '', onscreen = [] } = {}) {
  await settle(page);
  const r = await page.evaluate(([mode, onscreen]) => {
    const li = window.__li, m = window.splitManager;
    const list = [{ name: 'toolbar', el: m.toolbar }];
    const regions = [...document.querySelectorAll('.split-root .region')].filter((e) => li.painted(e));
    if (regions.length > 1) regions.forEach((e, i) => list.push({ name: `region${i}`, el: e }));
    else list.push({ name: 'terminal', el: document.querySelector('.split-root') });
    if (!m.sidebar.collapsed) list.push({ name: 'sidebar', el: m.sidebar });
    const bar = m.pip?.shadowRoot?.querySelector('.bar');
    if (bar && li.painted(bar)) list.push({ name: 'pinned', el: bar });
    const ov = li.overlaps(list);
    const off = [...list, ...onscreen.map((s) => ({ name: s, el: eval(s) }))].filter((x) => x.el && li.painted(x.el, null, { viewport: false }) && !li.onScreen(x.el)).map((x) => ({ name: x.name, box: li.box(x.el), vp: [innerWidth, innerHeight] }));
    // Region heads inside their regions.
    const heads = regions.map((rg) => ({ rg, h: rg.querySelector('tmuxtogo-region-head') })).filter((x) => x.h && li.painted(x.h)).map((x) => ({ inside: li.outside(x.rg, { allow: [{ sel: '.capture-shelf' }] }).filter((o) => /region-head/.test(o.el)), hit: li.hit(x.h) }));
    return { ov, off, names: list.map((x) => x.name), heads };
  }, [mode, onscreen]);
  const allowed = (o) => PAGE_OVERLAYS.some(([a, b, when]) => when === mode && ((o.a === a && o.b === b) || (o.a === b && o.b === a)));
  const bad = r.ov.filter((o) => !allowed(o));
  check(`${label}: page boxes never intersect (${r.names.join(', ')})`, bad.length === 0, J(bad));
  check(`${label}: nothing important is clipped off-screen`, r.off.length === 0, J(r.off));
  for (const [i, h] of r.heads.entries()) check(`${label}: region ${i}'s head is inside its region and hit-testable`, h.inside.length === 0 && h.hit.ok, J(h));
  return r;
}

// A panel-like element (Exposé, Last used, the pinned grid, an overlay): it is on screen, its
// content paints inside it, its section headers are hit-testable and its sections apart.
async function panelChecks(page, label, finder, { headSel = '.tg-head, h2, h3, .qhead', sectionSel = '', min = 1, what = 'headers' } = {}) {
  await settle(page);
  const r = await page.evaluate(([src, headSel, sectionSel, OVERLAYS]) => {
    const li = window.__li;
    const el = eval(src);
    if (!el || !li.painted(el)) return { missing: true };
    const root = el.shadowRoot || el;
    const heads = [...root.querySelectorAll(headSel)].filter((h) => li.painted(h));
    const hits = heads.slice(0, 8).map((h) => ({ h: h.textContent.trim().slice(0, 24), ...li.hit(h) }));
    const secs = sectionSel ? [...root.querySelectorAll(sectionSel)].filter((s) => li.painted(s)).map((s, i) => ({ name: `${i}:${li.describe(s)}`, el: s })) : [];
    return { box: li.box(el), onscreen: li.onScreen(el), outside: li.outside(el, { allow: OVERLAYS }), hits, overlaps: li.overlaps(secs), nheads: heads.length };
  }, [finder, headSel, sectionSel, OVERLAYS]);
  if (r.missing) { check(`${label}: it is drawn`, false, finder); return null; }
  check(`${label}: on screen`, r.onscreen, J(r.box));
  check(`${label}: its content paints inside its box`, r.outside.length === 0, J(r.outside));
  const missed = r.hits.filter((h) => !h.ok);
  check(`${label}: its ${what} are visible and hit-testable (${r.nheads})`, missed.length === 0 && r.nheads >= min, J(missed.length ? missed : r));
  if (sectionSel) check(`${label}: its sections never intersect`, r.overlaps.length === 0, J(r.overlaps));
  return r;
}

const sbSet = (page, fn) => page.evaluate(`(${fn})(window.splitManager.sidebar, window.splitManager)`);
// The sidebar's own segmented toggles, clicked as a person does ("session"/"all",
// "float"/"mount"): the click is the path that persists the choice and re-places the page.
async function sbToggle(page, word) {
  const ok = await page.evaluate((word) => {
    const sb = window.splitManager.sidebar, sr = sb.shadowRoot;
    const seg = [...sr.querySelectorAll('.mode-btn.seg')].find((b) => [...b.querySelectorAll('span')].some((s) => s.textContent.trim() === word));
    if (!seg) return false;
    if (seg.querySelector('span.on')?.textContent.trim() !== word) seg.click();
    return true;
  }, word);
  if (!ok) check(`the sidebar's "${word}" toggle is there`, false);
  await page.waitForFunction((word) => [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.mode-btn.seg span.on')].some((s) => s.textContent.trim() === word), word, { timeout: 5000 }).catch(() => {});
  await settle(page);
}

// The find field with a query typed (item 255): every one of its controls and its match
// count is whole, inside the field and on top; every toolbar button is still on top; and a
// hung field leaves the capture pill alone. `tools`: where the tool buttons sit, so the
// caller can hold that a field leaving the row moves none of them.
async function findChecks(page, label) {
  await settle(page);
  const r = await page.evaluate(() => {
    const li = window.__li, tb = window.splitManager.toolbar, sr = tb.shadowRoot;
    const find = sr.querySelector('.find');
    if (!find) return { missing: true };
    const fb = li.box(find);
    const parts = [...find.querySelectorAll(':scope > .find-q, :scope > .find-b, :scope > .find-n')];
    const bad = parts.map((e) => {
      const b = li.box(e), cx = b.x + b.w / 2, cy = b.y + b.h / 2, at = li.deepAt(cx, cy);
      const inside = b.x >= fb.x - 1 && b.r <= fb.r + 1;
      return { el: li.describe(e), ok: inside && b.w > 0 && (at === e || e.contains(at)), inside, at: li.describe(at) };
    }).filter((x) => !x.ok);
    const btns = [...sr.querySelectorAll('.tbtn, .mode, .sidebar-toggle')].filter((e) => li.painted(e));
    const covered = btns.map((e) => ({ el: e.getAttribute('aria-label'), ...li.hit(e) })).filter((x) => !x.ok);
    const pill = [...document.querySelectorAll('.ttg-capture-button')].find((e) => li.painted(e));
    const pillOk = !pill || li.hit(pill).ok;
    return { n: parts.length, count: !!find.querySelector(':scope > .find-n'), bad, covered, nbtns: btns.length, pillOk,
      hung: find.classList.contains('hung'), width: Math.round(fb.w) };
  });
  if (r.missing) { check(`${label}: the find field is drawn`, false); return null; }
  check(`${label}: the find field's input, buttons and count are whole and on top (${r.n}, ${r.hung ? 'hung' : 'in the row'}, ${r.width}px)`, r.bad.length === 0 && r.count && r.n >= 8, J(r));
  check(`${label}: every toolbar button is still on top (${r.nbtns})`, r.covered.length === 0 && r.nbtns >= 8, J(r.covered));
  check(`${label}: the capture pill is not covered`, r.pillOk);
  return r;
}

// A hung field (item 255): its match list opens on screen and on top, and closing the
// field (the tools stay out) leaves every toolbar button exactly where it was.
async function hungChecks(page, label) {
  const places = () => page.evaluate(() => JSON.stringify([...window.splitManager.toolbar.shadowRoot.querySelectorAll('.tbtn, .mode, .sidebar-toggle')]
    .map((e) => { const b = window.__li.box(e); return [e.getAttribute('aria-label'), Math.round(b.x), Math.round(b.y)]; })));
  const press = (name) => page.evaluate((name) => window.splitManager.toolbar.shadowRoot.querySelector(`.find [aria-label="${name}"]`).click(), name);
  await press('Every match, and the find options');
  await settle(page);
  const m = await page.evaluate(() => {
    const li = window.__li, el = window.splitManager.toolbar.shadowRoot.querySelector('.find-menu');
    return el ? { on: li.onScreen(el), hit: li.hit(el.querySelector('.find-opts label')) } : null;
  });
  check(`${label}: the hung field's match list opens on screen and on top`, !!m && m.on && m.hit.ok, J(m));
  await press('Every match, and the find options');
  await settle(page);
  const open = await places();
  await page.evaluate(() => window.splitManager.closeFind());
  await page.waitForFunction(() => !window.splitManager.toolbar.findVisible, null, { timeout: 5000 }).catch(() => {});
  await settle(page);
  const closed = await places();
  check(`${label}: a hung field moves no toolbar button`, open === closed && await page.evaluate(() => window.splitManager.toolbar.toolsOpen), J([open, closed]));
}

// Every width from 1024 to 1920 in steps, down and back up in one page: the field's place
// follows the width alone (the same answer both ways), and it fits at each.
async function findSweep(page, vp) {
  const widths = [];
  for (let w = 1920; w >= 1024; w -= 64) widths.push(w);
  const seen = new Map();
  for (const w of [...widths, ...[...widths].reverse()]) {
    await page.setViewportSize({ width: w, height: vp.height });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const r = await findChecks(page, `find sweep at ${w}`);
    if (!r) break;
    if (seen.has(w)) check(`find sweep at ${w}: widening and narrowing put the field in the same place`, seen.get(w) === r.hung, J([seen.get(w), r.hung]));
    else seen.set(w, r.hung);
  }
  const places = new Set(seen.values());
  check('find sweep: the field is in the row at some widths and hung at others', places.size === 2, J([...seen]));
  await page.setViewportSize(vp);
  await settle(page);
}

// ---- the self-proof -----------------------------------------------------------------------
async function selfProof(browser) {
  const { ctx, page } = await newPage(browser, { width: 1280, height: 800 });
  await sbSet(page, (sb) => { sb.collapsed = false; sb.overlay = false; sb.treeView = false; });
  await settle(page);
  // Break 1: the block after the window list pulled up over it (a sibling overlap, and the
  // section's header is then covered). Break 2: a block's height cut to 12px with its
  // overflow let out (content paints outside its box). Implementation-agnostic: inline styles.
  const r = await page.evaluate(([OVERLAYS]) => {
    const li = window.__li, sr = window.splitManager.sidebar.shadowRoot;
    const content = sr.querySelector('.sidebar-content');
    const kids = [...content.children].filter((e) => li.box(e).h > 0);
    const tall = kids.filter((e) => li.box(e).h > 60);
    const victim = tall[0], next = kids[kids.indexOf(victim) + 1];
    const out = {};
    // overlap break
    next.style.marginTop = `-${Math.round(li.box(victim).h / 2)}px`;
    const blocks = kids.map((e) => ({ name: li.describe(e), el: e }));
    out.overlap = li.overlaps(blocks, { raw: true }).length;
    next.style.marginTop = '';
    // paint-outside break
    victim.style.height = '12px';
    victim.style.overflow = 'visible';
    out.outside = li.outside(victim, { allow: OVERLAYS }).length;
    victim.style.height = ''; victim.style.overflow = '';
    // the clean page reports nothing
    out.clean = li.overlaps(blocks, { raw: true }).length + li.outside(victim, { allow: OVERLAYS }).length;
    out.victim = li.describe(victim);
    return out;
  }, [OVERLAYS]);
  const blind = !(r.overlap > 0 && r.outside > 0);
  check(blind ? 'layout check is blind' : 'self-proof: an injected section overlap and an injected paint-outside are both reported', !blind, J(r));
  await ctx.close();
}

// ---- scenarios: one per registry surface ---------------------------------------------------
async function desktopSize(browser, vp) {
  const tag = `${vp.width}x${vp.height}`;
  const { ctx, page, errors } = await newPage(browser, vp);
  await seedPage(page);
  const names = vp.width >= NAMES_FROM;

  if (want('sidebar') || want('toolbar')) {
    await sbSet(page, (sb) => { sb.collapsed = false; });
    await waitOr(page, `${tag}: the sidebar draws window rows`, () => window.splitManager.sidebar.shadowRoot.querySelector('.window-tab[data-win]'));
    await sbToggle(page, 'session');
    await sbToggle(page, 'mount');
    await sidebarSections(page, `${tag} sidebar, attached session`, { names });
    await pageChecks(page, `${tag} sidebar mounted + toolbar + pinned bar`, { onscreen: ['window.splitManager.sidebar'] });
    await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-load.png` });
    // List the long session from its tab, as a person does: the wave-13 overlap. (Item 333: the click only
    // lists its windows; the pane stays on its own session.)
    await page.evaluate(() => { [...window.splitManager.sidebar.shadowRoot.querySelectorAll('.session-tab')].find((e) => /claude-editors/.test(e.textContent))?.click(); });
    if (await waitOr(page, `${tag}: the 24-window session's windows listed from its tab`, () => window.splitManager.sidebar.shadowRoot.querySelector('.window-tab[data-win]')?.dataset.sess === 'claude-editors'
      && window.splitManager.sidebar.shadowRoot.querySelectorAll('.window-tab[data-win]').length >= 10)) {
      await sidebarSections(page, `${tag} sidebar, 24-window session`, { names });
    }
    await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-editors.png` });
    await sbToggle(page, 'all');
    await sidebarSections(page, `${tag} sidebar, all windows`);
    await sbToggle(page, 'session');
    await sbToggle(page, 'float');
    await sidebarSections(page, `${tag} sidebar floating`, { scroll: false });
    await pageChecks(page, `${tag} sidebar floating`, { mode: 'float' });
    await sbToggle(page, 'mount');
  }
  if (want('toolbar')) {
    // The recents row filled by visits, then the find row.
    await page.evaluate(() => { const m = window.splitManager, l = m.focusedUnit.layout; for (const w of l.windows.slice(5, 11)) m.focusedUnit.selectWindowAs('pick', w.id); });
    await settle(page);
    await panelChecks(page, `${tag} toolbar`, 'window.splitManager.toolbar', { headSel: '.tab, .rtab', min: 1, what: 'tabs' });
    await page.evaluate(() => window.splitManager.toggleFind());
    await page.waitForFunction(() => window.splitManager.toolbar.findVisible, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.type('plan');
    await panelChecks(page, `${tag} toolbar with the find row`, 'window.splitManager.toolbar', { headSel: '.find-q, .find-b', min: 1, what: 'controls' });
    const found = await findChecks(page, `${tag} find open`);
    await pageChecks(page, `${tag} find open`);
    await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-find.png` });
    if (vp.width === 1920) await findSweep(page, vp);
    if (found?.hung) await hungChecks(page, `${tag} find open`);
    await page.evaluate(() => window.splitManager.closeFind());
    await proseChecks(page, tag);
  }
  if (want('pinned')) {
    await page.evaluate(() => { const p = window.splitManager.pip; if (p.looksHidden) window.splitManager.togglePreviewHidden(); });
    await page.waitForFunction(() => { const b = window.splitManager.pip.shadowRoot?.querySelector('.bar'); return b && b.getBoundingClientRect().height > 0; }, null, { timeout: 8000 }).catch(() => {});
    await panelChecks(page, `${tag} pinned bar`, "window.splitManager.pip.shadowRoot.querySelector('.bar')", { headSel: '.ptile', min: 1, what: 'tiles' });
    await pageChecks(page, `${tag} pinned bar beside the sidebar`);
  }
  if (want('expose')) {
    await page.evaluate(() => window.splitManager.expose.openOverlay('windows'));
    await waitOr(page, `${tag}: Exposé draws its tiles`, () => window.splitManager.expose.renderRoot?.querySelectorAll('.tile').length >= 6);
    await panelChecks(page, `${tag} Exposé`, "window.splitManager.expose.renderRoot.querySelector('.backdrop')", { headSel: '.tg-head, .qhead', min: 0 });
    await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-expose.png` });
    await page.evaluate(() => window.splitManager.expose.setMode('queue'));
    await waitOr(page, `${tag}: the Work Queue opens`, () => window.splitManager.expose.queueOpen);
    await panelChecks(page, `${tag} Work Queue`, "window.splitManager.expose.renderRoot.querySelector('.backdrop')", { headSel: '.tg-head, .qhead', min: 0 });
    await page.evaluate(() => window.splitManager.expose.closeOverlay());
  }
  if (want('split')) {
    // A service tab's bar (item 289): ◀ ▶, the name, the address field, ↗ and ×, with a long name,
    // fit inside the bar without touching each other and are hit-testable at every size.
    const opened = await page.evaluate(async () => {
      const m = window.splitManager;
      await m.services?.model?.refresh?.();
      m.pickItem(m.services.items().find((e) => /grafana/.test(e.name)));
      return !!m.focusedUnit.region.querySelector('.service-cover .svc-addr');
    });
    if (await waitOr(page, `${tag}: a service tab opens with its address bar`, () => !!window.splitManager.focusedUnit.region.querySelector('.service-cover .svc-addr'))) {
      await page.evaluate(() => { const a = window.splitManager.focusedUnit.region.querySelector('.service-cover .svc-addr'); a.title = ''; a.value = '…' + '/very-long-directory-name'.repeat(12) + '/final-page.html'; });
      await settle(page);
      const bar = await page.evaluate(() => {
        const li = window.__li, head = window.splitManager.focusedUnit.region.querySelector('.service-cover .svc-head');
        const parts = ['.svc-back', '.svc-forward', '.svc-name', '.svc-addr', '.svc-open', '.svc-close'].map((sel) => ({ name: sel, el: head.querySelector(sel) }));
        const hh = head.getBoundingClientRect();
        const outside = parts.filter((p) => { const r = p.el.getBoundingClientRect(); return r.left < hh.left - 1 || r.right > hh.right + 1 || r.width < 8; }).map((p) => p.name);
        return { ov: li.overlaps(parts), outside, hit: parts.filter((p) => !li.hit(p.el).ok).map((p) => p.name) };
      });
      check(`${tag} service bar: its controls never intersect`, bar.ov.length === 0, J(bar.ov));
      check(`${tag} service bar: every control is inside the bar and not squeezed away`, bar.outside.length === 0, J(bar.outside));
      check(`${tag} service bar: every control is hit-testable`, bar.hit.length === 0, J(bar.hit));
      await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-service-bar.png` });
    }
    void opened;
    await page.evaluate(() => { const u = window.splitManager.focusedUnit; window.splitManager.services.hide(u); });
    await page.evaluate(() => window.splitManager.splitAdd());
    await waitOr(page, `${tag}: a split adds a second region`, () => document.querySelectorAll('.split-root .region').length >= 2);
    // The new region is focused and has its own socket: wait for every view's first layout
    // (and the sidebar's redraw from it), not a time.
    await waitOr(page, `${tag}: every split region is connected (its layout arrived) and the sidebar redrew from it`,
      () => {
        const m = window.splitManager, sb = m.sidebar;
        return (m.units || []).length >= 2 && m.units.every((u) => u.layout) && !!m.focusedUnit?.layout
          && !!sb.layout && !sb.isUpdatePending && !!sb.shadowRoot?.querySelector('.window-tab[data-win]');
      });
    await pageChecks(page, `${tag} split view + sidebar`);
    await sidebarSections(page, `${tag} sidebar beside a split view`, { scroll: false });
  }
  if (want('shortcuts')) {
    await page.evaluate(() => window.splitManager.shortcuts.openOverlay());
    await panelChecks(page, `${tag} shortcuts overlay`, "window.splitManager.shortcuts.shadowRoot.querySelector('.card')", { headSel: 'h2, h3', min: 1 });
    await page.keyboard.press('Escape');
  }
  if (want('applications')) {
    await page.evaluate(() => window.splitManager.openApplications('claude'));
    await waitOr(page, `${tag}: Settings > Applications draws its detail`, () => !!window.splitManager.applications?.renderRoot?.querySelector('[data-detail="claude"]'));
    await panelChecks(page, `${tag} applications`, "window.splitManager.applications.renderRoot.querySelector('.card')", { headSel: 'h2', sectionSel: '', min: 1 });
    const parts = await page.evaluate(() => {
      const li = window.__li, r = window.splitManager.applications.renderRoot;
      const els = ['.list', '.detail'].map((sel) => ({ name: sel, el: r.querySelector(sel) }));
      return { ov: li.overlaps(els), hit: ['.close-x', '.new-name', '.app-name', '[data-app="claude"]'].filter((s) => !li.hit(r.querySelector(s)).ok) };
    });
    check(`${tag} applications: list and detail apart, its controls hit-testable`, parts.ov.length === 0 && parts.hit.length === 0, J(parts));
    await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-applications.png` });
    await page.keyboard.press('Escape');
  }
  if (want('help')) {
    await page.evaluate(() => window.splitManager.help.toggleSticky());
    await settle(page);
    const off = await page.evaluate(() => {
      const li = window.__li, h = window.splitManager.help, r = h.shadowRoot || h;
      const bubbles = [...r.querySelectorAll('*')].filter((e) => e.children.length === 0 && (e.textContent || '').trim().length > 3 && li.painted(e, null, { viewport: false }));
      return { n: bubbles.length, off: bubbles.filter((e) => !li.onScreen(e)).map((e) => ({ e: li.describe(e), b: li.box(e) })).slice(0, 4) };
    });
    check(`${tag} help overlay: every callout text is on screen (${off.n})`, off.off.length === 0, J(off.off));
    await page.evaluate(() => window.splitManager.help.toggleSticky());
  }
  check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// The prose font (items 278, 302): with Smart text on, the layer's rows paint inside the
// terminal that owns them and the page's boxes stay apart with the ⋯ tray (its Aa switch)
// out; turned off it leaves no layer row and no hidden xterm row.
async function proseChecks(page, tag) {
  const pane = await page.evaluate(() => window.splitManager.focusedUnit?.layout?.activePaneId);
  if (pane) tmux('send-keys', '-t', pane, "clear; printf 'A sentence of prose for the layer, drawn in the system font.\\n\\n  Indented prose  with an anchored run.\\n'", 'Enter');
  await page.evaluate(() => { window.splitManager.setProseText('smart'); window.splitManager.toolbar.toolsOpen = true; });
  await waitOr(page, `${tag}: Smart draws prose rows`, () => document.querySelectorAll('.ttg-prose-row').length > 0);
  const r = await page.evaluate(() => {
    const li = window.__li;
    const screens = [...document.querySelectorAll('.xterm-screen')];
    const out = screens.flatMap((sc) => [...sc.querySelectorAll('.ttg-prose-run, .ttg-prose-cell')].filter((e) => {
      const a = e.getBoundingClientRect(), b = sc.getBoundingClientRect();
      return a.left < b.left - 1 || a.right > b.right + 1 || a.top < b.top - 1 || a.bottom > b.bottom + 1;
    }).map((e) => li.describe(e)));
    const btn = window.splitManager.toolbar.renderRoot.querySelector('[data-tool="tools.proseText"]');
    return { out: out.slice(0, 4), rows: document.querySelectorAll('.ttg-prose-row').length, btn: !!btn && li.onScreen(btn), hit: btn ? li.hit(btn).ok : false };
  });
  check(`${tag} Smart: the prose layer paints inside its terminal (${r.rows} rows)`, r.out.length === 0, J(r.out));
  check(`${tag} Smart: the tray's Aa switch is on screen and hit-testable`, r.btn && r.hit, J(r));
  await pageChecks(page, `${tag} Prose text, tools tray out`);
  await page.screenshot({ path: `${SHOTS}/desktop-layout-${tag}-prose.png` });
  await page.evaluate(() => { window.splitManager.setProseText('mono'); window.splitManager.toolbar.toolsOpen = false; });
  const left = await page.evaluate(() => document.querySelectorAll('.ttg-prose-row, .ttg-prose-hide').length);
  check(`${tag} Monospace again: nothing of the layer is left`, left === 0, `${left}`);
}

// The tablet-ish pose: a host's panel region beside the terminal (mouse, no touch).
async function regionPose(browser) {
  const vp = { width: 1180, height: 820 };
  const Z = { top: 0, right: 0, bottom: 0, left: 0 };
  const REG = { x: 600, y: 0, width: 580, height: 820 };
  const profile = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar', 'expose', 'pinned'], insets: Z, hostInput: true, sidebar: 'floating',
    toolbarPlace: 'panel', panelRegion: REG, hinge: { x: 590, y: 0, width: 10, height: 820 } };
  const { ctx, page, errors } = await newPage(browser, vp, profile);
  await seedPage(page);
  const cmd = (n, a) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [n, a]);
  const tag = 'tablet 1180x820 region';
  const inRegion = async (label) => {
    const r = await page.evaluate(([R]) => {
      const li = window.__li, term = document.querySelector('.split-root');
      return { term: li.box(term), R };
    }, [REG]);
    const t = r.term;
    check(`${label}: the terminal stays out of the panel region`, t.r <= REG.x + 1 || t.x >= REG.x + REG.width - 1 || t.b <= REG.y + 1, J(r));
  };
  if (want('sidebar')) {
    await cmd('showPanel', 'sidebar');
    await waitOr(page, `${tag}: the sidebar opens in the region`, () => window.splitManager.sidebar.shadowRoot.querySelector('.window-tab[data-win]') && !window.splitManager.sidebar.collapsed);
    await sidebarSections(page, `${tag} sidebar`);
    await page.screenshot({ path: `${SHOTS}/desktop-layout-tablet-sidebar.png` });
    await inRegion(`${tag} sidebar`);
  }
  if (want('last-used')) {
    await cmd('showPanel', 'lastUsed');
    await page.waitForFunction(() => window.splitManager.lastUsedPanel?.shadowRoot?.querySelector('.ptile'), null, { timeout: 8000 }).catch(() => {});
    await panelChecks(page, `${tag} Last used`, "window.splitManager.lastUsedPanel.shadowRoot.querySelector('.bar')", { headSel: '.ptile', min: 1, what: 'tiles' });
    await page.screenshot({ path: `${SHOTS}/desktop-layout-tablet-lastused.png` });
    await inRegion(`${tag} Last used`);
  }
  if (want('pinned')) {
    await cmd('setPreviewShown', true);
    await page.waitForFunction(() => window.splitManager.pip.shadowRoot?.querySelector('.ptile'), null, { timeout: 8000 }).catch(() => {});
    await panelChecks(page, `${tag} Pinned grid`, "window.splitManager.pip.shadowRoot.querySelector('.bar')", { headSel: '.ptile', min: 1, what: 'tiles' });
    await page.screenshot({ path: `${SHOTS}/desktop-layout-tablet-pinned.png` });
    await cmd('showPanel', 'none');
  }
  if (want('expose')) {
    await cmd('showPanel', 'expose');
    await waitOr(page, `${tag}: Exposé draws its tiles`, () => window.splitManager.expose.renderRoot?.querySelectorAll('.tile').length >= 4);
    await panelChecks(page, `${tag} Exposé`, "window.splitManager.expose.renderRoot.querySelector('.backdrop')", { headSel: '.tg-head, .qhead', min: 0 });
    await inRegion(`${tag} Exposé`);
    await cmd('setWorkQueue', true);
    await page.waitForFunction(() => window.splitManager.expose.queueOpen, null, { timeout: 8000 }).catch(() => {});
    await panelChecks(page, `${tag} Work Queue`, "window.splitManager.expose.renderRoot.querySelector('.backdrop')", { headSel: '.tg-head, .qhead', min: 0 });
    await cmd('setWorkQueue', false);
    await cmd('showPanel', 'none');
  }
  await page.screenshot({ path: `${SHOTS}/desktop-layout-tablet.png` });
  check(`${tag}: no page errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

const SCENARIOS = { sidebar: 'desktop sizes + region', toolbar: 'desktop sizes', pinned: 'desktop bar + region grid', expose: 'desktop + region',
  'last-used': 'region', split: 'desktop sizes', shortcuts: 'desktop sizes', help: 'desktop sizes', applications: 'desktop sizes' };

(async () => {
  execFileSync('mkdir', ['-p', SHOTS]);
  for (const s of SURFACES) check(`surface ${s.id} has a scenario`, !!SCENARIOS[s.id], s.what);
  const n = seedTmux();
  console.log(`fixture: ${n} windows over ${tmux('list-sessions', '-F', '#S').split('\n').length} sessions`);
  const browser = await chromium.launch();
  await selfProof(browser);
  for (const vp of DESKTOP) await desktopSize(browser, vp);
  if (process.env.REGION !== '0') await regionPose(browser);
  await browser.close();
  for (const k of KNOWN) if (k.seen && !k.failed) check(`stale KNOWN (every matching check passes now; remove the entry): ${k.re} — ${k.item}`, false);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });
