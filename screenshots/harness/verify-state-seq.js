// Item 308: two clients writing the shared state at the same instant both keep their
// changes. Two real browsers on one tmuxtogo and one tmux server; the ground truth is
// read over the tmux socket.
//
// "The same instant" is made certain, not left to timing: both pages' stores are held
// from reading pushes, both change something and send, and only then do they read on.
// So neither write was built on the other. One is stored; the other must be refused,
// merged onto what is stored and sent again. Before item 308 the second pin was dropped.
//
//   1. each opens a service and pins a window: two instances, two pins;
//   2. one unpins while the other pins: the removal holds, the addition holds;
//   3. one closes its service while the other renames its own;
//   4. rounds of it: nothing is ever lost;
//   5. a third browser sees the same, and idle pages do not churn the blobs;
//   6. a state past the 16 KB one tmux command holds is stored byte for byte, with two
//      clients writing it at once (item 310).
//
// Run exactly like run.sh does, with DRIVER=verify-state-seq.js.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const { stateOption } = require('./state-option.js');

const URL = 'http://localhost:8090/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...args) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...args], { encoding: 'utf8' });
const stored = (opt) => { try { return JSON.parse(tmux('show-options', '-gqv', opt).trim() || '{}'); } catch (e) { return {}; } };
const profile = () => stored(stateOption());
const common = () => stored('@ttg_common_state');

let failed = 0; let total = 0;
function check(name, ok, detail = '') {
  total++; if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const pinned = (blob) => ((blob.pip && blob.pip.wins) || []).map((w) => w.windowId.replace(/^tmux:/, '')).sort();
const open = (blob) => Object.entries(blob.svcInstances || {}).filter(([, e]) => e).map(([id, e]) => ({ id, name: e.name }));
const names = (blob) => open(blob).map((e) => e.name).sort();

async function until(fn, ms = 12000) {
  const t0 = Date.now();
  for (;;) {
    let v = false;
    try { v = await fn(); } catch (e) { v = false; }
    if (v || Date.now() - t0 > ms) return v;
    await sleep(200);
  }
}

let browser;
async function client() {
  const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1400, height: 860 } });
  await ctx.route(/\/_launcher\/services(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify([{ name: 'nb', port: 18181, url: 'http://127.0.0.1:18181/', frameable: true, alive: true }]) }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  await page.goto(URL);
  await page.waitForFunction(() => window.splitManager?.units?.[0]?.layout, null, { timeout: 30000 });
  await sleep(1500);
  await page.evaluate(async () => {
    const { stateStore, commonStore } = await import(TTG_ASSETS + 'js/state-store.js');
    window.__stores = [stateStore, commonStore];
    await window.splitManager.services.model.refresh();
  });
  return page;
}

// Both stores have nothing left to send.
const quiet = (page) => page.evaluate(() => window.__stores.every((s) => !s._dirty && !s._pending.length && !s._flights?.length));
const calm = async (pages) => { await until(async () => (await Promise.all(pages.map(quiet))).every(Boolean), 8000); await sleep(1500); };

const hold = (page) => page.evaluate(() => {
  for (const s of window.__stores) { const q = []; s.__q = q; s.load = (...a) => q.push(a); }
});
const send = (page) => page.evaluate(() => { for (const s of window.__stores) s.flushNow(); });
const release = (page) => page.evaluate(() => {
  for (const s of window.__stores) { const q = s.__q; delete s.load; for (const a of q.slice(-1)) s.load(...a); }
});

// `a` acts in A and `b` in B, neither seeing the other's write before its own is out.
async function atOnce(A, B, a, b) {
  await calm([A, B]);
  await hold(A); await hold(B);
  await A.evaluate(a.fn, a.arg); await B.evaluate(b.fn, b.arg);
  await send(A); await send(B);
  await sleep(1200);
  await release(A); await release(B);
}

const pin = ([id]) => { const m = window.splitManager; m.pip.addWindow(id, m._metaFor(m.units[0], id), 'bar'); };
const unpin = ([id]) => { window.splitManager.pip.removeWindow(id); };
const openAndPin = ([id]) => {
  const m = window.splitManager;
  m.pip.addWindow(id, m._metaFor(m.units[0], id), 'bar');
  m.services.openNew('nb');
};

