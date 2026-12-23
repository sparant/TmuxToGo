// Verification driver for remote services on the page (item 106, phase 3:
// resources/js/services.js, service-frames.js, components/services-group.js).
//
// Offline: the real page against a real plain tmuxtogo. The LAUNCHER's HTTP endpoint is
// faked with page.route: /_launcher/services answers from the tmux option @ttg_services as
// the page's own edits wrote it (through the real server action, TmuxSetServices 'n'), so
// add / edit / remove are a real round trip through tmux. Two stub services run in this
// process: one that may be framed (port 18181) and one that refuses framing (18182,
// X-Frame-Options: DENY; the fake launcher says frameable:false for it, as the launcher's
// HEAD check would). config.js carries a token, so every launcher query must carry ?t=.
//
// Checks (plan-remote-services "Done when", page cases):
//   1. no launcher: no Services group, no service items in Exposé / the walk, a stored
//      service recents entry draws no tab (and is not forgotten)
//   2. with a launcher: the group lists the services; queries carry ?t=<token>
//   3. add, edit, remove write @ttg_services; Detect lists the remote's ports, + Add prefills
//   4. a frameable service opens as an iframe over the focused pane; it is a visit: a recents
//      tab, an Exposé tile, a stop on the last-used walk and in Last used
//   5. × closes the tab and the service keeps running; a window picked there closes it too
//   6. a service that cannot be framed opens in a new browser tab (no iframe)
//   7. Pinned: a service row's pin puts it in the pinned bar as a named tile (stored as its
//      item ref in the shared 'pip' set); a tap on the tile shows it; ⌃⌥I over a shown
//      service unpins it
//   4c. (item 292) an opened service stays resident: hiding keeps its frame, address and history; x closes it
//   8. the launcher going away hides it all again (a pinned service's tile too, its stored
//      entry kept); its return brings the tile back
const { chromium } = require('playwright');
const { CONFIG_ROUTE } = require('./launch-config-route.js');
const http = require('http');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
// Item 289: the fake launcher's frame addresses, by service name (what the real one records).
const locations = {};
const taken = new Set();   // item 298: remote ports the fake launcher reports as occupied locally
const TOKEN = 'svc-tok';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
async function waitFor(pred, ms, every = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await pred()) return Date.now() - t0; } catch (e) { /* not yet */ } await sleep(every); }
  return null;
}
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...a], { encoding: 'utf8' }).trim();
const { stateOption } = require('./state-option.js');
const STATE = stateOption({ hosted: false });
const pipWins = () => { try { return (JSON.parse(tmux('show-options', '-gqv', STATE) || '{}').pip?.wins || []).map((w) => w.windowId); } catch (e) { return []; } };
const option = () => { try { return tmux('show-options', '-gqv', '@ttg_services'); } catch (e) { return ''; } };

function stub(port, headers) {
  const hits = { n: 0 };
  const srv = http.createServer((req, res) => {
    hits.n++;
    (hits.paths = hits.paths || []).push(req.url);
    res.writeHead(200, { 'Content-Type': 'text/html', ...headers });
    res.end(`<!doctype html><title>stub ${port}</title><h1 id="stub">stub service ${port}</h1>`);
  });
  srv.listen(port, '0.0.0.0');
  return { srv, hits };
}
const ping = (port) => new Promise((resolve) => {
  http.get({ host: '127.0.0.1', port, path: '/' }, (r) => { r.resume(); resolve(r.statusCode === 200); }).on('error', () => resolve(false));
});

