// Verification driver for the launcher's service snapshot (item 354b: pkg/launch/fixlinks.js).
//
// Offline, no tmuxtogo needed: three stub origins run in this process. SERVICE (18291) serves a
// sample page that includes the REAL launcher script, its config naming PARENT (18292) as
// tmuxtogo's origin. PARENT frames SERVICE and asks for a snapshot; OTHER (18293) frames it too but is not
// tmuxtogo's origin; SIBLING (18294) is a second frame in PARENT that tries to ask.
//
// The config says links:false (Fix links off): the snapshot works regardless.
// Checks: the framing page's request gets one valid jpeg data URL <= 60 KB from the frame we built,
// at SERVICE's origin, drawn from the page (not blank, <= 480x320); a second request inside 2 s
// gets nothing, one after it does; a request from a page that is not the frame's parent, or
// from a parent that is not tmuxtogo's origin, gets nothing; a hide event pushes one picture
// without a request; the picture shows the page's own colours.
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const SERVICE = 18291, PARENT = 18292, OTHER = 18293, SIBLING = 18294;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const script = fs.readFileSync(path.join(__dirname, '../../pkg/launch/fixlinks.js'), 'utf8').replace(
  '})(__TMUXTOGO_FIX_CONFIG__);',
  `})(${JSON.stringify({ links: false, services: [], parents: [`http://127.0.0.1:${PARENT}`] })});`);

const SAMPLE = `<!doctype html><html><head><meta charset="utf-8"><title>sample</title>
<style>body{margin:0;background:#1d4ed8;font:24px sans-serif;color:#fff}
.card{margin:30px;padding:20px;background:#facc15;color:#111;border-radius:12px;height:120px}
.band{height:80px;background:#dc2626}</style></head>
<body><div class="band"></div><div class="card"><h1>Sample service</h1><p>Hello</p></div>
<input value="secret-ish"><script src="/__tmuxtogo/fix-links.js"></script></body></html>`;

function serve(port, handler) {
  const srv = http.createServer(handler);
  return new Promise((r) => srv.listen(port, '127.0.0.1', () => r(srv)));
}
const parentPage = (extra = '') => `<!doctype html><body><iframe id="f" src="http://127.0.0.1:${SERVICE}/" width="800" height="600"></iframe>${extra}
<script>
window.got = [];
window.addEventListener('message', (e) => window.got.push({ origin: e.origin, fromFrame: e.source === document.getElementById('f').contentWindow, data: e.data }));
window.ask = () => document.getElementById('f').contentWindow.postMessage({ tmuxtogo: 'snapshot-request' }, 'http://127.0.0.1:${SERVICE}');
</script></body>`;

(async () => {
  const servers = [
    await serve(SERVICE, (req, res) => {
      if (req.url.startsWith('/__tmuxtogo/fix-links.js')) { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(script); }
      res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(SAMPLE);
    }),
    await serve(PARENT, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(parentPage(`<iframe src="http://127.0.0.1:${SIBLING}/" width="10" height="10"></iframe>`)); }),
    await serve(OTHER, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(parentPage()); }),
    await serve(SIBLING, (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<script>window.addEventListener('load',()=>{parent.frames[0].postMessage({tmuxtogo:'snapshot-request'},'*')});</script>`);
    }),
  ];
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const got = (p) => p.evaluate(() => window.got.filter((m) => m.data && m.data.tmuxtogo === 'snapshot'));
  const waitFor = async (fn, ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(100); } return false; };

  // The sibling frame's request (no request from window.parent) draws nothing.
  const p = await ctx.newPage();
  await p.goto(`http://127.0.0.1:${PARENT}/`);
  await sleep(3000);
  check('a request from a sibling frame (not window.parent) gets no picture', (await got(p)).length === 0);

  // The parent's request.
  await p.evaluate(() => window.ask());
  check('the framing page\'s request is answered', await waitFor(async () => (await got(p)).length >= 1, 8000));
  const m = (await got(p))[0];
  const img = m && m.data.image;
  check('the answer is from the frame we built, at the service origin',
    m && m.fromFrame && m.origin === `http://127.0.0.1:${SERVICE}`);
  check('the image is a jpeg data URL <= 60 KB', typeof img === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(img) && img.length <= 60 * 1024, img && String(img.length));
  const px = await p.evaluate(async (u) => {
    const i = new Image(); i.src = u; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
    const g = c.getContext('2d'); g.drawImage(i, 0, 0);
    const at = (fx, fy) => Array.from(g.getImageData(Math.floor(i.width * fx), Math.floor(i.height * fy), 1, 1).data.slice(0, 3));
    return { w: i.width, h: i.height, band: at(0.5, 0.05), card: at(0.5, 0.25), page: at(0.02, 0.9) };
  }, img);
  check('the size is within 480x320', px.w <= 480 && px.h <= 320 && px.w >= 100, `${px.w}x${px.h}`);
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 60);
  check('it shows the page: red band, yellow card, blue page',
    near(px.band, [220, 38, 38]) && near(px.card, [250, 204, 21]) && near(px.page, [29, 78, 216]), JSON.stringify(px));

  // Rate limit.
  await sleep(2200);
  const n0 = (await got(p)).length;
  await p.evaluate(() => { window.ask(); window.ask(); window.ask(); });
  await sleep(4000);
  const n1 = (await got(p)).length;
  check('a burst of requests gives one picture (one per 2 s)', n1 - n0 === 1, `${n0} -> ${n1}`);

  // Hide pushes one without a request.
  await sleep(2200);
  const n2 = (await got(p)).length;
  const svc = p.frames().find((f) => f.url().startsWith(`http://127.0.0.1:${SERVICE}`));
  await svc.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  check('hiding pushes one picture without a request', await waitFor(async () => (await got(p)).length === n2 + 1, 8000));

  // A parent that is not tmuxtogo's origin.
  const o = await ctx.newPage();
  await o.goto(`http://127.0.0.1:${OTHER}/`);
  await sleep(2500);
  await o.evaluate(() => window.ask());
  await sleep(4000);
  check('a framing page that is not tmuxtogo\'s origin gets no picture', (await got(o)).length === 0);
  const osvc = o.frames().find((f) => f.url().startsWith(`http://127.0.0.1:${SERVICE}`));
  await osvc.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await sleep(3000);
  check('...nor a pushed one', (await got(o)).length === 0);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  await browser.close();
  servers.forEach((s) => s.close());
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