async function main() {
  const stub = require('http').createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<h1>stub</h1>'); });
  stub.listen(18181, '127.0.0.1');
  tmux('set-option', '-g', '@ttg_services', JSON.stringify([{ name: 'nb', port: 18181 }]));
  for (let i = 0; i < 12; i++) tmux('new-window', '-d', '-t', '=dev:', '-n', `seq${i}`);
  const ids = tmux('list-windows', '-t', '=dev:', '-F', '#{window_name} #{window_id}').trim().split('\n')
    .filter((l) => l.startsWith('seq')).map((l) => l.split(' ')[1]);

  browser = await chromium.launch({ args: ['--no-sandbox'] });
  const A = await client();
  const B = await client();
  // Something stored in both blobs, so both clients write on a known one.
  await A.evaluate(pin, [ids[0]]);
  await calm([A, B]);
  check('both start from the stored state', pinned(profile()).includes(ids[0]), JSON.stringify(pinned(profile())));

  await atOnce(A, B, { fn: openAndPin, arg: [ids[1]] }, { fn: openAndPin, arg: [ids[2]] });
  const want1 = [ids[0], ids[1], ids[2]].sort();
  await until(() => pinned(profile()).join() === want1.join() && open(common()).length === 2);
  check('each opens a service and pins at once: both pins are stored', pinned(profile()).join() === want1.join(), `${pinned(profile())} want ${want1}`);
  check('...and both service instances', open(common()).length === 2, JSON.stringify(names(common())));
  await calm([A, B]);
  for (const [n, p] of [['A', A], ['B', B]]) {
    const s = await p.evaluate(() => ({ pip: window.__stores[0].state.pip, svcInstances: window.__stores[1].state.svcInstances }));
    check(`...and ${n} holds all of it`, pinned(s).join() === want1.join() && open(s).length === 2, JSON.stringify([pinned(s), names(s)]));
  }

  await atOnce(A, B, { fn: unpin, arg: [ids[0]] }, { fn: pin, arg: [ids[3]] });
  const want2 = [ids[1], ids[2], ids[3]].sort();
  await until(() => pinned(profile()).join() === want2.join());
  await calm([A, B]);
  check('one unpins while the other pins: both take effect', pinned(profile()).join() === want2.join(), `${pinned(profile())} want ${want2}`);

  const [first, second] = open(common()).map((e) => e.id);
  if (first && second) {
    await atOnce(A, B,
      { fn: ([id]) => window.splitManager.services.instances.close(id), arg: [first] },
      { fn: ([id]) => window.splitManager.services.instances.rename(id, 'kept name'), arg: [second] });
    await until(() => names(common()).join() === 'kept name');
    await calm([A, B]);
    check('one closes a service while the other renames its own: both take effect', names(common()).join() === 'kept name', JSON.stringify(common().svcInstances));
  } else check('one closes a service while the other renames its own: both take effect', false, 'two instances were not there');

  const want = new Set(pinned(profile()));
  for (let r = 0; r < 4; r++) {
    const x = ids[4 + 2 * r]; const y = ids[5 + 2 * r];
    want.add(x); want.add(y);
    await atOnce(A, B, { fn: pin, arg: [x] }, { fn: pin, arg: [y] });
    await until(() => [...want].every((id) => pinned(profile()).includes(id)));
  }
  await calm([A, B]);
  const have = pinned(profile());
  check('four more rounds at once lose nothing', [...want].sort().join() === have.join(), `${have.length} stored, want ${want.size}: ${have}`);

  const C = await client();
  await calm([A, B, C]);
  const seen = await C.evaluate(() => ({ pip: window.__stores[0].state.pip, svcInstances: window.__stores[1].state.svcInstances }));
  check('a third browser sees the same', pinned(seen).join() === pinned(profile()).join() && names(seen).join() === names(common()).join());
  await sleep(3000);
  const r1 = [profile().rev, common().rev];
  await sleep(5000);
  const r2 = [profile().rev, common().rev];
  check('idle browsers do not churn the blobs', r2[0] - r1[0] <= 3 && r2[1] - r1[1] <= 2, `${r1} -> ${r2}`);
  check('no write field is left in a stored blob', ![profile(), common()].some((b) => 'casBase' in b || 'casId' in b));

  // Past 16 KB: non-ASCII, and what a command, a format or tmux 3.4's printing could mangle.
  const text = (tag) => `${tag} café ◍ \u{1F600} #{pane_id} $HOME \${X} ; \\ ' " `.repeat(500);
  const big = ([k, v]) => window.__stores[0].patchSection(k, { v });
  const a = text('a'); const b = text('b');
  await atOnce(A, B, { fn: big, arg: ['big310a', a] }, { fn: big, arg: ['big310b', b] });
  const both = () => profile().big310a?.v === a && profile().big310b?.v === b;
  await until(both);
  const size = Buffer.byteLength(tmux('show-options', '-gqv', stateOption()));
  check('a state past 16 KB, written by two at once, is stored byte for byte', both() && size > 40000, `${size} bytes`);
  await calm([A, B]);
  check('...and nothing is left to send', await quiet(A) && await quiet(B));
  const D = await client();
  const got = await until(() => D.evaluate(([x, y]) => window.__stores[0].state.big310a?.v === x && window.__stores[0].state.big310b?.v === y, [a, b]));
  check('...and a new browser reads it', got);

  await browser.close();
  stub.close();
  console.log(`\n${total - failed}/${total} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
