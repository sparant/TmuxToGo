// Verification driver for the themed page chrome (toolbar, sidebar, menus, overlays).
//
// For each theme (tmuxtogo, soft, classic, powershell, light, ...) it walks a fixed set of UI states and:
//  - in tmuxtogo, dumps every element's computed colours to
//    screenshots/chrome-styles-<build>.json (BUILD env, default "branch"), so a run
//    on local-main and a run on the branch can be compared: tmuxtogo must be
//    unchanged, colour for colour;
//  - in the other themes, checks the toolbar picked up the theme's bar colour, and
//    flags visible text whose contrast against the background behind it is under
//    2.6:1 (white-on-light leftovers, unreadable hints);
//  - writes screenshots/chrome-<theme>-<state>.png.
//
// Run exactly like run.sh does, with DRIVER=verify-chrome-themes.js.
const { chromium } = require('playwright');
const { CONFIG_ROUTE } = require('./launch-config-route.js');
const { execSync } = require('child_process');
const fs = require('fs');

const URL = 'http://localhost:8090/';
const BUILD = process.env.BUILD || 'branch';
const SHOTS = process.env.SHOTS !== '0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function check(name, ok, detail = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

// Each state: what to open. Applied on a fresh page so states do not leak.
const STATES = {
  bar: async (p) => p.evaluate(() => {
    const s = document.querySelector('tmuxtogo-sidebar'); if (s) s.collapsed = false;
    document.querySelector('tmuxtogo-toolbar').toolsOpen = true;
  }),
  mouse: async (p) => p.evaluate(() => { const t = document.querySelector('tmuxtogo-toolbar'); t.toolsOpen = true; t.mouseMenuOpen = true; }),
  link: async (p) => p.evaluate(() => { document.querySelector('tmuxtogo-toolbar').linkMenuOpen = true; }),
  recent: async (p) => p.evaluate(() => { const t = document.querySelector('tmuxtogo-toolbar'); t.toolsOpen = true; t.labelMenuOpen = true; }),
  save: async (p) => p.evaluate(() => { const t = document.querySelector('tmuxtogo-toolbar'); t.toolsOpen = true; t.saveOpen = true; }),
  find: async (p) => p.evaluate(() => { const t = document.querySelector('tmuxtogo-toolbar'); t.toolsOpen = true; t.findOpen = true; t.findMenuOpen = true; }),
  shortcuts: async (p) => p.evaluate(() => { document.querySelector('tmuxtogo-shortcuts').open = true; }),
  expose: async (p) => p.evaluate(() => { document.querySelector('tmuxtogo-expose')?.toggle?.(); }),
  // The Services group (a faked launcher, see SERVICES below): registered rows and a live instance. Their names
  // once inherited the page's untinted white and were unreadable in every light theme (store shots 2026-12-14).
  services: async (p) => {
    await p.evaluate(async () => {
      const m = window.splitManager; const s = document.querySelector('tmuxtogo-sidebar'); if (s) s.collapsed = false;
      await m.services?.model?.refresh?.();
      if (m.services?.launcher && !m.services.instances.all().length) m.services.instances.create('notebook');
    });
    await p.waitForFunction(() => document.querySelector('tmuxtogo-sidebar')?.shadowRoot?.querySelectorAll('.services-group .svc-pick').length >= 3, null, { timeout: 10000 })
      .catch(() => check('services state: the Services group drew its rows', false));
    await p.evaluate(() => document.querySelector('tmuxtogo-sidebar').shadowRoot.querySelector('.services-group').scrollIntoView({ block: 'start' }));
  },
  copymode: async (p) => p.evaluate(() => {
    const s = document.querySelector('tmuxtogo-sidebar'); if (s) s.collapsed = false;
    document.querySelector('tmuxtogo-toolbar').setAttribute('copymode', '');
  }),
};

// A launcher for the services state: the page draws the Services group only while /_launcher/services answers
// (and the launch token is set). Two services on fixed ports; nothing listens on them.
const SERVICES = [{ name: 'dashboard', port: 3000 }, { name: 'notebook', port: 8888 }];
async function fakeLauncher(p) {
  await p.route(CONFIG_ROUTE, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(/var tmuxtogo_launch_token = '[^']*';/, "var tmuxtogo_launch_token = 'themes-tok';");
    await route.fulfill({ response: res, body });
  });
  await p.route(/\/_launcher\/services(\/detect)?(\?|$)/, (route) => route.fulfill({ status: 200, contentType: 'application/json',
    body: JSON.stringify(SERVICES.map((s) => ({ ...s, path: '', url: `http://127.0.0.1:${s.port}/`, frameable: true, alive: true }))) }));
}

// Every element (through shadow roots) with its computed colours, keyed by a path.
const dumpStyles = () => {
  const out = {};
  const walk = (root, path) => {
    let i = 0;
    for (const el of root.children) {
      const key = `${path}/${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}[${i++}]`;
      const cs = getComputedStyle(el);
      if (cs.display !== 'none') {
        out[key] = [cs.color, cs.backgroundColor, cs.borderTopColor, cs.borderBottomColor, cs.outlineColor, cs.boxShadow, cs.backgroundImage].join(' | ');
      }
      if (el.shadowRoot) walk(el.shadowRoot, key + '#');
      walk(el, key);
    }
  };
  walk(document.body, 'body');
  // xterm's own DOM is terminal content, not chrome.
  for (const k of Object.keys(out)) if (/\.xterm/.test(k)) delete out[k];
  return out;
};

