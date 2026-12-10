// Verification driver: a panel in the host's panel region fills its WHOLE region, however
// little it has to show. The iPhone app's portrait split puts the panel in the bottom
// half; with a session of one window the sidebar's content is a few rows, and the
// panel's own box (and backdrop) must still be the region's size, so no terminal shows
// under it. Checked for the windows sidebar, Exposé, Last used and the marks panel, in
// the portrait split (region at the bottom) and the side-by-side book (region on the
// right), with the session cut down to one window.
// The reserve under the host's buttons (a big bottom inset) must be the panel's too, not a
// gap. BREAK=fill gives the backdrop its old colour: the pixel checks must then fail.
//
// Run exactly like run.sh does, with DRIVER=verify-panel-fill.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');

const URL = 'http://localhost:8090/';
const SOCK = '/tmp/wt.sock';
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', SOCK, ...args], { encoding: 'utf8' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
setTimeout(() => { console.log('FAIL  driver timed out'); process.exit(3); }, 600000).unref();

const Z = { top: 0, right: 0, bottom: 0, left: 0 };
const HOSTED = { toolbar: 'recents', hostControls: ['status', 'tools', 'mode', 'sidebar'], insets: Z, hostInput: true, toolbarPlace: 'terminals' };
const POSES = {
  portrait: { vp: { width: 720, height: 1100 }, region: { x: 0, y: 560, width: 720, height: 540 }, hinge: { x: 0, y: 550, width: 720, height: 10 } },
  book: { vp: { width: 1100, height: 720 }, region: { x: 560, y: 0, width: 540, height: 720 }, hinge: { x: 550, y: 0, width: 10, height: 720 } },
};

const fakeHost = (profile) => {
  window.__hostMsgs = [];
  window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
  window.__tmuxToGoHostInit = { v: 1, profile };
};
const cmd = (page, name, args) => page.evaluate(([n, a]) => window.tmuxToGoHost?.command(n, a), [name, args]);

// The panel's box, the backdrop's box, and what is on top at points down the region
// (the bottom-most rows, well below any content): the page's own elements, flattened
// through shadow roots, must be the panel or its backdrop, never the terminal.
const look = (page, region) => page.evaluate((reg) => {
  const R = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
  const sb = window.splitManager.sidebar, ex = window.splitManager.expose;
  const host = document.getElementById('ttg-panel-host');
  const top = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el?.shadowRoot) { const n = el.shadowRoot.elementFromPoint(x, y); if (!n || n === el) break; el = n; }
    return el;
  };
  const pts = [[0.5, 0.97], [0.1, 0.9], [0.9, 0.9], [0.5, 0.75]].map(([fx, fy]) => [reg.x + reg.width * fx, reg.y + reg.height * fy]);
  const under = pts.map(([x, y]) => {
    const el = top(x, y);
    return !!el && !!el.closest('.region-term, .xterm');
  });
  const names = pts.map(([x, y]) => { const el = top(x, y); return el ? el.tagName + '.' + el.className + '<' + (el.getRootNode().host?.tagName || '') : null; });
  return { host: host ? R(host) : null, sb: R(sb), ex: ex?.shadowRoot?.querySelector('.backdrop') ? R(ex.shadowRoot.querySelector('.backdrop')) : null,
    lu: document.querySelector('tmuxtogo-last-used')?.shadowRoot?.querySelector('.bar[edge=region]') ? R(document.querySelector('tmuxtogo-last-used').shadowRoot.querySelector('.bar[edge=region]')) : null, under, names };
}, region);

// Minimal PNG reader (8-bit RGB/RGBA, non-interlaced): the pixel at (x, y).
const zlib = require('zlib');
function png(buf) {
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < buf.length) {
    const n = buf.readUInt32BE(o), t = buf.toString('ascii', o + 4, o + 8), d = buf.subarray(o + 8, o + 8 + n);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; }
    if (t === 'IDAT') idat.push(d);
    o += 12 + n;
  }
  const bpp = ct === 6 ? 4 : 3, raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[y * stride + i - bpp] : 0, b = y ? px[(y - 1) * stride + i] : 0, c = i >= bpp && y ? px[(y - 1) * stride + i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + i] = v & 255;
    }
  }
  return (x, y) => [...px.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)];
}
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

