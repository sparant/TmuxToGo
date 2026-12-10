// Verification driver: the HOSTED status menu (status in the host's hostControls; the
// iPhone app's status button calls openStatus). resources/js/components/toolbar.js
// (_hostedStatus, _linkBody, _sheetForm 'status'), resources/js/tool-form.js (the form
// shown alone), resources/js/settings/tmux.js.
// Contract: README.md § Host bridge (openStatus) and *Settings* (tmux).
//
// The user (2026-11-17): "below that is a list of what looks like windows. checkmark
// beneath them. i dont understand why each needs a listing and its own connection".
//
// PARTS
//   phone-382     382×678 touch, a host drawing the status button: openStatus opens the
//     connection only — its headline, what it means, no other rows (no tmux settings, no
//     per-window rename rows; the page's own link menu not drawn), shown alone as a
//     sheet along the bottom, wholly on screen, statusOpen true; slow / reconnecting /
//     lost: the headline follows live, with Reconnect now; a tap on Reconnect now runs
//     reconnectAll and closes it (statusOpen false); × closes it; openStatus twice
//     closes it.
//   landscape-678 678×382: wholly on screen.
//   camera-466    466×678 with the camera housing blocked (top right): clear of it.
//   settings      getSettings lists tmux.statusLine, tmux.clipboard, tmux.renameForward,
//     each with help saying it changes the tmux server for every client.
//   desk-1400     no host, a mouse: the page's link menu as before (connection:, tmux
//     settings:), and the per-window rename list under its heading "when renamed, these
//     windows also run a command:".
//
// Run like run.sh does, with DRIVER=verify-status-hosted.js.
const { chromium } = require('playwright');

const URL = 'http://localhost:8090/';
const SHOTS = '/src/screenshots/verify';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const ALL = ['status', 'tools', 'mode', 'sidebar'];
const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const CLOSED = { toolbar: 'recents', hostControls: ALL, hostInput: true, insets: Z, sidebar: 'floating' };
const CAMERA = { x: 382, y: 0, width: 84, height: 82 };
const TOUCH = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: {
    postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))),
  } } };
  if (profile) window.__tmuxToGoHostInit = { v: 1, profile };
};

async function newPage(browser, opts, profile, errors) {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, ...opts });
  if (profile) await ctx.addInitScript(fakeHost, profile);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await sleep(3500);
  return { ctx, page };
}
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);
const lastState = (page) => page.evaluate(() => {
  const all = window.__hostMsgs || [];
  for (let i = all.length - 1; i >= 0; i--) if (all[i].type === 'state' || all[i].type === 'hello') return all[i].state;
  return null;
});
async function until(fn, ms = 3000) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) { v = await fn(); if (v) return v; await sleep(80); }
  return v;
}
const statusIs = (page, open) => until(async () => (await lastState(page))?.statusOpen === open);

// The hosted status menu as drawn: the form shown alone (tool-form.js) for 'status'.
const sheet = (page) => page.evaluate(() => {
  const layer = document.querySelector('[data-ttg-toolform][data-form="status"]');
  const root = layer?.shadowRoot;
  const panel = root?.querySelector('.panel');
  if (!panel || !root.querySelector('.layer.show')) return null;
  const r = panel.getBoundingClientRect();
  const close = root.querySelector('.fclose')?.getBoundingClientRect();
  const hit = root.elementFromPoint(r.left + r.width / 2, r.top + 20);
  const st = root.querySelector('.mstat');
  return {
    mode: panel.dataset.mode,
    rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    inView: r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1,
    onTop: !!hit && panel.contains(hit),
    title: st?.querySelector('b')?.textContent.trim() || '',
    body: st?.querySelector('.mhint')?.textContent || '',
    kind: (st?.className || '').replace('mstat', '').trim() || 'live',
    rows: [...root.querySelectorAll('.fbody .mitem, .fbody .rwin')].map((b) => {
      const q = b.getBoundingClientRect();
      return { label: b.querySelector('b')?.textContent.trim() || b.textContent.trim(), x: q.left + q.width / 2, y: q.top + q.height / 2 };
    }),
    close: close ? { x: close.left + close.width / 2, y: close.top + close.height / 2 } : null,
    pageMenu: !!document.querySelector('tmuxtogo-toolbar').shadowRoot.querySelector('.link-menu'),
    renameText: /when renamed|renaming the window|tmux settings/i.test(root.querySelector('.fbody').textContent),
    vw: innerWidth, vh: innerHeight,
  };
});
// Put the toolbar's link in a state (as the manager does), and wait for the re-render.
const setLink = (page, kind) => page.evaluate(async (kind) => {
  const el = document.querySelector('tmuxtogo-toolbar');
  el.linkRetrying = kind === 'reconnecting';
  el.linkState = kind === 'reconnecting' ? 'lost' : kind;
  el.disconnected = kind === 'lost' || kind === 'reconnecting';
  await el.updateComplete;
  await new Promise((r) => requestAnimationFrame(r));
}, kind);