// Visible text with too little contrast against the first opaque background behind it.
const lowContrast = () => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const v = m[1].split(',').map(Number); return { r: v[0], g: v[1], b: v[2], a: v.length > 3 ? v[3] : 1 }; };
  const lum = ({ r, g, b }) => { const f = (x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const bgOf = (el) => {
    for (let n = el; n; n = n.parentElement || n.getRootNode()?.host) {
      const c = parse(getComputedStyle(n).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return parse(getComputedStyle(document.body).backgroundColor) || { r: 0, g: 0, b: 0 };
  };
  const bad = [];
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) walk(el.shadowRoot);
      if (el.closest('.xterm')) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || +cs.opacity < 0.5) continue;
      let hidden = false;
      for (let n = el; n; n = n.parentElement || n.getRootNode()?.host) {
        const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.5) { hidden = true; break; }
      }
      if (hidden) continue;
      const fg = parse(cs.color); if (!fg) continue;
      const cr = ratio(fg, bgOf(el));
      if (cr < 2.6) bad.push(`${el.tagName.toLowerCase()}.${(el.className || '').toString().slice(0, 30)} "${el.textContent.trim().slice(0, 24)}" ${cs.color} on ${JSON.stringify(bgOf(el))} = ${cr.toFixed(2)}`);
    }
  };
  walk(document);
  return bad;
};

async function main() {
  try { execSync('fc-list | grep -q "DejaVu Sans Mono" || (apt-get install -y -qq fonts-dejavu-core >/dev/null 2>&1 && fc-cache -f)', { stdio: 'ignore' }); } catch (e) {}
  execSync("tmux -S /tmp/wt.sock send-keys -t dev:0 'clear; ls -la /etc | head -12' Enter");
  const browser = await chromium.launch();
  const dump = {};
  // tmuxtogo is the former Classic (the baseline compared with local-main); the new classic is green on black.
  const themes = BUILD === 'base' ? ['tmuxtogo'] : ['tmuxtogo', 'soft', 'classic', 'powershell', 'light', 'cream', 'linen', 'parchment'];
  for (const theme of themes) {
    for (const [state, open] of Object.entries(STATES)) {
      const ctx = await browser.newContext({ viewport: { width: 1100, height: 620 }, deviceScaleFactor: 1, httpCredentials: { username: 'wt', password: 'wt' } });
      const p = await ctx.newPage();
      p.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
      if (state === 'services') await fakeLauncher(p);
      await p.goto(URL);
      await p.waitForFunction(() => window.splitManager?.focusedUnit?.terminal, null, { timeout: 15000 });
      // The theme lives in the view profile since subplan 03 of the view profiles: every
      // context here is desktop-default, so the first context's migrated theme would win
      // over the next contexts' localStorage. Pick it through the page as the menu does.
      await p.evaluate((t) => { const m = window.splitManager; m.setAppearance(['light', 'cream', 'linen', 'parchment'].includes(t) ? 'light' : 'dark'); m.setTermTheme(t); }, theme);
      // Wait for the theme to land (the page marks it on <html>), not a fixed time.
      await p.waitForFunction((t) => document.documentElement.dataset.termTheme === t, theme, { timeout: 5000 }).catch(() => {});
      await open(p);
      await sleep(700);
      if (theme === 'tmuxtogo') {
        dump[state] = await p.evaluate(dumpStyles);
      } else {
        const bar = await p.evaluate(() => getComputedStyle(document.querySelector('tmuxtogo-toolbar')).backgroundColor);
        if (state === 'bar') check(`${theme}: the toolbar takes the theme's bar colour`, bar === ({ soft: 'rgb(42, 40, 38)', classic: 'rgb(36, 40, 37)', powershell: 'rgb(10, 49, 101)', light: 'rgb(230, 228, 222)', cream: 'rgb(236, 230, 218)', linen: 'rgb(229, 220, 203)', parchment: 'rgb(221, 207, 182)' })[theme], bar);
        const bad = await p.evaluate(lowContrast);
        check(`${theme}/${state}: no low-contrast text`, bad.length === 0, bad.length ? '\n    ' + bad.slice(0, 12).join('\n    ') + (bad.length > 12 ? `\n    …${bad.length - 12} more` : '') : '');
      }
      if (SHOTS && theme !== 'tmuxtogo' || (SHOTS && BUILD !== 'base' && theme === 'tmuxtogo' && state === 'bar')) {
        await p.screenshot({ path: `/src/screenshots/chrome-${theme}-${state}.png` });
      }
      await ctx.close();
    }
  }
  if (dump.bar) fs.writeFileSync(`/src/screenshots/chrome-styles-${BUILD}.json`, JSON.stringify(dump));
  // TmuxToGo (the former Classic) must draw exactly as local-main does: compare against a base run's dump.
  const basePath = '/src/screenshots/chrome-styles-base.json';
  if (BUILD !== 'base' && fs.existsSync(basePath)) {
    const base = JSON.parse(fs.readFileSync(basePath, 'utf8'));
    for (const state of Object.keys(STATES)) {
      const a = base[state] || {}, b = dump[state] || {};
      const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
      const diff = keys.filter((k) => a[k] !== b[k] && a[k] && b[k]);
      const shared = keys.filter((k) => a[k] && b[k]).length;
      check(`tmuxtogo/${state}: colours identical to local-main (${shared} elements)`, diff.length === 0,
        diff.slice(0, 5).map((k) => `\n    ${k.slice(-80)}\n      base   ${a[k]}\n      branch ${b[k]}`).join(''));
    }
  }
  await browser.close();
  console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.log('DRIVER CRASH', e); process.exit(2); });
