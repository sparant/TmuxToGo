// Verification driver for Settings > Applications and the per-application prose override
// (item 302), against a real server writing its settings file:
//  - Smart text is on by default, one switch in the 🖱 menu, off = monospace everywhere;
//  - the screen lists the built-ins (marked) and the person's own, the running one marked;
//  - add / rename / delete (a built-in has no Delete); patterns saved, a bad one refused in
//    place; Test against the current command line shows the match;
//  - Always monospace keeps the focused application's pane monospace; Follow gives prose back;
//    the switch off beats both; a built-in's override is stored as an entry of the file;
//  - sequence groups are enabled and ordered; groups never written stay unwritten;
//  - Escape closes, keys typed in the screen never reach the pane;
//  - the host bridge: state.applications and setApplicationProse with applicationsSettings only.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');

const URL = 'http://localhost:8090/';
const FILE = process.env.TMUXTOGO_SETTINGS_FILE || `${os.homedir()}/.config/tmuxtogo/settings.json`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmux = (...a) => execFileSync('tmux', ['-u', '-S', '/tmp/wt.sock', ...a]).toString().trim();
let failed = 0, passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return ok;
}
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await Promise.resolve().then(fn).catch(() => null);
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(150);
  }
}
const doc = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { return {}; } };
const entry = (key) => (doc().applications || []).find((a) => a.key === key);
const J = (v) => String(JSON.stringify(v)).slice(0, 300);