async function phonePart(browser, errors) {
  const label = 'phone-382';
  const { ctx, page } = await newPage(browser, TOUCH(382, 678), CLOSED, errors);
  check(`${label}: openStatus answers true`, (await cmd(page, 'openStatus')) === true);
  await sleep(600);
  let v = await sheet(page);
  check(`${label}: the connection only: "${v?.title}", what it means, no rows (no tmux settings, no per-window list); the page's link menu not drawn`,
    !!v && v.title === 'Connected to tmux' && /green/.test(v.body) && v.rows.length === 0 && !v.pageMenu && !v.renameText, JSON.stringify(v));
  check(`${label}: a sheet along the bottom, wholly on screen, on top (${v?.rect?.width}×${v?.rect?.height})`,
    !!v && v.mode === 'sheet' && v.inView && v.onTop && v.rect.y + v.rect.height >= v.vh - 16, JSON.stringify(v?.rect));
  check(`${label}: statusOpen true`, !!(await statusIs(page, true)));
  await page.screenshot({ path: `${SHOTS}/status-hosted-${label}-live.png` });

  for (const [kind, head] of [['slow', 'tmux is answering slowly'], ['reconnecting', /^(Connecting|Reconnecting) to tmux…$/], ['lost', 'Connection to tmux lost']]) {
    await setLink(page, kind);
    v = await until(async () => { const x = await sheet(page); return x && x.rows.length ? x : null; }, 2000) || await sheet(page);
    const headOk = head instanceof RegExp ? head.test(v?.title || '') : v?.title === head;
    check(`${label}: ${kind}: "${v?.title}", its dot ${v?.kind}, and Reconnect now; still wholly on screen`,
      !!v && headOk && v.kind === kind && JSON.stringify(v.rows.map((r) => r.label)) === JSON.stringify(['Reconnect now']) && v.inView,
      JSON.stringify({ title: v?.title, kind: v?.kind, rows: v?.rows?.map((r) => r.label), body: v?.body?.slice(0, 80) }));
    if (kind === 'slow') check(`${label}: slow: it says how long (seconds)`, /\d+s/.test(v?.body || ''), v?.body);
  }
  await page.screenshot({ path: `${SHOTS}/status-hosted-${label}-lost.png` });
  await page.evaluate(() => { const m = window.splitManager; window.__rc = 0; const o = m.reconnectAll?.bind(m); m.reconnectAll = (...a) => { window.__rc += 1; return o?.(...a); }; });
  v = await sheet(page);
  const rc = v?.rows?.find((r) => r.label === 'Reconnect now');
  if (rc) await page.touchscreen.tap(rc.x, rc.y);
  await sleep(500);
  check(`${label}: a tap on Reconnect now reconnects and closes the menu (statusOpen false)`,
    !!rc && (await page.evaluate(() => window.__rc)) === 1 && !(await sheet(page)) && !!(await statusIs(page, false)), JSON.stringify({ rc: await page.evaluate(() => window.__rc) }));
  await setLink(page, 'live');
  await sleep(1500);
  await cmd(page, 'openStatus');
  await sleep(500);
  v = await sheet(page);
  if (v?.close) await page.touchscreen.tap(v.close.x, v.close.y);
  await sleep(500);
  check(`${label}: × closes it (statusOpen false)`, !!v?.close && !(await sheet(page)) && !!(await statusIs(page, false))
    && !(await page.evaluate(() => document.querySelector('tmuxtogo-toolbar').linkMenuOpen)));
  await cmd(page, 'openStatus');
  await sleep(400);
  const opened = !!(await sheet(page));
  await cmd(page, 'openStatus');
  await sleep(400);
  check(`${label}: openStatus again closes it`, opened && !(await sheet(page)) && !!(await statusIs(page, false)));
  await ctx.close();
}

