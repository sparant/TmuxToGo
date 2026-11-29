// Verification driver for remote services on the page (item 106, phase 3:
// resources/js/services.js, service-frames.js, components/services-group.js).
//
// Offline: the real page against a real plain webtmux. The LAUNCHER's HTTP endpoint is
// faked with page.route: /_launcher/services answers from the tmux option @wt_services as
// the page's own edits wrote it (through the real server action, TmuxSetServices 'l'), so
// add / edit / remove are a real round trip through tmux. Two stub services run in this
// process: one that may be framed (port 18181) and one that refuses framing (18182,
// X-Frame-Options: DENY; the fake launcher says frameable:false for it, as the launcher's
// HEAD check would). config.js carries a token, so every launcher query must carry ?t=.
//
// Checks (plan-remote-services "Done when", page cases):
//   1. no launcher: no Services group, no service items in Exposé / the walk, a stored
//      service recents entry draws no tab (and is not forgotten)
//   2. with a launcher: the group lists the services; queries carry ?t=<token>
//   3. add, edit, remove write @wt_services; Detect lists the remote's ports, + Add prefills
//   4. a frameable service opens as an iframe over the focused pane; it is a visit: a recents
//      tab, an Exposé tile, a stop on the last-used walk and in Last used
//   5. × closes the tab and the service keeps running; a window picked there closes it too
//   6. a service that cannot be framed opens in a new browser tab (no iframe)
//   7. the launcher going away hides it all again
const { chromium } = require('playwright');
const http = require('http');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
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
const option = () => { try { return tmux('show-options', '-gqv', '@wt_services'); } catch (e) { return ''; } };