const near = (a, b) => !!a && Math.abs(a.height - b.height) <= 1 && Math.abs(a.width - b.width) <= 1 && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

(async () => {
  require('fs').mkdirSync('/src/screenshots/verify', { recursive: true });
  // One window only, so the lists are short.
  for (const w of ['build', 'server', 'tests']) { try { tmux('kill-window', '-t', `dev:${w}`); } catch (e) {} }
  const browser = await chromium.launch();
  const errors = [];
  for (const [pose, P] of Object.entries(POSES)) for (const place of ['terminals', 'panel']) for (const padB of (pose === 'portrait' ? [34, 400] : [0])) {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: P.vp, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    if (process.env.BREAK === 'fill') {
      // Undo the fix: the backdrop in its old, terminal-dark colour for the sidebar too.
      await ctx.route('**/', async (route) => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: (await res.text()).replace('</head>', '<style>html #ttg-panel-host{background:var(--ttg-c-10142a,#10142a)!important}</style></head>') });
      });
    }
    const ins = { ...Z, bottom: padB };
    await ctx.addInitScript(fakeHost, { ...HOSTED, toolbarPlace: place, insets: ins, panelRegion: P.region, hinge: P.hinge });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await sleep(3500);
    const T = place === 'panel' ? await page.evaluate(() => Math.round(document.querySelector('tmuxtogo-toolbar').getBoundingClientRect().height)) : 0;
    const want = { x: P.region.x, y: P.region.y + T, width: P.region.width, height: P.region.height - T };
    for (const panel of ['windows', 'sidebar', 'expose', 'lastUsed', 'marks']) {
      const label = `${pose}/${place}/inset${padB}/${panel}`;
      await cmd(page, 'showPanel', panel);
      await sleep(1500);
      const l = await look(page, want);
      const box = panel === 'expose' ? l.ex : panel === 'lastUsed' ? l.lu : l.sb;
      // The sidebar's box stops above the host's bottom reserve; its shadow paints the reserve.
      const pad = panel === 'expose' || panel === 'lastUsed' ? 0 : Math.max(0, Math.min(want.height, want.y + want.height - (P.vp.height - padB)));
      check(`${label}: the panel's box is its whole region`, near(box && { ...box, height: box.height + pad }, want), JSON.stringify({ box, pad, want }));
      check(`${label}: the host backdrop is the whole region`, near(l.host, want), JSON.stringify(l.host));
      // Pixels: every sample down the panel's region, rows below its content included, is
      // the panel's, never the terminal's colour.
      const shot = await page.screenshot();
      const at = png(shot);
      const tr = await page.evaluate(() => { const r = document.querySelector('#app .region-term').getBoundingClientRect(); return { x: Math.floor(r.right) - 4, y: Math.floor(r.bottom) - 4 }; });
      const tc = at(tr.x, tr.y);
      const ys = [0.99, 0.95, 0.9, 0.8, 0.7, 0.6].map((f) => Math.floor(want.y + want.height * f));
      const xs = [0.05, 0.5, 0.95].map((f) => Math.floor(want.x + want.width * f));
      const bad = [];
      for (const y of ys) for (const x of xs) { const c = at(x, y); if (c.every((v, i) => Math.abs(v - tc[i]) < 3)) bad.push(`${x},${y}`); }
      if (panel !== 'expose' && panel !== 'lastUsed') check(`${label}: no terminal pixels under the panel`, bad.length === 0, JSON.stringify({ terminal: hex(tc), bad: bad.slice(0, 6) }));
      require('fs').writeFileSync(`/src/screenshots/verify/panel-fill-${label.replace(/\//g, '-')}.png`, shot);
    }
    await ctx.close();
  }
  check('no page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} passed`);
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); console.log('FAIL  driver crashed'); process.exit(1); });