(async () => {
  const browser = await chromium.launch();
  const open = async (profile) => {
    const ctx = await browser.newContext({ httpCredentials: { username: 'wt', password: 'wt' }, viewport: { width: 1280, height: 800 } });
    if (profile) {
      await ctx.addInitScript((p) => {
        window.__hostMsgs = [];
        window.webkit = { messageHandlers: { tmuxToGoHost: { postMessage: (m) => window.__hostMsgs.push(JSON.parse(JSON.stringify(m))) } } };
        window.__tmuxToGoHostInit = { v: 1, profile: p };
      }, profile);
    }
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.splitManager?.focusedUnit?.layout?.windows?.length > 0, null, { timeout: 30000 });
    return { ctx, page, errors };
  };

  // A window whose foreground is `sleep`, with a line of prose above it.
  tmux('new-window', '-t', 'dev:', '-n', 'apps', "printf 'A sentence of prose that the friendly font draws for the reader.\\n'; exec sleep 600");
  const { ctx, page, errors } = await open(null);
  tmux('select-window', '-t', 'dev:apps');
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const prose = () => ev(() => ({ mode: window.splitManager.proseText(), rows: document.querySelectorAll('.ttg-prose-row').length, hidden: document.querySelectorAll('.ttg-prose-hide').length }));
  const drawn = () => until(async () => { const p = await prose(); return p.rows > 0 ? p : null; });
  const plain = () => until(async () => { const p = await prose(); return p.rows === 0 && p.hidden === 0 ? p : null; });
  await until(() => ev(() => window.splitManager.runningApp()?.key === 'sleep'), 10000);

  check('Prose text is on by default and draws the prose', (await prose()).mode === 'smart' && !!(await drawn()), J(await prose()));

  const menu = async () => ev(() => { const tb = window.splitManager.toolbar; tb.toolsOpen = true; tb.mouseMenuOpen = true; return tb.updateComplete.then(() => {
    const r = tb.renderRoot.querySelector('.mouse-menu');
    return { switches: r.querySelectorAll('[data-smart-text]').length, old: r.querySelectorAll('[data-text]').length, on: r.querySelector('[data-smart-text]')?.getAttribute('aria-pressed'), apps: !!r.querySelector('[data-applications]') };
  }); });
  const m = await menu();
  check('the 🖱 menu has one Prose text switch (on), no Monospace / Smart choice, and Applications…', m.switches === 1 && m.old === 0 && m.on === 'true' && m.apps, J(m));
  await ev(() => window.splitManager.toolbar.renderRoot.querySelector('[data-applications]').click());

  const panel = () => page.locator('tmuxtogo-applications');
  const list = () => ev(() => [...window.splitManager.applications.renderRoot.querySelectorAll('.app')].map((b) => ({ key: b.dataset.app, tags: [...b.querySelectorAll('.tag')].map((t) => t.textContent) })));
  const l = await until(async () => { const v = await list(); return v.length ? v : null; });
  check('Applications lists the built-ins, marked', !!l && ['claude', 'codex', 'gemini', 'vim', 'nvim', 'shell', 'ssh'].every((k) => l.find((x) => x.key === k)?.tags.includes('built in')), J(l));
  check('…and the running application, marked running', !!l?.find((x) => x.key === 'sleep')?.tags.includes('running'), J(l));

  // add, patterns, test
  await panel().locator('.new-name').fill('Naps');
  await panel().locator('.add-app').click();
  check('a new application is added to the settings file', !!(await until(() => entry('naps'))), J(doc()));
  await until(() => ev(() => !!window.splitManager.applications.renderRoot.querySelector('[data-detail="naps"]')));
  await panel().locator('.patterns').fill('(');
  await panel().locator('.save-patterns').click();
  const bad = await until(() => ev(() => window.splitManager.applications.renderRoot.querySelector('.message')?.textContent));
  check('a pattern that does not compile is refused in place', /pattern 1/.test(bad || '') && entry('naps').match.length === 0, J({ bad, e: entry('naps') }));
  await panel().locator('.patterns').fill('^sleep 6');
  await panel().locator('.test').click();
  const tr = await until(() => ev(() => { const r = window.splitManager.applications.renderRoot; const res = r.querySelector('.trace-result')?.textContent; return res ? { res, mark: r.querySelector('.line mark')?.textContent } : null; }));
  check('Test against the current command line marks the match and says what is recognised', /Recognised as Naps/.test(tr?.res || '') && tr?.mark === 'sleep 6', J(tr));
  await panel().locator('.save-patterns').click();
  check('the pattern is saved', !!(await until(() => entry('naps')?.match?.[0] === '^sleep 6')), J(entry('naps')));
  check('…and the running application is it', !!(await until(() => ev(() => window.splitManager.runningApp()?.key === 'naps'), 10000)));
  check('groups never written stay unwritten', !('seqGroups' in doc()), J(Object.keys(doc())));

  // the override
  await panel().locator('input[value="mono"]').check();
  check('Always monospace is stored for the application', !!(await until(() => entry('naps')?.prose === 'mono')), J(entry('naps')));
  check('…and its pane turns monospace with Prose text on', !!(await plain()) && (await prose()).mode === 'smart', J(await prose()));
  await panel().locator('input[value="follow"]').check();
  check('Follow removes the field', !!(await until(() => entry('naps') && !('prose' in entry('naps')))), J(entry('naps')));
  check('…and the prose is back', !!(await drawn()), J(await prose()));
  await ev(() => window.splitManager.setProseText('mono'));
  check('the switch off beats everything: monospace everywhere', !!(await plain()));
  await ev(() => window.splitManager.setProseText('smart'));
  await drawn();

  // built-in override
  await panel().locator('[data-app="claude"]').click();
  await until(() => ev(() => !!window.splitManager.applications.renderRoot.querySelector('[data-detail="claude"]')));
  check('a built-in has no Delete', (await panel().locator('.delete').count()) === 0);
  await panel().locator('input[value="mono"]').check();
  check('a built-in given the override is stored as an entry', !!(await until(() => entry('claude')?.prose === 'mono' && entry('claude').match.length === 0)), J(doc().applications));
  check('…which does not change another application\'s pane', !!(await drawn()));

  // two changes made before the first came back both hold (item 302: each save carried the
  // whole layer from the last push, so the second replaced the first)
  await ev(() => { const m = window.splitManager; m.setApplicationProse('vim', 'mono'); m.setApplicationProse('ssh', 'mono'); });
  const both = await until(() => entry('vim')?.prose === 'mono' && entry('ssh')?.prose === 'mono' && entry('claude')?.prose === 'mono');
  check('two changes at once are both kept', !!both, J(doc().applications));

  // groups (written by a host's sequence editor, which sends the layer: wait until it holds the above)
  await until(() => ev(() => window.splitManager.applicationsLayer().applications.filter((a) => a.prose === 'mono').length === 3));
  await ev(() => window.splitManager.hostSetSequenceGroups({ applications: window.splitManager.applicationsLayer().applications, groups: [{ id: 'g1', name: 'First' }, { id: 'g2', name: 'Second' }] }));
  await panel().locator('[data-app="naps"]').click();
  await until(() => ev(() => window.splitManager.applications.renderRoot.querySelectorAll('.group[data-group]').length === 2));
  // both ticked without waiting for the first to come back
  await panel().locator('.group[data-group="g1"] input').check();
  await panel().locator('.group[data-group="g2"] input').check();
  await until(() => ev(() => window.splitManager.applicationsLayer().applications.find((a) => a.key === 'naps')?.groups?.length === 2));
  await panel().locator('.group[data-group="g2"] .up').click();
  check('sequence groups are enabled and ordered', !!(await until(() => J(entry('naps')?.groups) === J(['g2', 'g1']))), J(entry('naps')));
  check('…and the built-in\'s override survived those saves', entry('claude')?.prose === 'mono', J(entry('claude')));

  // rename, keys, delete, close
  const before = tmux('capture-pane', '-p', '-t', 'dev:apps');
  await panel().locator('.app-name').fill('Long naps');
  await panel().locator('.rename').click();
  check('rename is saved', !!(await until(() => entry('naps')?.name === 'Long naps')), J(entry('naps')));
  check('keys typed in the screen never reach the pane', tmux('capture-pane', '-p', '-t', 'dev:apps') === before);
  await panel().locator('.delete').click();
  check('Delete asks again first', !!entry('naps') && /Really/.test(await panel().locator('.delete').textContent()));
  await panel().locator('.delete').click();
  check('…then deletes', !!(await until(() => !entry('naps'))), J(doc().applications));
  fs.mkdirSync('/src/.scratch-prose', { recursive: true });
  await page.screenshot({ path: '/src/.scratch-prose/applications.png' });
  await page.keyboard.press('Escape');
  check('Escape closes and the terminal has the keyboard', !!(await until(() => ev(() => !window.splitManager.applications.open && document.activeElement === window.splitManager.focusedUnit.terminal.textarea))));
  check('no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();

  // ---- the host bridge ----
  const host = await open({ toolbar: 'recents', proseText: true, applicationsSettings: true });
  const st = await until(() => host.page.evaluate(() => { const s = window.tmuxToGoHost.getState(); return s.applications?.some((a) => a.running) ? s : null; }), 10000);
  check('hosted with applicationsSettings: state.applications with the override and the running one', st?.applications.find((a) => a.key === 'claude')?.prose === 'mono' && st.applications.find((a) => a.running)?.key === 'sleep', J(st?.applications));
  const sent = await host.page.evaluate(() => window.tmuxToGoHost.command('setApplicationProse', { key: 'sleep', prose: 'mono' }));
  check('setApplicationProse stores the override', sent === true && !!(await until(() => entry('sleep')?.prose === 'mono')), J(doc().applications));
  check('…and the hosted pane turns monospace', !!(await until(() => host.page.evaluate(() => window.tmuxToGoHost.getState().prose !== undefined && document.querySelectorAll('.ttg-prose-row').length === 0))));
  await host.page.evaluate(() => window.tmuxToGoHost.command('setApplicationProse', { key: 'sleep', prose: 'follow' }));
  check('…follow gives the prose back', !!(await until(() => host.page.evaluate(() => document.querySelectorAll('.ttg-prose-row').length > 0))));
  const edited = await host.page.evaluate(() => [
    window.tmuxToGoHost.command('editApplications', { edits: [{ op: 'add', key: 'phone', name: 'Phone app' }] }),
    window.tmuxToGoHost.command('editApplications', { edits: [{ op: 'suggestions', key: 'phone', on: true }] }),
    window.tmuxToGoHost.command('editApplications', { edits: [{ op: 'layer', key: 'phone' }] }),
  ]);
  check('editApplications: two quick changes are both stored, a non-edit is refused', J(edited) === J([true, true, false]) && !!(await until(() => entry('phone')?.name === 'Phone app' && entry('phone').suggestions === true)), J({ edited, a: doc().applications }));
  await host.page.evaluate(() => window.tmuxToGoHost.setProfile({ toolbar: 'recents', proseText: true }));
  const off = await host.page.evaluate(() => ({ s: 'applications' in window.tmuxToGoHost.getState(), c: window.tmuxToGoHost.command('setApplicationProse', { key: 'sleep', prose: 'mono' }) }));
  check('without the profile field: no state.applications and the command is refused', off.s === false && off.c === false, J(off));
  check('no page errors (hosted)', host.errors.length === 0, host.errors.join(' | '));
  await host.ctx.close();

  await browser.close();
  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL  driver error', e); process.exit(2); });