function stub(port, headers) {
  const hits = { n: 0 };
  const srv = http.createServer((req, res) => {
    hits.n++;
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
  try { tmux('set-option', '-gu', '@wt_services'); } catch (e) { /* unset already */ }
  const s1 = stub(18181, {});
  const s2 = stub(18182, { 'X-Frame-Options': 'DENY' });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 }, httpCredentials: { username: 'wt', password: 'wt' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.route('**/config.js', async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/var webtmux_launch_token = '[^']*';/, `var webtmux_launch_token = '${TOKEN}';`);
    await route.fulfill({ response: res, body });
  });
  // The fake launcher: off until `launcher.on`.
  const launcher = { on: false, urls: [] };
  await page.route(/\/_launcher\/services(\/detect)?(\?|$)/, async (route) => {
    const u = new globalThis.URL(route.request().url());
    launcher.urls.push(u.pathname + u.search);
    if (!launcher.on) return route.fulfill({ status: 404, body: 'no launcher' });
    if (u.searchParams.get('t') !== TOKEN) return route.fulfill({ status: 403, body: 'token' });
    if (u.pathname.endsWith('/detect')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ port: 18181 }, { port: 18182 }, { port: 5432 }]) });
    }
    let list = [];
    try { list = JSON.parse(option() || '[]'); } catch (e) { list = []; }
    const out = list.map((s) => ({
      name: s.name, port: s.port, path: s.path || '',
      url: `http://127.0.0.1:${s.port}${s.path || '/'}`,
      frameable: s.port !== 18182, alive: s.port === 18181 || s.port === 18182,
    }));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(out) });
  });
  // window.open is recorded, not followed.
  await page.addInitScript(() => {
    window.__opened = [];
    window.open = (u, t, f) => { window.__opened.push({ u, t, f }); return null; };
  });

  await page.goto(URL);
  await page.waitForFunction(() => window.webtmux?.manager?.units?.[0]?.isConnected?.(), null, { timeout: 20000 });
  await sleep(800);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const mgr = 'window.webtmux.manager';
  const group = () => ev(() => {
    const sb = document.querySelector('webtmux-sidebar');
    const g = sb?.shadowRoot?.querySelector('.services-group');
    return g ? [...g.querySelectorAll('.svc-row[data-service]')].map((r) => r.dataset.service) : null;
  });
  const sbClick = (sel) => ev(async (sel) => {
    const sb = document.querySelector('webtmux-sidebar');
    await sb.updateComplete;
    const el = sb.shadowRoot.querySelector(sel);
    if (!el) return false;
    el.click();
    await sb.updateComplete;
    return true;
  }, sel);
  const sbFill = (vals) => ev(async (vals) => {
    const sb = document.querySelector('webtmux-sidebar');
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
    const sb = document.querySelector('webtmux-sidebar');
    if (typeof sb.show === 'function') sb.show();
    else if ('open' in sb) sb.open = true;
    sb.requestUpdate();
    await sb.updateComplete;
  });

  // ---- 1. no launcher ------------------------------------------------------------------
  await openSidebar();
  await ev(() => window.webtmux.manager.services.model.refresh());
  check('no launcher: services stay off (the query got a 404)', (await ev(() => window.webtmux.manager.services.launcher)) === false
    && launcher.urls.length > 0);
  check('no launcher: no Services group in the Windows sidebar', (await group()) === null);
  // A service entry another browser left in the shared recents: kept, but no tab.
  await ev(() => {
    const m = window.webtmux.manager;
    m.recentItems = [...m.recentItems, { kind: 'service', id: 'service:nb', session: '', index: '◍', name: 'nb' }];
    m._refreshToolbar();
  });
  check('no launcher: a stored service recents entry draws no tab and is kept',
    await ev(() => {
      const m = window.webtmux.manager;
      return !m.visibleRecents().some((e) => e.id === 'service:nb') && m.recentItems.some((e) => e.id === 'service:nb');
    }));
  check('no launcher: no service in the Exposé or on the last-used walk',
    await ev(() => {
      const m = window.webtmux.manager;
      return !m.exposeItems().some((e) => e.item.kind === 'service') && !m.mruWalkOrder().order.some((e) => e.kind === 'service');
    }));

  // ---- 2. a launcher answers -----------------------------------------------------------
  launcher.on = true;
  launcher.urls = [];
  await ev(() => window.webtmux.manager.services.model.refresh());
  await sleep(200);
  check('with a launcher: the Services group shows (empty)', JSON.stringify(await group()) === '[]', JSON.stringify(await group()));
  check('launcher queries carry the page socket token (?t=)', launcher.urls.length > 0 && launcher.urls.every((u) => u.includes(`t=${TOKEN}`)), launcher.urls.join(' '));

  // ---- 3. add / edit / remove / Detect ---------------------------------------------------
  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'nb', '.svc-in-port': '18181', '.svc-in-path': '' });
  await sbClick('.svc-save');
  const added = await waitFor(() => /"nb"/.test(option()), 5000);
  check('Add writes @wt_services through the server action', added !== null, option());
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => JSON.stringify(await group()) === '["nb"]', 4000);
  check('…and the new service is listed', JSON.stringify(await group()) === '["nb"]', JSON.stringify(await group()));

  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'web', '.svc-in-port': '18183', '.svc-in-path': 'app' });
  await sbClick('.svc-save');
  await waitFor(() => /"web"/.test(option()), 5000);
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => (await group())?.length === 2, 4000);
  await sbClick('.svc-row[data-service="web"] .svc-edit');
  await sbFill({ '.svc-in-port': '18182', '.svc-in-path': '' });
  await sbClick('.svc-save');
  const edited = await waitFor(() => { try { return JSON.parse(option()).some((s) => s.name === 'web' && s.port === 18182 && !s.path); } catch (e) { return false; } }, 5000);
  check('Edit rewrites the entry (port, path)', edited !== null, option());
  // A bad entry is refused in the form, nothing written.
  await sbClick('.svc-add');
  await sbFill({ '.svc-in-name': 'bad name', '.svc-in-port': '1' });
  await sbClick('.svc-save');
  check('a bad entry is refused with its reason, nothing written',
    await ev(() => !!document.querySelector('webtmux-sidebar').shadowRoot.querySelector('.svc-err')) && !/bad name/.test(option()));
  await sbClick('.svc-cancel');

  await ev(() => window.webtmux.manager.services.model.refresh());
  await sbClick('.svc-detect');
  await waitFor(() => ev(() => !!document.querySelector('webtmux-sidebar').shadowRoot.querySelector('.svc-detected')), 4000);
  const ports = await ev(() => [...document.querySelector('webtmux-sidebar').shadowRoot.querySelectorAll('.svc-detected [data-port]')].map((e) => Number(e.dataset.port)));
  check('Detect lists the listening ports not configured yet', JSON.stringify(ports) === '[5432]',
    JSON.stringify(ports) + ' ' + JSON.stringify(await ev(() => window.webtmux.manager.services.model.detected)) + ' ' + launcher.urls.slice(-3).join(' '));
  await sbClick('.svc-detected [data-port="5432"] .svc-use');
  const pre = await ev(() => {
    const r = document.querySelector('webtmux-sidebar').shadowRoot;
    return [r.querySelector('.svc-in-name')?.value, r.querySelector('.svc-in-port')?.value];
  });
  check('Detect\'s + Add prefills the form with the port', pre[1] === '5432' && pre[0] === 'port-5432', JSON.stringify(pre));
  await sbFill({ '.svc-in-name': 'pg' });
  await sbClick('.svc-save');
  await waitFor(() => /"pg"/.test(option()), 5000);
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => (await group())?.includes('pg'), 4000);
  await sbClick('.svc-row[data-service="pg"] .svc-remove');
  const removed = await waitFor(() => !/"pg"/.test(option()) && /"nb"/.test(option()), 5000);
  check('Remove drops only that entry', removed !== null, option());
  await ev(() => window.webtmux.manager.services.model.refresh());
  await waitFor(async () => JSON.stringify(await group()) === '["nb","web"]', 4000);
  check('the group lists what the launcher reports', JSON.stringify(await group()) === '["nb","web"]', JSON.stringify(await group()));

  // ---- 4. a frameable service: iframe over the focused pane, a visit ----------------------
  await sbClick('.svc-row[data-service="nb"] .svc-pick');
  const cov = await waitFor(() => ev(() => !!window.webtmux.manager.focusedUnit.region.querySelector('.service-cover iframe')), 4000);
  check('a frameable service opens as an iframe over the focused pane', cov !== null);
  const src = await ev(() => window.webtmux.manager.focusedUnit.region.querySelector('.service-cover iframe')?.src);
  check('…at its local address', src === 'http://127.0.0.1:18181/', src);
  const framed = await waitFor(async () => {
    const f = page.frames().find((fr) => fr.url().startsWith('http://127.0.0.1:18181'));
    return f && /stub service 18181/.test(await f.textContent('#stub'));
  }, 6000);
  check('…and the service draws in it', framed !== null);
  check('it is a visit: a recents tab', await ev(() => window.webtmux.manager.toolbar.recent.some((t) => t.id === 'service:nb' && t.kind === 'service')));
  check('…the focused item is the service', await ev(() => window.webtmux.manager.focusedItem()?.id === 'service:nb'));
  check('…an Exposé tile', await ev(() => window.webtmux.manager.exposeItems().some((e) => e.item.id === 'service:nb' && e.lines.join(' ').includes('127.0.0.1:18181'))));
  check('…a stop on the last-used walk', await ev(() => window.webtmux.manager.mruWalkOrder().order.some((e) => e.id === 'service:nb')));
  check('…and in Last used', await ev(() => window.webtmux.manager.lastUsedWindows().some((e) => e.id === 'service:nb' && e.kind === 'service')));
  const stored = await waitFor(() => /service:nb/.test(tmux('show-options', '-g')), 5000);
  check('the recents tab is stored as its item ref (service:nb) in the shared state', stored !== null);

  // ---- 5. × keeps the service; a window picked there closes the tab ------------------------
  await ev(() => window.webtmux.manager.focusedUnit.region.querySelector('.service-cover .svc-close').click());
  check('× closes the service tab', await ev(() => !window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')));
  check('…and the service keeps running', await ping(18181));
  await ev(() => window.webtmux.manager.pickItem({ kind: 'service', id: 'service:nb', session: '', name: 'nb' }));
  await waitFor(() => ev(() => !!window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')), 3000);
  await ev(() => {
    const m = window.webtmux.manager;
    const u = m.focusedUnit;
    const other = (u.layout.windows || []).find((w) => w.id !== u.layout.activeWindowId) || u.layout.windows[0];
    m.goToWindowIn(u, other.id, m.logicalSession(u));
  });
  check('a window picked in that pane closes the service tab', await waitFor(() => ev(() => !window.webtmux.manager.focusedUnit.region.querySelector('.service-cover')), 3000) !== null);

  // ---- 6. not frameable: a new browser tab ---------------------------------------------------
  await ev(() => { window.__opened.length = 0; });
  await sbClick('.svc-row[data-service="web"] .svc-pick');
  await sleep(300);
  const opened = await ev(() => window.__opened.slice());
  check('a service that cannot be framed opens in a new browser tab', opened.length === 1 && opened[0].u === 'http://127.0.0.1:18182/' && opened[0].t === '_blank',
    JSON.stringify(opened) + ' ' + JSON.stringify(await ev(() => window.webtmux.manager.services.model.services)) + ' ' + option());
  check('…with no iframe', await ev(() => !document.querySelector('.service-cover')));
  check('…and it is a visit too (recents tab)', await ev(() => window.webtmux.manager.toolbar.recent.some((t) => t.id === 'service:web')));

  // ---- 7. the launcher goes away -------------------------------------------------------------
  launcher.on = false;
  await ev(() => window.webtmux.manager.services.model.refresh());
  await ev(() => window.webtmux.manager._refreshToolbar());
  await sleep(200);
  check('launcher gone: the Services group hides', (await group()) === null);
  check('launcher gone: service tabs hide, entries kept for its return',
    await ev(() => {
      const m = window.webtmux.manager;
      return !m.toolbar.recent.some((t) => t.kind === 'service') && m.recentItems.some((e) => e.id === 'service:nb');
    }));
  check('launcher gone: no service tiles or stops',
    await ev(() => !window.webtmux.manager.exposeItems().some((e) => e.item.kind === 'service')
      && !window.webtmux.manager.mruWalkOrder().order.some((e) => e.kind === 'service')));

  void mgr; void s1; void s2;
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  try { tmux('set-option', '-gu', '@wt_services'); } catch (e) { /* fine */ }
  await browser.close();
  s1.srv.close(); s2.srv.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