(async () => {
  try { tmux('set-option', '-gu', '@ttg_services'); } catch (e) { /* unset already */ }
  const s1 = stub(18181, {});
  s1.srv.on('request', (req) => { if (req.headers['sec-fetch-dest'] === 'iframe') locations.nb = req.url; });
  const s2 = stub(18182, { 'X-Frame-Options': 'DENY' });
  const s3 = stub(18183, {});   // item 292: a second service that may be framed
  s3.srv.on('request', (req) => { if (req.headers['sec-fetch-dest'] === 'iframe') locations.nc = req.url; });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route(CONFIG_ROUTE, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, `var tmuxtogo_launch_token = '${TOKEN}';`);
    await route.fulfill({ response: res, body });
  });
  // The fake launcher: off until `launcher.on`.
  const launcher = { on: false, urls: [] };
  await page.route(/\/_launcher\/services(\/detect|\/location)?(\?|$)/, async (route) => {
    const u = new globalThis.URL(route.request().url());
    launcher.urls.push(u.pathname + u.search);
    if (!launcher.on) return route.fulfill({ status: 404, body: 'no launcher' });
    if (u.searchParams.get('t') !== TOKEN) return route.fulfill({ status: 403, body: 'token' });
    if (u.pathname.endsWith('/location')) {
      const name = u.searchParams.get('name');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name, path: (name === 'nb' && locations.hold) || locations[name] || '' }) });
    }
    if (u.pathname.endsWith('/detect')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ port: 18181 }, { port: 18182 }, { port: 5432 }]) });
    }
    let list = [];
    try { list = JSON.parse(option() || '[]'); } catch (e) { list = []; }
    const out = list.map((s) => ({
      name: s.name, port: s.port, path: s.path || '',
      url: `http://127.0.0.1:${s.port}${s.path || '/'}`,
      frameable: s.port !== 18182, alive: [18181, 18182, 18183].includes(s.port),
      ...(s.public ? { public: true, publicPort: s.port } : {}),
      // Item 298: the real launcher listens on the remote port when free; ports in `taken` are
      // occupied here, so that service sits on another local port and reports the mismatch.
      remotePort: s.port, localPort: taken.has(s.port) ? s.port + 40000 : s.port, ...(taken.has(s.port) ? { mismatch: true } : {}),
    }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });
  // window.open is recorded, not followed.
  await page.addInitScript(() => {
    window.__opened = [];
    window.open = (u, t, f) => { window.__opened.push({ u, t, f }); return null; };
  });

  await page.goto(URL);
  await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await sleep(800);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const mgr = 'window.tmuxtogo.manager';
  const group = () => ev(() => {
    const sb = document.querySelector('tmuxtogo-sidebar');
    const g = sb?.shadowRoot?.querySelector('.services-group');
    return g ? [...g.querySelectorAll('.svc-row[data-service]:not(.svc-inst-row)')].map((r) => r.dataset.service) : null;
  });
  // Item 292 step 2: the live instances listed above the registered services, in order.
  const instRows = () => ev(() => {
    const g = document.querySelector('tmuxtogo-sidebar')?.shadowRoot?.querySelector('.services-group');
    return g ? [...g.querySelectorAll('.svc-inst-row')].map((r) => ({ id: r.dataset.instance, service: r.dataset.service,
      name: r.dataset.name, active: r.classList.contains('active') })) : null;
  });
  const instIds = (name) => ev((n) => window.tmuxtogo.manager.services.instances.byService(n).map((i) => i.id), name);
  const sbClick = (sel) => ev(async (sel) => {
    const sb = document.querySelector('tmuxtogo-sidebar');
    await sb.updateComplete;
    const el = sb.shadowRoot.querySelector(sel);
    if (!el) return false;
    el.click();
    await sb.updateComplete;
    return true;
  }, sel);
  const sbFill = (vals) => ev(async (vals) => {
    const sb = document.querySelector('tmuxtogo-sidebar');
    await sb.updateComplete;
    for (const [sel, v] of Object.entries(vals)) {
      const el = sb.shadowRoot.querySelector(sel);
      if (!el) return false;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return true;
  }, vals);
  const openSidebar = () => ev(async () => {
    const sb = document.querySelector('tmuxtogo-sidebar');
    if (typeof sb.show === 'function') sb.show();
    else if ('open' in sb) sb.open = true;
    sb.requestUpdate();
    await sb.updateComplete;
  });

  // ---- 1. no launcher ------------------------------------------------------------------
  await openSidebar();
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  check('no launcher: services stay off (the query got a 404)', (await ev(() => window.tmuxtogo.manager.services.launcher)) === false
    && launcher.urls.length > 0);
  check('no launcher: no Services group in the Windows sidebar', (await group()) === null);
  // A service entry another browser left in the shared recents: kept, but no tab.
  await ev(() => {
    const m = window.tmuxtogo.manager;
    m.recentItems = [...m.recentItems, { kind: 'service', id: 'service:nb', session: '', index: '◍', name: 'nb' }];
    m._refreshToolbar();
  });
  check('no launcher: a stored service recents entry draws no tab and is kept',
    await ev(() => {
      const m = window.tmuxtogo.manager;
      return !m.visibleRecents().some((e) => e.id === 'service:nb') && m.recentItems.some((e) => e.id === 'service:nb');
    }));
  check('no launcher: no service in the Exposé or on the last-used walk',
    await ev(() => {
      const m = window.tmuxtogo.manager;
      return !m.exposeItems().some((e) => /^(service|svcinst)$/.test(e.item.kind)) && !m.mruWalkOrder().order.some((e) => /^(service|svcinst)$/.test(e.kind));
    }));

  // ---- 2. a launcher answers -----------------------------------------------------------
  launcher.on = true;
  launcher.urls = [];
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await sleep(200);
  check('with a launcher: the Services group shows (empty)', JSON.stringify(await group()) === '[]', JSON.stringify(await group()));
  check('launcher queries carry the page socket token (?t=)', launcher.urls.length > 0 && launcher.urls.every((u) => u.includes(`t=${TOKEN}`)), launcher.urls.join(' '));

  // ---- 3. add / edit / remove / Detect ---------------------------------------------------
  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'nb', '.svc-in-port': '18181', '.svc-in-path': '' });
  await sbClick('.svc-save');
  const added = await waitFor(() => /"nb"/.test(option()), 5000);
  check('Add writes @ttg_services through the server action', added !== null, option());
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await waitFor(async () => JSON.stringify(await group()) === '["nb"]', 4000);
  check('…and the new service is listed', JSON.stringify(await group()) === '["nb"]', JSON.stringify(await group()));
  // Item 292: the stored service:nb entry (kept while no launcher answered) becomes one instance of nb.
  await ev(() => { const m = window.tmuxtogo.manager;
    m.recentItems = [...m.recentItems, { kind: 'service', id: 'service:nb', session: '', index: '◍', name: 'nb' }];
    m.services.model._emit(); });
  const migrated = await waitFor(async () => (await instIds('nb')).length === 1, 5000);
  check('292: a stored service:nb recents entry became one instance of nb at first start with a launcher', migrated !== null
    && await ev(() => { const m = window.tmuxtogo.manager; const i = m.services.instances.all()[0];
      return m.recentItems.some((e) => e.id === `svcinst:${i.id}` && e.kind === 'svcinst') && !m.recentItems.some((e) => e.id === 'service:nb'); }));
  await ev(() => window.tmuxtogo.manager.services.closeInstancesOf('nb'));

  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'web', '.svc-in-port': '18183', '.svc-in-path': 'app' });
  await sbClick('.svc-save');
  await waitFor(() => /"web"/.test(option()), 5000);
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await waitFor(async () => (await group())?.length === 2, 4000);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  await sbFill({ '.svc-in-port': '18182', '.svc-in-path': '' });
  await sbClick('.svc-save');
  const edited = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && s.port === 18182 && !s.path); } catch (e) { return false; } }, 5000);
  check('Edit rewrites the entry (port, path)', edited !== null, option());
  // Item 106 security: Public / Private. New entries are private (no flag stored).
  check('a new service is private: no public flag stored', (() => { try { return JSON.parse(option()).every((s) => !('public' in s)); } catch (e) { return false; } })(), option());
  // The form edits what the launcher last reported: wait for the edit above to come back.
  const fresh = (want) => waitFor(async () => {
    await ev(() => window.tmuxtogo.manager.services.model.refresh());
    return ev((w) => { const s = window.tmuxtogo.manager.services.model.byName('web');
      return !!s && s.port === 18182 && !s.path && (s.public === true) === w; }, want);
  }, 5000);
  await fresh(false);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  const reach = () => ev(() => {
    const r = document.querySelector('tmuxtogo-sidebar').shadowRoot;
    return [r.querySelector('.svc-in-private')?.checked, r.querySelector('.svc-in-public')?.checked,
      r.querySelector('.svc-reach')?.textContent.replace(/\s+/g, ' ').trim()];
  });
  const r0 = await reach();
  check('the form offers Private (chosen) and Public, with what Public means', r0[0] === true && r0[1] === false
    && /Other apps on this device can reach it at 127\.0\.0\.1:18182/.test(r0[2] || ''), JSON.stringify(r0));
  await sbClick('.svc-in-public');
  await sbClick('.svc-save');
  const pub = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && s.public === true); } catch (e) { return false; } }, 5000);
  check('Public is stored with the service (public: true)', pub !== null, option());
  await fresh(true);
  const rowText = () => ev(() => document.querySelector('tmuxtogo-sidebar').shadowRoot
    .querySelector('.svc-row[data-service="web"] .svc-public')?.textContent.trim() || '');
  await waitFor(async () => (await rowText()) !== '', 4000);
  const row = await rowText();
  check('…and the row shows its public port for other apps', row === 'public 127.0.0.1:18182', row);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  const r1 = await reach();
  check('…the form reads it back as Public', r1[0] === false && r1[1] === true, JSON.stringify(r1));
  await sbClick('.svc-in-private');
  await sbClick('.svc-save');
  const priv = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && !('public' in s)); } catch (e) { return false; } }, 5000);
  check('back to Private: the flag is gone from @ttg_services', priv !== null, option());
  await fresh(false);
  check('…and the row no longer shows a public port', await waitFor(() => ev(() => !document.querySelector('tmuxtogo-sidebar').shadowRoot
    .querySelector('.svc-row[data-service="web"] .svc-public')), 4000) !== null);
  // A bad entry is refused in the form, nothing written.
  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'bad name', '.svc-in-port': '1' });
  await sbClick('.svc-save');
  check('a bad entry is refused with its reason, nothing written',
    await ev(() => !!document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-err')) && !/bad name/.test(option()));
  await sbClick('.svc-cancel');

  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await sbClick('.svc-detect');
  await waitFor(() => ev(() => !!document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-detected')), 4000);
  const ports = await ev(() => [...document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelectorAll('.svc-detected [data-port]')].map((e) => Number(e.dataset.port)));
  check('Detect lists the listening ports not configured yet', JSON.stringify(ports) === '[5432]',
    JSON.stringify(ports) + ' ' + JSON.stringify(await ev(() => window.tmuxtogo.manager.services.model.detected)) + ' ' + launcher.urls.slice(-3).join(' '));
  await sbClick('.svc-detected [data-port="5432"] .svc-use');
  const pre = await ev(() => {
    const r = document.querySelector('tmuxtogo-sidebar').shadowRoot;
    return [r.querySelector('.svc-in-name')?.value, r.querySelector('.svc-in-port')?.value];
  });
  check('Detect\'s + Add prefills the form with the port', pre[1] === '5432' && pre[0] === 'port-5432', JSON.stringify(pre));
  await sbFill({ '.svc-in-name': 'pg' });
  await sbClick('.svc-save');
  await waitFor(() => /"pg"/.test(option()), 5000);
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await waitFor(async () => (await group())?.includes('pg'), 4000);
  await sbClick('.svc-row[data-service="pg"] .svc-remove');
  const removed = await waitFor(() => !/"pg"/.test(option()) && /"nb"/.test(option()), 5000);
  check('Remove drops only that entry', removed !== null, option());
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await waitFor(async () => JSON.stringify(await group()) === '["nb","web"]', 4000);
  check('the group lists what the launcher reports', JSON.stringify(await group()) === '["nb","web"]', JSON.stringify(await group()));

  // ---- 4. a frameable service: iframe over the focused pane, a visit ----------------------
  await sbClick('.svc-row[data-service="nb"]:not(.svc-inst-row) .svc-pick');
  const cov = await waitFor(() => ev(() => !!window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover iframe')), 4000);
  check('a frameable service opens as an iframe over the focused pane', cov !== null);
  const src = await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover iframe')?.src);
  check('…at its local address', src === 'http://127.0.0.1:18181/', src);
  const framed = await waitFor(async () => {
    const f = page.frames().find((fr) => fr.url().startsWith('http://127.0.0.1:18181'));
    return f && /stub service 18181/.test(await f.textContent('#stub'));
  }, 6000);
  check('…and the service draws in it', framed !== null);
  // ---- 4b. the bar's address field (item 289) -------------------------------------------------
  const bar = () => ev(() => {
    const c = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover');
    const a = c?.querySelector('.svc-addr');
    const m = c?.querySelector('.svc-msg');
    return c && { name: c.querySelector('.svc-name').textContent, addr: a.value, title: a.title, msg: m.hidden ? '' : m.textContent,
      fits: a.scrollWidth <= a.clientWidth + 1, room: a.clientWidth };
  });
  const framePath = () => { const f = page.frames().find((fr) => fr.url().startsWith('http://127.0.0.1:18181')); return f ? new globalThis.URL(f.url()).pathname + new globalThis.URL(f.url()).search : null; };
  const b0 = await waitFor(async () => (await bar())?.addr === '/', 4000);
  const bs = await bar();
  check('the bar shows the service name and the frame\'s path in an editable field', b0 !== null && /nb/.test(bs.name), JSON.stringify(bs));
  // Navigate inside the frame: a click on a link, the launcher records it, the bar follows on load.
  const fr = () => page.frames().find((f) => f.url().startsWith('http://127.0.0.1:18181'));
  await fr().evaluate(() => { location.href = '/book/chapter-2.html?x=1'; });
  const upd = await waitFor(async () => (await bar())?.addr === '/book/chapter-2.html?x=1', 5000);
  check('navigating in the frame updates the bar (on load, no timer)', upd !== null, JSON.stringify(await bar()));
  const polls = launcher.urls.filter((u) => u.includes('/location')).length;
  await sleep(1500);
  check('…and the bar does not poll', launcher.urls.filter((u) => u.includes('/location')).length === polls);
  check('location queries carry the token and the service name', launcher.urls.some((u) => /\/location\?name=nb&t=svc-tok/.test(u)), launcher.urls.filter((u) => u.includes('/location')).join(' '));
  // A long path ellipsizes from the left; the name stays.
  locations.hold = '/' + 'very-long-directory-name/'.repeat(12) + 'final-page.html';
  await fr().evaluate(() => { location.href = '/x'; });
  await waitFor(async () => /^…/.test((await bar())?.addr || ''), 5000);
  const lb = await bar();
  check('a long path ellipsizes from the left, keeps its tail and the name', /^…/.test(lb.addr) && lb.addr.endsWith('final-page.html') && lb.fits && /nb/.test(lb.name) && lb.title.endsWith('final-page.html'), JSON.stringify(lb));
  delete locations.hold;
  await fr().evaluate(() => { location.href = '/book/chapter-2.html?x=1'; });
  await waitFor(async () => (await bar())?.addr === '/book/chapter-2.html?x=1', 5000);
  // Back / forward: the bar's own list (the frame's history is out of reach).
  const nav = () => ev(() => { const h = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover .svc-head');
    return { back: !h.querySelector('.svc-back').disabled, fwd: !h.querySelector('.svc-forward').disabled }; });
  const click = (cls) => ev((c) => window.tmuxtogo.manager.focusedUnit.region.querySelector(`.service-cover ${c}`).click(), cls);
  await fr().evaluate(() => { location.href = '/hist/second.html'; });
  await waitFor(async () => (await bar())?.addr === '/hist/second.html', 5000);
  let nv = await nav();
  check('◀ is enabled after the frame moved on, ▶ is not', nv.back && !nv.fwd, JSON.stringify(nv));
  await click('.svc-back');
  check('◀ returns the frame to the previous address', await waitFor(async () => (await framePath()) === '/book/chapter-2.html?x=1', 5000) !== null, String(await framePath()));
  check('…and the bar follows', await waitFor(async () => (await bar())?.addr === '/book/chapter-2.html?x=1', 4000) !== null, JSON.stringify(await bar()));
  nv = await nav();
  check('…▶ is now enabled', nv.fwd, JSON.stringify(nv));
  await click('.svc-forward');
  check('▶ goes forward again', await waitFor(async () => (await framePath()) === '/hist/second.html', 5000) !== null, String(await framePath()));
  await waitFor(async () => !(await nav()).fwd, 4000);
  nv = await nav();
  check('…▶ is disabled at the end', !nv.fwd && nv.back, JSON.stringify(nv));
  // A link after going back drops the forward entries.
  await click('.svc-back');
  await waitFor(async () => (await framePath()) === '/book/chapter-2.html?x=1', 5000);
  await waitFor(async () => (await nav()).fwd, 4000);
  await fr().evaluate(() => { location.href = '/hist/branch.html'; });
  await waitFor(async () => (await bar())?.addr === '/hist/branch.html', 5000);
  nv = await nav();
  check('a new address after ◀ drops the forward entries', !nv.fwd && nv.back, JSON.stringify(nv));

  // Typing a path and Enter navigates the frame.
  const typeIn = async (text, key = 'Enter') => {
    await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover .svc-addr').focus());
    await page.keyboard.press('Control+A');
    await page.keyboard.type(text);
    if (key) await page.keyboard.press(key);
  };
  await typeIn('/typed/page.html?q=2');
  const went = await waitFor(async () => (await framePath()) === '/typed/page.html?q=2', 5000);
  check('a typed path and Enter navigate the frame to it', went !== null, String(await framePath()));
  check('…and the bar shows it', await waitFor(async () => (await bar())?.addr === '/typed/page.html?q=2', 4000) !== null, JSON.stringify(await bar()));
  await typeIn('http://127.0.0.1:18181/full/addr.html');
  check('a full address on the service\'s origin navigates too', await waitFor(async () => (await framePath()) === '/full/addr.html', 5000) !== null, String(await framePath()));
  // Item 325: the launcher sees requests, which carry no #fragment; the bar keeps the one asked for.
  await typeIn('/frag/page.html#sec-2');
  check('325: a typed address with a #fragment shows it in the bar after the load, and ◀ ▶ keep it',
    await waitFor(async () => (await framePath()) === '/frag/page.html', 5000) !== null
    && await waitFor(async () => (await bar())?.title === '/frag/page.html#sec-2', 4000) !== null, JSON.stringify(await bar()));
  await sleep(800);
  check('325: …and it is still there once the load\'s answer has been handled', (await bar())?.title === '/frag/page.html#sec-2', JSON.stringify(await bar()));
  await typeIn('/full/addr.html');
  await waitFor(async () => (await framePath()) === '/full/addr.html', 5000);
  await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover .svc-back').click());
  await sleep(800);
  check('325: ◀ back to it shows the #fragment again', (await bar())?.title === '/frag/page.html#sec-2', JSON.stringify(await bar()));
  await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover .svc-forward').click());
  await waitFor(async () => (await framePath()) === '/full/addr.html' && (await bar())?.title === '/full/addr.html', 5000);
  // Off-origin: refused with a short message, the frame stays.
  const before = await framePath();
  await typeIn('https://example.com/elsewhere');
  const refused = await waitFor(async () => /nb/.test((await bar())?.msg || ''), 3000);
  check('an address on another origin is refused with a short message', refused !== null && (await framePath()) === before, JSON.stringify(await bar()) + ' ' + (await framePath()));
  // Escape restores.
  await page.keyboard.press('Escape');
  const esc = await waitFor(async () => { const b = await bar(); return b.addr === '/full/addr.html' && b.msg === ''; }, 3000);
  check('Escape restores the current address and clears the message', esc !== null, JSON.stringify(await bar()));
  await typeIn('/half-typed', null);
  await page.keyboard.press('Escape');
  check('Escape after typing restores', await waitFor(async () => (await bar()).addr === '/full/addr.html', 3000) !== null, JSON.stringify(await bar()));
  // The open button opens the current address, not the root.
  await ev(() => { window.__opened.length = 0; window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover .svc-open').click(); });
  const op = await ev(() => window.__opened.slice());
  check('the open button opens the current address, not the service root', op.length === 1 && /\/full\/addr\.html$/.test(new globalThis.URL(op[0].u).searchParams.get('to') || op[0].u), JSON.stringify(op));
  // The root says color-scheme: dark (scrollbars); WebKit hands that to a frame as its prefers-color-scheme
  // (a service drew its dark theme under the cream terminal theme). The frame element must say 'light dark'.
  // Headless Chromium does not show the symptom, so the element's computed value is checked as well.
  const frameScheme = await ev(() => getComputedStyle(window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover iframe')).colorScheme);
  check('the service frame element has color-scheme: light dark (the root\'s dark must not reach the service)', frameScheme === 'light dark', frameScheme);
  // Color scheme (user report): the service sees the system preference, light and dark.
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await sleep(200);
    const top = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
    const inner = await fr().evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
    check(`a service's prefers-color-scheme follows the system (${scheme})`, top === (scheme === 'dark') && inner === top, `top=${top} frame=${inner}`);
  }
  await page.emulateMedia({ colorScheme: null });

  const NB = `svcinst:${(await instIds('nb'))[0]}`;
  check('Open made one instance, listed above the registered services', (await instIds('nb')).length === 1 && JSON.stringify((await instRows()).map((r) => r.service)) === '["nb"]'
    && await ev(() => { const g = document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.services-group');
      return g.querySelector('.svc-inst-row').compareDocumentPosition(g.querySelector('.svc-row:not(.svc-inst-row)')) & Node.DOCUMENT_POSITION_FOLLOWING; }));
  check('it is a visit: a recents tab', await ev((id) => window.tmuxtogo.manager.toolbar.recent.some((t) => t.id === id && t.kind === 'svcinst'), NB));
  check('…the focused item is the instance', await ev((id) => window.tmuxtogo.manager.focusedItem()?.id === id, NB));
  // Item 290: one active item — with a service focused only its tab is active, not the window under it.
  check('…only the service tab is active (no window tab)', await waitFor(() => ev((id) => {
    const m = window.tmuxtogo.manager; m._refreshToolbar();
    const act = m.toolbar.recent.filter((t) => t.active).map((t) => t.id);
    return act.length === 1 && act[0] === id;
  }, NB), 3000) !== null);
  check('…an Exposé tile', await ev((id) => window.tmuxtogo.manager.exposeItems().some((e) => e.item.id === id && e.lines.join(' ').includes('127.0.0.1:18181')), NB));
  check('…a stop on the last-used walk', await ev((id) => window.tmuxtogo.manager.mruWalkOrder().order.some((e) => e.id === id), NB));
  check('…and in Last used', await ev((id) => window.tmuxtogo.manager.lastUsedWindows().some((e) => e.id === id && e.kind === 'svcinst'), NB));
  const stored = await waitFor(() => tmux('show-options', '-g').includes(NB), 5000);
  check('the recents tab is stored as its item ref (svcinst:<id>) in the shared state', stored !== null);

  // ---- 5. × keeps the service; a window picked there closes the tab ------------------------
  await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover .svc-close').click());
  check('bar ×: the pane leaves the service (next view)', await ev(() => !window.tmuxtogo.manager.focusedUnit.serviceCover));
  check('…the instance stays: open, listed in Last used and in Exposé', await ev((id) => { const m = window.tmuxtogo.manager; return m.services.instances.all().some((i) => `svcinst:${i.id}` === id) && m.lastUsedWindows().some((e) => e.id === id) && m.exposeItems().some((e) => e.item.id === id); }, NB));
  check('…and the service keeps running', await ping(18181));
  await ev(() => window.tmuxtogo.manager.services.openNew('nb'));
  await waitFor(() => ev(() => !!window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover')), 3000);
  await ev(() => {
    const m = window.tmuxtogo.manager;
    const u = m.focusedUnit;
    const other = (u.layout.windows || []).find((w) => w.id !== u.layout.activeWindowId) || u.layout.windows[0];
    m.goToWindowIn(u, other.id, m.logicalSession(u));
  });
  check('a window picked in that pane hides the service (it stays open, item 292)', await waitFor(() => ev(() => !window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"]')?.dataset.shown?.startsWith('1') && !!window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"]')), 3000) !== null);
  await ev(() => window.tmuxtogo.manager.services.closeInstancesOf('nb'));

  // ---- 5b. item 292: an opened service stays resident until closed ---------------------------
  tmux('set-option', '-g', '@ttg_services', JSON.stringify([...JSON.parse(option() || '[]'), { name: 'nc', port: 18183 }]));
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await waitFor(() => ev(() => !!window.tmuxtogo.manager.services.model.byName('nc')), 4000);
  const pick = (n) => ev((n) => { const m = window.tmuxtogo.manager; m.pickItem(m.services.ensureItem(n)); }, n);
  const shownCover = (n) => ev((n) => { const c = window.tmuxtogo.manager.focusedUnit.region.querySelector(`.service-cover[data-service-name="${n}"]`); return !!c && c.dataset.shown !== '0'; }, n);
  const barOf = (n) => ev((n) => { const c = window.tmuxtogo.manager.focusedUnit.region.querySelector(`.service-cover[data-service-name="${n}"]`);
    return c && { addr: c.querySelector('.svc-addr').value, back: !c.querySelector('.svc-back').disabled }; }, n);
  const pathOf = (port) => { const f = page.frames().find((x) => x.url().startsWith(`http://127.0.0.1:${port}`)); return f ? new globalThis.URL(f.url()).pathname : null; };
  await pick('nb');
  await waitFor(async () => (await barOf('nb'))?.addr === '/', 5000);
  await ev(() => { const f = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"] iframe');
    f.__mark = 'first'; f.__loads = 0; f.addEventListener('load', () => { f.__loads++; }); });
  await page.frames().find((f) => f.url().startsWith('http://127.0.0.1:18181')).evaluate(() => { location.href = '/res/two.html'; });
  check('292: navigating inside the service moves the bar', await waitFor(async () => (await barOf('nb'))?.addr === '/res/two.html', 5000) !== null, JSON.stringify(await barOf('nb')));
  const snap = () => ev(() => { const f = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"] iframe'); return { mark: f.__mark, loads: f.__loads, src: f.getAttribute('src') }; });
  const before292 = await snap();
  await pick('nc');
  await waitFor(async () => (await barOf('nc'))?.addr === '/', 5000);
  check('292: picking another service shows it', await shownCover('nc'));
  const hid = await ev(() => { const c = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"]');
    return c && { vis: getComputedStyle(c).visibility, pe: getComputedStyle(c).pointerEvents, inert: c.inert, aria: c.getAttribute('aria-hidden'), shown: c.dataset.shown }; });
  check('292: …and the first stays open, hidden (invisible, no pointer, inert, out of the accessibility tree)', hid && hid.vis === 'hidden' && hid.pe === 'none' && hid.inert === true && hid.aria === 'true', JSON.stringify(hid));
  await ev(() => {
    const m = window.tmuxtogo.manager; const u = m.focusedUnit;
    const other = (u.layout.windows || []).find((w) => w.id !== u.layout.activeWindowId) || u.layout.windows[0];
    m.goToWindowIn(u, other.id, m.logicalSession(u));
  });
  await waitFor(async () => !(await shownCover('nc')), 3000);
  check('292: picking a tmux window hides the second too, both stay open', !(await shownCover('nb')) && !(await shownCover('nc')) && await ev(() => !!document.querySelector('.service-cover[data-service-name="nb"]') && !!document.querySelector('.service-cover[data-service-name="nc"]')));
  await pick('nb');
  await waitFor(() => shownCover('nb'), 3000);
  await sleep(1200);
  const after292 = await snap();
  check('292: picking the first again shows the same frame (same element)', after292.mark === 'first', JSON.stringify(after292));
  check('292: …no reload (no new load event, src unchanged)', after292.loads === before292.loads && after292.src === before292.src, JSON.stringify({ before292, after292 }));
  check('292: …at the same address (frame and bar)', (await pathOf(18181)) === '/res/two.html' && (await barOf('nb'))?.addr === '/res/two.html', `${await pathOf(18181)} ${JSON.stringify(await barOf('nb'))}`);
  check('292: …and ◀ is still there', (await barOf('nb'))?.back === true);
  await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"] .svc-back').click());
  check('292: ◀ returns to the first page', await waitFor(async () => (await pathOf(18181)) === '/' && (await barOf('nb'))?.addr === '/', 5000) !== null, `${await pathOf(18181)} ${JSON.stringify(await barOf('nb'))}`);
  await ev(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"] .svc-close').click());
  check('292: bar × hides the frame, it stays open (no longer removed)', await ev(() => { const c = document.querySelector('.service-cover[data-service-name="nb"]'); return !!c && c.dataset.shown === '0' && !window.tmuxtogo.manager.focusedUnit.serviceCover; }));
  await pick('nb');
  await waitFor(() => shownCover('nb'), 3000);
  check('292: reopening after bar × shows the same frame, history kept', await ev(() => !!document.querySelector('.service-cover[data-service-name="nb"] iframe').__mark));
  // Only a kill (the sidebar row's ×, closeInstance) removes the frame.
  await ev(() => { const s = window.tmuxtogo.manager.services; for (const i of s.instances.byService('nb')) s.closeInstance(i.id); });
  check('292: kill removes the frame', await ev(() => !document.querySelector('.service-cover[data-service-name="nb"]')));
  await pick('nb');
  await waitFor(() => shownCover('nb'), 3000);
  await waitFor(async () => (await barOf('nb'))?.addr === '/', 5000);
  const reopened = await ev(() => { const f = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover[data-service-name="nb"] iframe'); return { mark: f.__mark || null }; });
  check('292: reopening after a kill starts fresh at the root with no history', reopened.mark === null && (await pathOf(18181)) === '/' && (await barOf('nb'))?.back === false, JSON.stringify({ reopened, back: await barOf('nb') }));
  await ev(() => { window.tmuxtogo.manager.services.closeInstancesOf('nb'); });
  tmux('set-option', '-g', '@ttg_services', JSON.stringify(JSON.parse(option()).filter((x) => x.name !== 'nc')));
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  check('292: a service removed from the configuration closes its frame', await waitFor(() => ev(() => !document.querySelector('.service-cover[data-service-name="nc"]') && window.tmuxtogo.manager.services.instances.byService('nc').length === 0), 4000) !== null);

  // ---- 5c. item 292 step 2: instances ------------------------------------------------------------
  await ev(() => window.tmuxtogo.manager.services.closeInstancesOf('nb'));
  const regOpen = (n) => sbClick(`.svc-row[data-service="${n}"]:not(.svc-inst-row) .svc-pick`);
  const coverOf = (id) => `.service-cover[data-service="${id}"]`;
  const frameOf = async (id) => { const h = await page.$(coverOf(id) + ' iframe'); return h ? h.contentFrame() : null; };
  const pathIn = async (id) => { const f = await frameOf(id); return f ? new globalThis.URL(f.url()).pathname : null; };
  const barAddr = (id) => ev((sel) => document.querySelector(sel + ' .svc-addr')?.value ?? null, coverOf(id));
  await regOpen('nb');
  await waitFor(async () => (await instIds('nb')).length === 1, 4000);
  await regOpen('nb');
  await waitFor(async () => (await instIds('nb')).length === 2, 4000);
  const [A1, A2] = await instIds('nb');
  const rows0 = await instRows();
  check('292b: opening the same service twice lists two instances above the registered services', rows0.length === 2 && rows0.every((r) => r.service === 'nb')
    && rows0.map((r) => r.name).join('|') === 'nb|nb 2', JSON.stringify(rows0));
  check('292b: …and the registered row stays (never highlighted, no pin)', await ev(() => {
    const r = document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-row[data-service="nb"]:not(.svc-inst-row)');
    return !!r && !r.classList.contains('active') && !r.querySelector('.svc-pin');
  }));
  check('292b: the second instance is the one shown and highlighted', (await instRows()).find((r) => r.active)?.id === A2
    && await ev((id) => window.tmuxtogo.manager.focusedItem()?.id === `svcinst:${id}`, A2));
  await waitFor(async () => (await pathIn(A2)) === '/' && (await pathIn(A1)) === '/', 5000);
  // Navigate the second; the first keeps its address.
  await (await frameOf(A2)).evaluate(() => { location.href = '/inst/two.html'; });
  check('292b: navigating one instance moves its own address', await waitFor(async () => (await barAddr(A2)) === '/inst/two.html', 5000) !== null, String(await barAddr(A2)));
  check('292b: …the other keeps its address (frame and bar)', (await pathIn(A1)) === '/' && (await barAddr(A1)) === '/', `${await pathIn(A1)} ${await barAddr(A1)}`);
  check('292b: …and the instance\'s saved path follows', await ev((id) => window.tmuxtogo.manager.services.instances.get(id).path, A2) === '/inst/two.html');
  // Rename one (this instance only).
  await ev(async (id) => { const sb = document.querySelector('tmuxtogo-sidebar'); const b = sb.shadowRoot.querySelector(`.svc-inst-row[data-instance="${id}"] .svc-pick`);
    b.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await sb.updateComplete; }, A2);
  await waitFor(() => ev(() => !!document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-rename')), 3000);
  await page.locator('tmuxtogo-sidebar .svc-rename').fill('Reading list');
  await page.keyboard.press('Enter');
  await waitFor(async () => (await instRows()).some((r) => /Reading list/.test(r.name)), 3000);
  const rows1 = await instRows();
  check('292b: rename changes only that instance (double-click, type, Enter)', rows1.find((r) => r.id === A2)?.name === 'Reading list' && rows1.find((r) => r.id === A1)?.name === 'nb', JSON.stringify(rows1));
  check('292b: …its bar and recents tab carry the new name', await waitFor(() => ev((id) => {
    const m = window.tmuxtogo.manager; const c = document.querySelector(`.service-cover[data-service="${id}"] .svc-name`);
    return /Reading list/.test(c?.textContent || '') && m.recentItems.some((e) => e.id === `svcinst:${id}` && e.name === 'Reading list'); }, A2), 3000) !== null);
  // Escape cancels a rename.
  await ev(async (id) => { const sb = document.querySelector('tmuxtogo-sidebar'); sb.shadowRoot.querySelector(`.svc-inst-row[data-instance="${id}"] .svc-pick`)
    .dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); await sb.updateComplete; }, A1);
  await waitFor(() => ev(() => !!document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.svc-rename')), 3000);
  await page.locator('tmuxtogo-sidebar .svc-rename').fill('zzz');
  await page.keyboard.press('Escape');
  await sleep(200);
  check('292b: Escape cancels a rename', (await instRows()).find((r) => r.id === A1)?.name === 'nb');
  // Reorder: drag the second above the first.
  const rowSel = (id) => `tmuxtogo-sidebar .svc-inst-row[data-instance="${id}"]`;
  await page.locator(rowSel(A2)).dragTo(page.locator(rowSel(A1)), { targetPosition: { x: 20, y: 2 } });
  const reordered = await waitFor(async () => (await instRows()).map((r) => r.id).join() === [A2, A1].join(), 3000);
  check('292b: dragging a row reorders the instances', reordered !== null, JSON.stringify((await instRows()).map((r) => r.id)));
  check('292b: …the order is the saved one', await ev(() => window.tmuxtogo.manager.services.instances.all().map((i) => i.id).join()) === [A2, A1].join());
  // Pick from recents highlights the right instance row.
  await ev(() => { const m = window.tmuxtogo.manager; const u = m.focusedUnit; const other = (u.layout.windows || []).find((w) => w.id !== u.layout.activeWindowId) || u.layout.windows[0];
    m.goToWindowIn(u, other.id, m.logicalSession(u)); });
  await waitFor(async () => !(await instRows()).some((r) => r.active), 3000);
  await ev((id) => { const m = window.tmuxtogo.manager; m.pickItem(m.recentItems.find((e) => e.id === `svcinst:${id}`)); }, A1);
  await waitFor(async () => (await instRows()).find((r) => r.active)?.id === A1, 3000);
  const rows2 = await instRows();
  check('292b: a pick from recents shows that instance and highlights its row only', rows2.filter((r) => r.active).map((r) => r.id).join() === A1
    && await ev((id) => { const c = document.querySelector(`.service-cover[data-service="${id}"]`); return !!c && c.dataset.shown === '1'; }, A1)
    && await ev((id) => document.querySelector(`.service-cover[data-service="${id}"]`).dataset.shown === '0', A2), JSON.stringify(rows2));
  check('292b: …the tab strip has one active tab, that instance\'s', await ev((id) => { const m = window.tmuxtogo.manager; m._refreshToolbar();
    const a = m.toolbar.recent.filter((t) => t.active).map((t) => t.id); return a.length === 1 && a[0] === `svcinst:${id}`; }, A1));
  // Two instances hold the same service but are two items everywhere: Exposé and the walk.
  check('292b: both instances are Exposé tiles and stops on the walk, the registered service neither', await ev(([a, b]) => {
    const m = window.tmuxtogo.manager; const ex = m.exposeItems().map((e) => e.item.id); const walk = m.mruWalkOrder().order.map((e) => e.id);
    return [a, b].every((i) => ex.includes(`svcinst:${i}`) && walk.includes(`svcinst:${i}`)) && !ex.includes('service:nb') && !walk.includes('service:nb'); }, [A1, A2]));
  // Navigate the first, then reload: both come back at their paths, in order, with their names.
  await (await frameOf(A1)).evaluate(() => { location.href = '/inst/one.html'; });
  await waitFor(async () => (await barAddr(A1)) === '/inst/one.html', 5000);
  await waitFor(() => ev((ids) => { const i = window.tmuxtogo.manager.services.instances; return ids[0] && i.get(ids[0]).path === '/inst/one.html'; }, [A1]), 4000);
  await waitFor(() => tmux('show-options', '-g').includes('/inst/one.html'), 6000);
  await sleep(600);
  await page.reload();
  await page.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await openSidebar();
  const back = await waitFor(async () => (await instRows())?.length === 2, 8000);
  const rows3 = await instRows();
  check('292b: a reload brings both instances back, in order, with their names', back !== null && rows3.map((r) => r.id).join() === [A2, A1].join()
    && rows3[0].name.includes('Reading list'), JSON.stringify(rows3));
  await ev((id) => { const m = window.tmuxtogo.manager; m.pickItem(m.services.items().find((e) => e.id === `svcinst:${id}`)); }, A1);
  const p1 = await waitFor(async () => (await pathIn(A1)) === '/inst/one.html', 6000);
  await ev((id) => { const m = window.tmuxtogo.manager; m.pickItem(m.services.items().find((e) => e.id === `svcinst:${id}`)); }, A2);
  const p2r = await waitFor(async () => (await pathIn(A2)) === '/inst/two.html', 6000);
  check('292b: …each frame is re-created at its saved path', p1 !== null && p2r !== null, `${await pathIn(A1)} ${await pathIn(A2)}`);
  // × closes one instance only.
  await sbClick(`.svc-inst-row[data-instance="${A1}"] .svc-close`);
  await waitFor(async () => (await instRows()).length === 1, 3000);
  check('292b: × on an instance row closes that instance only; the other stays, its frame untouched',
    (await instRows()).map((r) => r.id).join() === A2 && !(await page.$(coverOf(A1))) && !!(await page.$(coverOf(A2))) && (await pathIn(A2)) === '/inst/two.html');
  check('292b: …the service keeps running and stays registered', await ping(18181) && JSON.stringify(await group()) === '["nb","web"]');
  check('292b: …its recents tab went with it', await ev((id) => !window.tmuxtogo.manager.recentItems.some((e) => e.id === `svcinst:${id}`), A1));
  await ev(() => window.tmuxtogo.manager.services.closeInstancesOf('nb'));
  // Deleting a registered service closes its instances, after a question when any are open.
  tmux('set-option', '-g', '@ttg_services', JSON.stringify([...JSON.parse(option() || '[]'), { name: 'nc', port: 18183 }]));
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await waitFor(() => ev(() => !!window.tmuxtogo.manager.services.model.byName('nc')), 4000);
  await waitFor(async () => (await group())?.includes('nc'), 4000);
  await regOpen('nc');
  await waitFor(async () => (await instIds('nc')).length === 1, 4000);
  await sbClick('.svc-row[data-service="nc"]:not(.svc-inst-row) .svc-remove');
  const asked = await waitFor(() => ev(() => document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.ttg-confirm.show')), 3000);
  check('292b: removing a service with an open instance asks first, nothing removed yet', asked !== null && /open view/.test(await ev(() => document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.ttg-confirm').textContent))
    && /"nc"/.test(option()) && (await instIds('nc')).length === 1);
  await ev(() => { [...document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelectorAll('.ttg-confirm button')].find((b) => /Remove/.test(b.textContent))?.click(); });
  const gone = await waitFor(() => !/"nc"/.test(option()), 5000);
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  check('292b: confirming removes the service and closes its instance', gone !== null && await waitFor(async () => (await instIds('nc')).length === 0 && (await instRows()).length === 0, 4000) !== null);
  await ev(() => window.tmuxtogo.manager.services.closeInstancesOf('nb'));

  // ---- 5b. (item 298) ports: same port shows nothing, a taken one shows the mismatch line ----
  const notes = () => ev(() => [...document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelectorAll('.services-group .svc-mismatch')]
    .map((n) => ({ s: n.dataset.service, t: n.textContent.trim() })));
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  check('298: services on their remote port show no port line', (await notes()).length === 0, JSON.stringify(await notes()));
  taken.add(18182);   // the fake launcher: 18182 is occupied here, so "web" sits elsewhere
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  const n1 = await waitFor(async () => (await notes()).length === 1, 4000);
  const nn = await notes();
  check('298: a taken port shows "Port differs: links to <R> won\'t open" on that row only',
    n1 !== null && nn[0].s === 'web' && nn[0].t === "Port differs: links to 18182 won't open", JSON.stringify(nn));
  taken.delete(18182);
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  check('298: the line goes when the ports match again', await waitFor(async () => (await notes()).length === 0, 4000) !== null);

  // ---- 6. not frameable: a new browser tab ---------------------------------------------------
  await ev(() => { window.__opened.length = 0; });
  await sbClick('.svc-row[data-service="web"]:not(.svc-inst-row) .svc-pick');
  await sleep(300);
  const opened = await ev(() => window.__opened.slice());
  check('a service that cannot be framed opens in a new browser tab', opened.length === 1 && opened[0].u === 'http://127.0.0.1:18182/' && opened[0].t === '_blank',
    JSON.stringify(opened) + ' ' + JSON.stringify(await ev(() => window.tmuxtogo.manager.services.model.services)) + ' ' + option());
  check('…with no iframe', await ev(() => !document.querySelector('.service-cover')));
  check('…and it makes no instance (nothing to hold) and no recents tab', await ev(() => window.tmuxtogo.manager.services.instances.byService('web').length === 0 && !window.tmuxtogo.manager.toolbar.recent.some((t) => t.title === 'web' || t.name === 'web')));

  // ---- 7. Pinned ---------------------------------------------------------------------------
  const pipTile = (id) => ev((id) => {
    const t = window.tmuxtogo.manager.pip.shadowRoot?.querySelector(`.ptile[data-window="${id}"]`);
    return t ? { name: t.querySelector('.plabel .name')?.textContent || '', svc: t.classList.contains('svc'),
      text: [...t.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent).join('\n') } : null;
  }, id);
  await ev(() => window.tmuxtogo.manager.services.openNew('nb'));
  const BARE = (await instIds('nb'))[0];
  const NB7 = `svcinst:${BARE}`;
  await sbClick(`.svc-inst-row[data-instance="${BARE}"] .svc-pin`);
  check('a service row\'s pin pins it', await waitFor(() => ev((id) => window.tmuxtogo.manager.pip.hasWindow(id), NB7), 3000) !== null);
  check('…the row\'s pin shows it is pinned', await waitFor(() => ev((bare) => document.querySelector('tmuxtogo-sidebar').shadowRoot
    .querySelector(`.svc-inst-row[data-instance="${bare}"] .svc-pin`)?.getAttribute('aria-pressed') === 'true', BARE), 3000) !== null);
  await ev(() => { const p = window.tmuxtogo.manager.pip; if (p.hidden) p.setHidden(false); });
  const tileOk = await waitFor(async () => { const t = await pipTile(NB7); return t && t.svc && t.name.includes('nb') && t.text.includes('127.0.0.1:18181'); }, 4000);
  check('…a tile in the pinned bar with its name and address', tileOk !== null, JSON.stringify(await pipTile(NB7)));
  // Item 354: the tile is a designed card until the service gives a picture, then the picture.
  const artOf = (id) => ev((id) => { const a = window.tmuxtogo.manager.pip.shadowRoot?.querySelector(`.ptile[data-window="${id}"] .svc-art`);
    return a ? { kind: a.dataset.kind, img: a.querySelector('img')?.getAttribute('src') || '', text: a.textContent } : null; }, id);
  const card7 = await waitFor(async () => { const a = await artOf(NB7); return a && a.kind === 'card' && a.text.includes('127.0.0.1:18181'); }, 3000);
  check('354: nothing captured: the tile is a designed card with the name and address', card7 !== null, JSON.stringify(await artOf(NB7)));
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await ev((m) => window.postMessage({ tmuxtogo: 'snapshot', image: m }, '*'), PNG);
  await sleep(300);
  check('354: a snapshot message from the page itself (not the service frame) is refused', (await artOf(NB7)).kind === 'card');
  await ev(([b, img]) => window.tmuxtogo.manager.services.shots.put(b, img), [BARE, PNG]);
  const img7 = await waitFor(async () => { const a = await artOf(NB7); return a && a.kind === 'image' && a.img === PNG; }, 3000);
  check('354: a stored picture replaces the card in the pinned tile', img7 !== null, JSON.stringify(await artOf(NB7)));
  check('354: …and in the Exposé tile', await ev((id) => window.tmuxtogo.manager.exposeItems().some((e) => e.item.id === id && e.image.startsWith('data:image/png')), NB7));
  check('354: …kept in the page storage', await ev(() => (localStorage.getItem('ttg-service-shots') || '').includes('data:image/png')));
  check('…stored as its item ref in the shared pinned set', await waitFor(() => pipWins().includes(NB7), 4000) !== null, JSON.stringify(pipWins()));
  check('…and not asked of the capture cache (a service has no screen)',
    await ev((id) => !window.tmuxtogo.manager.captureCache.get?.(id), NB7));
  await ev((id) => window.tmuxtogo.manager.pip._activate(id), NB7);
  check('a tap on the pinned tile shows the service (iframe over the focused pane)',
    await waitFor(() => ev((bare) => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover')?.dataset.service === bare, BARE), 3000) !== null);
  check('…and the pin button says the shown service is pinned', await ev(() => window.tmuxtogo.manager.toolbar.previewHasFocused === true));
  await ev(() => window.tmuxtogo.manager.toggleFocusedInPreview());
  check('⌃⌥I over the shown service unpins it', await waitFor(() => ev((id) => !window.tmuxtogo.manager.pip.hasWindow(id), NB7), 3000) !== null);
  check('…and it leaves the shared pinned set', await waitFor(() => !pipWins().includes(NB7), 4000) !== null, JSON.stringify(pipWins()));
  await ev(() => window.tmuxtogo.manager.toggleFocusedInPreview());
  check('⌃⌥I over the shown service pins it again', await waitFor(() => ev((id) => window.tmuxtogo.manager.pip.hasWindow(id), NB7), 3000) !== null);
  await ev(() => window.tmuxtogo.manager.services.hide(window.tmuxtogo.manager.focusedUnit));

  // ---- 8. the launcher goes away -------------------------------------------------------------
  launcher.on = false;
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  // One failed ask keeps the list (item: a poll that fails once is not "no launcher"); the second in a row is.
  check('launcher gone: one failed ask keeps the group', (await group()) !== null);
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  await ev(() => window.tmuxtogo.manager._refreshToolbar());
  await sleep(200);
  check('launcher gone: the Services group hides', (await group()) === null);
  check('launcher gone: service tabs hide, entries kept for its return',
    await ev((id) => {
      const m = window.tmuxtogo.manager;
      return !m.toolbar.recent.some((t) => t.kind === 'svcinst') && m.recentItems.some((e) => e.id === id);
    }, NB7));
  check('launcher gone: no service tiles or stops',
    await ev(() => !window.tmuxtogo.manager.exposeItems().some((e) => /^(service|svcinst)$/.test(e.item.kind))
      && !window.tmuxtogo.manager.mruWalkOrder().order.some((e) => /^(service|svcinst)$/.test(e.kind))));
  check('launcher gone: the pinned service\'s tile goes', await waitFor(async () => !(await pipTile(NB7))
    && !(await ev((id) => window.tmuxtogo.manager.pip.hasWindow(id), NB7)), 3000) !== null);
  // Any pin edit now writes the set again: the service entry must ride along untouched.
  await ev(() => { const m = window.tmuxtogo.manager; m.pip.addWindow(m.focusedUnit.layout.activeWindowId, {}); });
  await sleep(1200);
  check('…its stored entry is kept for the launcher\'s return (carried through a pin edit)', pipWins().includes(NB7), JSON.stringify(pipWins()));
  launcher.on = true;
  await ev(() => window.tmuxtogo.manager.services.model.refresh());
  check('launcher back: the instance is still listed (it was never closed)', (await instIds('nb')).length === 1);
  check('launcher back: the pinned service\'s tile returns',
    await waitFor(async () => { const t = await pipTile(NB7); return t && t.text.includes('127.0.0.1:18181'); }, 4000) !== null);
  await ev(() => { const m = window.tmuxtogo.manager; for (const id of [...m.pip.allWindowIds()]) m.pip.removeWindow(id); m.services.closeInstancesOf('nb'); });

  // ---- 9. item 287b: an adopted tmuxtogo's token survives a reload; a stale one says so ---------
  {
    const KEY = 'ttg-launch-token';
    const LONG = 'T'.repeat(43);
    const p2 = await ctx.newPage();
    p2.on('pageerror', (e) => console.log('pageerror:', e.message));
    const seen = [];
    await p2.route(CONFIG_ROUTE, async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, "var tmuxtogo_launch_token = '';");
      await route.fulfill({ response: res, body });
    });
    await p2.route(/\/_launcher\/services(\?|$)/, async (route) => {
      const u = new globalThis.URL(route.request().url());
      seen.push(u.searchParams.get('t'));
      if (u.searchParams.get('t') !== LONG) return route.fulfill({ status: 403, body: 'token' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { name: 'adopted', port: 18181, path: '', url: 'http://127.0.0.1:18181/', frameable: true, alive: true }]) });
    });
    const names = () => p2.evaluate(async () => {
      const sb = document.querySelector('tmuxtogo-sidebar');
      if (typeof sb.show === 'function') sb.show(); else if ('open' in sb) sb.open = true;
      sb.requestUpdate(); await sb.updateComplete;
      const g = sb.shadowRoot.querySelector('.services-group');
      return g ? { rows: [...g.querySelectorAll('.svc-row[data-service]:not(.svc-inst-row)')].map((r) => r.dataset.service), stale: g.dataset.stale === '1', text: g.textContent } : null;
    });
    const ready = async () => {
      await p2.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
      await p2.evaluate(() => window.tmuxtogo.manager.services.model.refresh());
    };
    await p2.goto(`${URL}#wlt=${LONG}`);
    await ready();
    await waitFor(async () => ((await names())?.rows || []).length === 1, 4000);
    check('287b: opened with #wlt, the services are listed', JSON.stringify((await names())?.rows) === '["adopted"]', JSON.stringify(await names()));
    check('287b: the token is kept for this tab (sessionStorage) and not in localStorage',
      (await p2.evaluate((k) => [sessionStorage.getItem(k), localStorage.getItem(k)], KEY)).join('|') === `${LONG}|`);
    await p2.reload();
    await ready();
    await waitFor(async () => ((await names())?.rows || []).length === 1, 4000);
    check('287b: after a reload (no fragment) the services are still listed', JSON.stringify((await names())?.rows) === '["adopted"]', JSON.stringify(await names()));
    // A stored token from a previous launcher run: refused (403), so say so and forget it.
    await p2.evaluate((k) => sessionStorage.setItem(k, 'S'.repeat(43)), KEY);
    await p2.goto(URL);
    await ready();
    await waitFor(async () => (await names())?.stale === true, 4000);
    const st = await names();
    check('287b: a refused token shows the Services header with the reopen line',
      st && st.stale && /key for this window is out of date/.test(st.text) && st.text.includes('Services'), JSON.stringify(st));
    check('287b: …and the stored token is dropped', (await p2.evaluate((k) => sessionStorage.getItem(k), KEY)) === null);
    await p2.close();
  }

  // ---- 10. a failed poll keeps the list (the app's service region blanked on one failed poll) -------
  {
    const TOK = 'H'.repeat(43);
    const p3 = await ctx.newPage();
    p3.on('pageerror', (e) => console.log('pageerror:', e.message));
    // The host's own token, injected before config.js and not replaceable (the iPhone app's way).
    await p3.addInitScript((t) => { Object.defineProperty(window, 'tmuxtogo_launch_token', { get: () => t, set: () => {}, enumerable: true, configurable: false }); }, TOK);
    let answer = 'ok';
    await p3.route(/\/_launcher\/services(\?|$)/, async (route) => {
      if (answer === 'ok') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([
        { name: 'adopted', port: 18181, path: '', url: 'http://127.0.0.1:18181/', frameable: true, alive: true }]) });
      if (answer === 'net') return route.abort();
      return route.fulfill({ status: Number(answer), body: 'x' });
    });
    const st = () => p3.evaluate(() => { const m = window.tmuxtogo.manager.services.model; return { launcher: m.launcher, n: m.services.length, poll: m.lastPoll, stale: m.stale,
      bridge: window.tmuxtogo.manager.services.launcher ? 1 : 0 }; });
    const ask = async (a) => { answer = a; await p3.evaluate(() => window.tmuxtogo.manager.services.model.refresh()); return st(); };
    await p3.goto(URL);
    await p3.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
    let r = await ask('ok');
    check('poll: the list arrives', r.launcher && r.n === 1 && r.poll === 'ok', JSON.stringify(r));
    r = await ask('502');
    check('poll: one failed poll keeps the list and the items', r.launcher && r.n === 1 && r.bridge === 1 && /^502/.test(r.poll), JSON.stringify(r));
    r = await ask('net');
    check('poll: a network error after a failure is a second in a row and drops it', !r.launcher && r.n === 0, JSON.stringify(r));
    r = await ask('ok');
    check('poll: it comes back with the next answer', r.launcher && r.n === 1, JSON.stringify(r));
    for (const a of ['403', '403', '403']) r = await ask(a);
    check('poll: a 403 under the host\'s own token never drops it (stale is said, the token stays)', r.launcher && r.n === 1 && r.stale && /^403/.test(r.poll), JSON.stringify(r));
    r = await ask('ok');
    check('poll: …and an answer clears stale', r.launcher && !r.stale, JSON.stringify(r));
    await ask('404'); r = await ask('404');
    check('poll: 404 twice is "no launcher"', !r.launcher && r.n === 0 && r.bridge === 0, JSON.stringify(r));
    await p3.close();
  }

  // ---- 11. item 298 step 2: a port mismatch, the dialogue, Fix links, and "left the service" ------
  {
    // 'fx' uses port 18190 on the "remote machine"; it is on 18191 here. The stub stands in for the
    // launcher's private front: with fixLinks on it adds the one tag and serves the real script
    // (pkg/launch/fixlinks.js) with its configuration, and it counts frame navigations.
    const R = 18190; const L = 18191;
    const SCRIPT = require('fs').readFileSync('/src/pkg/launch/fixlinks.js', 'utf8');
    const answer = () => { try { return JSON.parse(option() || '[]').find((s) => s.name === 'fx')?.fixLinks; } catch (e) { return undefined; } };
    let loads = 0; let path = ''; let scriptAsked = 0;
    const front = http.createServer((req, res) => {
      if (req.url === '/__tmuxtogo/fix-links.js') {
        scriptAsked++;
        res.writeHead(200, { 'Content-Type': 'text/javascript' });
        return res.end(SCRIPT.replace('})(__TMUXTOGO_FIX_CONFIG__);', `})(${JSON.stringify({ links: answer() === true, parents: ['http://localhost:8090'], services: [{ r: R, l: L, self: true }] })});`));
      }
      if (req.headers['sec-fetch-dest'] === 'iframe') { loads++; path = req.url; }
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end(`<!doctype html><head><script src="/__tmuxtogo/fix-links.js"></script><title>fx</title></head><body>
        <h1 id="at">${req.url}</h1><a id="jump" href="#install">jump</a> <h2 id="install" style="margin-top:900px">install</h2><a id="remote" href="http://localhost:${R}/next">remote port link</a> <a id="off" href="https://example.invalid/doc">elsewhere</a>
        <button id="push" onclick="history.pushState(null,'','/spa/two')">push</button></body>`);
    });
    front.listen(L, '0.0.0.0');
    const away = stub(18192, {});
    tmux('set-option', '-g', '@ttg_services', JSON.stringify([{ name: 'fx', port: R }]));
    const p4 = await ctx.newPage();
    p4.on('pageerror', (e) => console.log('pageerror:', e.message));
    await p4.addInitScript(() => { window.__opened = []; window.open = (u, t, f) => { window.__opened.push({ u, t, f }); return null; }; });
    await p4.route(CONFIG_ROUTE, async (route) => {
      const res = await route.fetch();
      await route.fulfill({ response: res, body: (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, `var tmuxtogo_launch_token = '${TOKEN}';`) });
    });
    await p4.route(/\/_launcher\/services(\/location)?(\?|$)/, (route) => {
      const u = new globalThis.URL(route.request().url());
      const json = (v) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(v) });
      if (u.pathname.endsWith('/location')) return json({ name: 'fx', path, loads });
      let list = [];
      try { list = JSON.parse(option() || '[]'); } catch (e) { list = []; }
      return json(list.map((s) => ({ name: s.name, port: s.port, path: '', url: `http://127.0.0.1:${L}/`, frameable: true, alive: true,
        remotePort: R, localPort: L, mismatch: true, canFixLinks: true, ...(typeof s.fixLinks === 'boolean' ? { fixLinks: s.fixLinks } : {}) })));
    });
    await p4.goto(URL);
    await p4.waitForFunction(() => window.tmuxtogo?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
    const side = (sel, click = false) => p4.evaluate(async ([sel, click]) => {
      const sb = document.querySelector('tmuxtogo-sidebar');
      if (typeof sb.show === 'function') sb.show(); else if ('open' in sb) sb.open = true;
      sb.requestUpdate(); await sb.updateComplete;
      const el = sb.shadowRoot.querySelector(`.services-group ${sel}`);
      if (el && click) { el.click(); await sb.updateComplete; }
      return el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    }, [sel, click]);
    await p4.evaluate(() => window.tmuxtogo.manager.services.model.refresh());
    await waitFor(async () => (await side('.svc-fix')) !== null, 5000);
    const dlg = await side('.svc-fix');
    check('298: a mismatch shows the dialogue under the service, with its name and ports',
      !!dlg && dlg.startsWith('fx is on a different port here. On the remote machine fx uses port 18190. Here it\'s on 18191')
      && /Each time a fx screen loads, TmuxToGo adds a small script to it\./.test(dlg) && /Fix links Not now You can change this anytime in fx's settings\.$/.test(dlg), String(dlg));
    await p4.evaluate(() => window.tmuxtogo.manager.services.openNew('fx'));
    const frameOf = () => p4.frames().find((f) => /^http:\/\/127\.0\.0\.1:1819[12]/.test(f.url()));
    const at = () => { const f = frameOf(); return f ? f.url() : ''; };
    const fx = () => p4.evaluate(() => { const c = window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover');
      return c && { addr: c.querySelector('.svc-addr').title, left: c.querySelector('.svc-left').hidden ? '' : c.querySelector('.svc-left').textContent.replace(/\s+/g, ' ').trim(),
        back: !c.querySelector('.svc-back').disabled }; });
    const cover = (sel) => p4.evaluate((s) => window.tmuxtogo.manager.focusedUnit.region.querySelector(`.service-cover ${s}`).click(), sel);
    const drawn = () => waitFor(async () => !!(await frameOf()?.$('#remote')), 6000);
    await drawn();
    const tags = () => frameOf().evaluate(() => document.querySelectorAll('script[src="/__tmuxtogo/fix-links.js"]').length);
    // Location only (Fix links off, the default): the script is there but handles no link; it just reports the address.
    check('location-only: off by default the screen carries the one script (location only)', (await tags()) === 1 && scriptAsked > 0 && answer() === undefined, `${await tags()} ${scriptAsked}`);
    // The click comes once the script has reported this document's load (the bar has heard from it).
    await waitFor(() => p4.evaluate(() => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover')?.spoke === true), 6000);
    await sleep(400);
    await frameOf().click('#jump');
    check('location-only: a clicked in-page anchor shows its #fragment in the bar, as a real browser does',
      await waitFor(async () => (await fx()).addr === '/#install', 5000) !== null,
      JSON.stringify(await fx()));
    await frameOf().evaluate(() => { history.back(); });
    check('location-only: …and the address goes back without it', await waitFor(async () => (await fx()).addr === '/', 5000) !== null, JSON.stringify(await fx()));
    check('location-only: …no link is rewritten or blocked', (await frameOf().evaluate(() => document.getElementById('remote').href)) === `http://localhost:${R}/next`);
    await side('.svc-fix-no', true);
    check('298: Not now is stored with the service', await waitFor(() => answer() === false, 5000) !== null, option());
    await p4.evaluate(() => window.tmuxtogo.manager.services.model.refresh());
    check('298: …the dialogue goes, the row keeps its note and a Fix links button',
      await waitFor(async () => (await side('.svc-fix')) === null && /Port differs: links to 18190 won't open ?Fix links/.test(await side('.svc-mismatch') || ''), 5000) !== null, String(await side('.svc-mismatch')));
    await side('.svc-fix-on', true);
    check('298: …which shows the dialogue again', (await side('.svc-fix')) !== null);
    await side('.svc-fix-yes', true);
    check('298: Fix links is stored with the service', await waitFor(() => answer() === true, 5000) !== null, option());
    check('298: …the row says the links are fixed', await waitFor(async () => (await side('.svc-mismatch')) === 'Links fixed (18190 → 18191)' && (await side('.svc-fix')) === null, 6000) !== null, String(await side('.svc-mismatch')));
    check('298: …and the open screen loads again with the one script', await waitFor(async () => (await drawn()) !== null && (await tags()) === 1 && scriptAsked > 0, 8000) !== null, `${scriptAsked}`);
    await sleep(400);
    await frameOf().click('#remote');
    check('298: a link to the remote port opens the local one', await waitFor(() => at() === `http://127.0.0.1:${L}/next`, 5000) !== null, at());
    check('298: …in the bar, with Back, and no "left" notice', await waitFor(async () => { const s = await fx(); return s.addr === '/next' && s.back && !s.left; }, 5000) !== null, JSON.stringify(await fx()));
    await drawn();
    await frameOf().click('#off');
    await sleep(500);
    const opened = await frameOf().evaluate(() => window.__opened);
    check('298: a link to another website opens outside (new tab, noopener); the screen stays',
      opened.length === 1 && opened[0].u === 'https://example.invalid/doc' && opened[0].t === '_blank' && /noopener/.test(opened[0].f) && at() === `http://127.0.0.1:${L}/next`, JSON.stringify(opened) + at());
    const n = loads;
    await frameOf().click('#push');
    check('298: a screen change without a reload updates the bar', await waitFor(async () => (await fx()).addr === '/spa/two', 4000) !== null && loads === n, JSON.stringify(await fx()));
    await cover('.svc-back');
    check('298: …and ◀ goes back from it', await waitFor(() => at() === `http://127.0.0.1:${L}/next`, 5000) !== null, at());
    // The bar judges "left the service" by comparing the launcher's count of screen loads with the
    // one it noted at the load before (cover.loads). That note is made when the answer to the last
    // load arrives, and an answer overtaken by a newer load is dropped. So go away only once the note
    // equals the count: a fixed pause here made this check fail whenever the answer was late.
    check('298: the bar has noted the stub\'s load count before the screen goes away',
      await waitFor(() => p4.evaluate((n) => window.tmuxtogo.manager.focusedUnit.region.querySelector('.service-cover').loads === n, loads), 6000) !== null, `${loads}`);
    await frameOf().evaluate(() => { location.href = 'http://127.0.0.1:18192/away'; });
    check('298: a screen the launcher never saw: "This link left the service" in the bar, with Open in browser and Back',
      await waitFor(async () => /This link left the service ?Open in browser ?Back/.test((await fx()).left), 6000) !== null, JSON.stringify(await fx()));
    await p4.evaluate(() => { window.__opened.length = 0; });
    await cover('.svc-left-open');
    const lo = await p4.evaluate(() => window.__opened.slice());
    check('298: …Open in browser opens the service\'s last screen outside', lo.length === 1 && /\/next$/.test(lo[0].u), JSON.stringify(lo));
    await cover('.svc-left-back');
    check('298: …Back returns to it and the notice goes', await waitFor(async () => at() === `http://127.0.0.1:${L}/next` && !(await fx()).left, 6000) !== null, at() + JSON.stringify(await fx()));
    await side('.svc-edit', true);
    check('298: the service\'s settings say the links are fixed', /Links fixed \(18190 → 18191\) ?Turn off/.test(await side('.svc-fix-set') || ''), String(await side('.svc-fix-set')));
    await side('.svc-fix-off', true);
    check('298: Turn off is stored', await waitFor(() => answer() === false, 5000) !== null, option());
    check('298: …and the screen loads again with the script in location-only mode (no link rewriting)', await waitFor(async () => (await drawn()) !== null && (await tags()) === 1, 8000) !== null
      && (await frameOf().evaluate(() => document.getElementById('remote').href)) === `http://localhost:${R}/next`);
    await p4.evaluate(() => window.tmuxtogo.manager.services.closeInstancesOf('fx'));
    await p4.close();
    front.close(); away.srv.close();
  }

  void mgr; void s1; void s2;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  try { tmux('set-option', '-gu', '@ttg_services'); } catch (e) { /* fine */ }
  await browser.close();
  s1.srv.close(); s2.srv.close(); s3.srv.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