async function shapePart(browser, errors, label, w, h, blocked) {
  const { ctx, page } = await newPage(browser, TOUCH(w, h), { ...CLOSED, blocked }, errors);
  await cmd(page, 'openStatus');
  await sleep(600);
  const v = await sheet(page);
  const ov = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  check(`${label}: wholly on screen, on top (${v?.mode} ${v?.rect?.width}×${v?.rect?.height})${blocked.length ? ', clear of the camera' : ''}`,
    !!v && v.inView && v.onTop && v.rows.length === 0 && !blocked.some((b) => ov(v.rect, b)), JSON.stringify(v?.rect));
  await page.screenshot({ path: `${SHOTS}/status-hosted-${label}.png` });
  await cmd(page, 'openStatus');
  await ctx.close();
}

async function settingsPart(browser, errors) {
  const label = 'settings';
  const { ctx, page } = await newPage(browser, TOUCH(382, 678), { ...CLOSED, hostSettings: ['tmux'] }, errors);
  const got = await page.evaluate(() => window.tmuxToGoHost?.getSettings?.());
  const e = Object.fromEntries((got?.entries || []).map((x) => [x.id, x]));
  const ids = ['tmux.statusLine', 'tmux.clipboard', 'tmux.renameForward'];
  check(`${label}: getSettings lists the three tmux server toggles, each saying it changes the tmux server for every client`,
    ids.every((id) => e[id] && e[id].group === 'tmux' && e[id].kind === 'toggle' && /Changes the tmux server: every client attached to it/.test(e[id].help || '')),
    JSON.stringify(ids.map((id) => [e[id]?.label, e[id]?.help])));
  await ctx.close();
}

async function deskPart(browser, errors) {
  const label = 'desk-1400';
  const { ctx, page } = await newPage(browser, { viewport: { width: 1400, height: 860 } }, null, errors);
  await page.evaluate(() => document.querySelector('tmuxtogo-toolbar')._toggleLinkMenu());
  await sleep(1500);
  const v = await page.evaluate(async () => {
    const el = document.querySelector('tmuxtogo-toolbar');
    // A window that opted in to the rename hook, as tmux would report it.
    el.tmuxSettings = { ...(el.tmuxSettings || {}), renameOn: true, renameWindows: [{ id: '@1', session: 'dev', name: 'editor', handler: 'rename-claude', on: true, synced: true }] };
    await el.updateComplete;
    const menu = el.shadowRoot.querySelector('.link-menu');
    return {
      menu: !!menu,
      titles: [...(menu?.querySelectorAll('.mtitle') || [])].map((t) => t.textContent.trim()),
      rwins: menu?.querySelectorAll('.rwin').length || 0,
      hosted: !!document.querySelector('[data-ttg-toolform][data-form="status"]'),
    };
  });
  check(`${label}: no host: the page's link menu as before — connection:, tmux settings:, and the per-window rename list under its heading`,
    v.menu && !v.hosted && JSON.stringify(v.titles) === JSON.stringify(['connection:', 'tmux settings:', 'when renamed, these windows also run a command:']) && v.rwins === 1,
    JSON.stringify(v));
  await page.screenshot({ path: `${SHOTS}/status-desk-menu.png`, clip: { x: 0, y: 0, width: 700, height: 700 } });
  await ctx.close();
}

(async () => {
  require('fs').mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const parts = [
    ['phone', phonePart],
    ['landscape', (b, e) => shapePart(b, e, 'landscape-678', 678, 382, [])],
    ['camera', (b, e) => shapePart(b, e, 'camera-466', 466, 678, [CAMERA])],
    ['settings', settingsPart], ['desk', deskPart],
  ];
  const only = process.env.PARTS ? process.env.PARTS.split(',') : null;
  for (const [name, fn] of parts) {
    if (only && !only.includes(name)) continue;
    try { await fn(browser, errors); } catch (e) { check(`${name}: ran without throwing`, false, String(e && e.stack || e)); }
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
