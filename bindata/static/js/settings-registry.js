// The settings registry: every page option described once, with one writer each.
// The page's own controls change an option through it (settings.set) and so does a
// native host (host-bridge.js: setSetting, runAction, getSettings, the `settings`
// message), so there is one code path. Design: tmuxtogo-ios DESIGN-settings.md;
// contract: README.md § Host bridge, *Settings*.
//
// The registry sits over the existing stores and moves nothing: a `shared` value
// stays in the shared store (state-store.js, every browser on this tmux server), a
// `device` value in this browser's local storage, a `tmux` value in a tmux option.
// Each group's entries are in their own file, resources/js/settings/<group>.js, so
// the group subplans add a file and one line in GROUPS below.
//
// An entry definition (in a group file):
//   { id: '<group>.<name>', label, help?, kind, scope, inView?,
//     options? (choice: [{ value, label }]), min?, max?, step?, unit? (range),
//     placeholder?, maxLength? (text),
//     read(deps) → value, write(deps, value) → true | false   (not for an action)
//     run(deps, value, ctx) → true | false                    (an action; `value`
//                                   one of its `options` when it has them, or
//                                   undefined; `ctx` from the page's own caller)
//     applies?(deps) → { applies, reason },
//     parent? (the id of the entry this one is a sub-control of: a host draws it right under
//              that row, indented), visibleWhen?(deps) (false: left out of the snapshot while
//              it does not matter; get and set still work, unlike present()),
//     idFrom? (the id prefix when it is not the group's: an entry that moved group keeps the id its
//              storage and hosts know it by; item 345),
//     section? (a heading inside the group that a run of entries sit under: a host draws it),
//     opensForm? (an action that shows a form of its own: a host closes its settings),
//     symbol? (a system symbol name a native host may draw beside the label),
//     on?(deps) → true | false   (an action that shows or hides something: true
//                                  while it is shown, so a host can mark the item),
//     hostControl? (the hostControls name of a host button that stands for this
//                   entry: a host drawing that button may leave the entry out),
//     hostHandles? (an action a host may do natively, named by the host's capability:
//                   when the profile has it — `<name>: true`, or <name> in hostHandles —
//                   run() hands the action to the host and opens nothing here),
//     hostRun?(deps, value) → true | false   (how it is handed over; true: done. Without
//                   it the bridge posts { type: 'hostTool', id, handle }) }
// `label`, `help`, `options`, `min`, `max`, `step` and `symbol` may also be functions of deps,
// read at each snapshot and each set (a probed font list, a size limit that follows
// the window, a menu item that says Show or Hide): the host always sees plain values.
// `deps` is { stateStore, manager, panel } — the manager and the panel reader are
// attached once the page is up (attach), so a reader must cope with them absent.
//
// The core (createSettings) is pure — no DOM, no store import of its own — so it
// runs under node (test/settings-registry.test.mjs) with fake deps.
import { stateStore, commonStore } from './state-store.js';
import { exposeGroup } from './settings/expose.js';
import { sidebarGroup } from './settings/sidebar.js';
import { previewGroup } from './settings/preview.js';
import { appearanceGroup } from './settings/appearance.js';
import { terminalGroup } from './settings/terminal.js';
import { tmuxGroup } from './settings/tmux.js';
import { toolbarGroup } from './settings/toolbar.js';
import { toolsGroup } from './settings/tools.js';
import { diagnosticsGroup } from './settings/diagnostics.js';
import { profileGroup } from './settings/profile.js';
import { BOTTOM_BAR_EVENT } from './bottom-bar.js';

export const KINDS = Object.freeze(['toggle', 'choice', 'range', 'text', 'action']);
export const SCOPES = Object.freeze(['shared', 'device', 'tmux']);
// The groups `current` can name (the element in front), beside the group ids.
export const CURRENTS = Object.freeze(['expose', 'sidebar', 'preview', 'terminal']);

// The page's groups, in the order a host lists them. 03–07 each add one line.
export const GROUPS = Object.freeze([exposeGroup, sidebarGroup, previewGroup, appearanceGroup, terminalGroup, tmuxGroup, toolbarGroup, toolsGroup, diagnosticsGroup, profileGroup]);

const DYNAMIC_FIELDS = ['label', 'help', 'section', 'options', 'min', 'max', 'step', 'symbol'];
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const sameValue = (a, b) => a === b || (Number.isNaN(a) && Number.isNaN(b));

// Is `value` allowed for the entry `def`? Kind by kind: a toggle takes a boolean, a
// choice one of its option values, a range a finite number in [min, max] (on the
// step from min, when there is one), a text a string no longer than maxLength.
export function validValue(def, value) {
  switch (def?.kind) {
    case 'toggle': return typeof value === 'boolean';
    case 'choice': return Array.isArray(def.options) && def.options.some((o) => sameValue(o.value, value));
    case 'range': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return false;
      if (typeof def.min === 'number' && value < def.min) return false;
      if (typeof def.max === 'number' && value > def.max) return false;
      if (typeof def.step === 'number' && def.step > 0) {
        const k = (value - (typeof def.min === 'number' ? def.min : 0)) / def.step;
        if (Math.abs(k - Math.round(k)) > 1e-9) return false;
      }
      return true;
    }
    case 'text':
      return typeof value === 'string' && (typeof def.maxLength !== 'number' || value.length <= def.maxLength);
    default: return false;   // an action has no value; an unknown kind takes nothing
  }
}

// A group definition's entries, checked: a known kind and scope, an id inside the
// group, a reader and a writer (or a runner, for an action). A bad definition is a
// programming error, so it throws when the registry is built (the unit tests build
// the page's own groups).
function checkDef(group, def) {
  const where = `settings: ${group.id}: ${def?.id}`;
  if (!isObj(def) || typeof def.id !== 'string' || !def.id.startsWith(`${def.idFrom || group.id}.`)) throw new Error(`${where}: bad id`);
  if (!KINDS.includes(def.kind)) throw new Error(`${where}: unknown kind ${def.kind}`);
  if (!SCOPES.includes(def.scope)) throw new Error(`${where}: unknown scope ${def.scope}`);
  if (typeof def.label !== 'function' && (typeof def.label !== 'string' || !def.label)) throw new Error(`${where}: no label`);
  if (def.kind === 'action') {
    if (typeof def.run !== 'function') throw new Error(`${where}: an action needs run()`);
  } else if (typeof def.read !== 'function' || typeof def.write !== 'function') {
    throw new Error(`${where}: needs read() and write()`);
  }
  if (def.kind === 'choice' && typeof def.options !== 'function' && (!Array.isArray(def.options) || !def.options.length)) throw new Error(`${where}: a choice needs options`);
  if (def.on !== undefined && (def.kind !== 'action' || typeof def.on !== 'function')) throw new Error(`${where}: on() is for an action`);
  if (def.symbol !== undefined && typeof def.symbol !== 'function' && typeof def.symbol !== 'string') throw new Error(`${where}: a symbol is a name`);
  if (def.section !== undefined && typeof def.section !== 'function' && (typeof def.section !== 'string' || !def.section)) throw new Error(`${where}: a section is a name`);
  if (def.visibleWhen !== undefined && typeof def.visibleWhen !== 'function') throw new Error(`${where}: visibleWhen() is a function`);
  if (def.parent !== undefined && (typeof def.parent !== 'string' || !def.parent)) throw new Error(`${where}: a parent is an entry id`);
  if (def.present !== undefined && typeof def.present !== 'function') throw new Error(`${where}: present() is a function`);
  return def;
}

// The element in front of the terminal, as a group id: Exposé while it is open, the
// windows sidebar while it is open, the preview while it is the panel region's
// panel or while its bar (or its full-screen grid) is on screen (pip.barShown: the
// bar is what a host's settings dialogue should open on, with its position first),
// else the terminal.
export function currentOf(deps) {
  const m = deps?.manager;
  if (m?.expose?.open) return 'expose';
  if (m?.sidebar && m.sidebar.collapsed === false) return 'sidebar';
  const panel = typeof deps?.panel === 'function' ? deps.panel() : null;
  if (panel === 'preview') return 'preview';
  if (m?.pip?.barShown === true) return 'preview';
  return 'terminal';
}

// Build a registry over `groups` with `deps`.
export function createSettings({ groups = GROUPS, deps = {} } = {}) {
  const d = { ...deps };
  const defs = new Map();
  const groupList = [];
  for (const g of groups) {
    if (!isObj(g) || typeof g.id !== 'string' || typeof g.entries !== 'function') throw new Error('settings: bad group');
    groupList.push({ id: g.id, label: g.label || g.id });
    for (const def of g.entries()) {
      checkDef(g, def);
      if (defs.has(def.id)) throw new Error(`settings: duplicate id ${def.id}`);
      defs.set(def.id, { ...def, group: g.id });
    }
  }
  const subs = new Set();
  let rev = 0;
  let lastJson = null;   // the content (current + entries) the last snapshot had

  // An entry with present(deps) false is not there at all right now: left out of the
  // snapshot (so a host's menu drops it), and set / run / entry refuse it. For a tool
  // that only makes sense while something is on screen (tools.pinnedBar).
  const presentOf = (def) => {
    if (typeof def.present !== 'function') return true;
    try { return def.present(d) !== false; } catch { return true; }
  };

  const visibleOf = (def) => {
    if (typeof def.visibleWhen !== 'function') return true;
    try { return def.visibleWhen(d) !== false; } catch { return true; }
  };
  const appliesOf = (def) => {
    if (typeof def.applies !== 'function') return { applies: true, reason: null };
    try {
      const a = def.applies(d);
      return a && a.applies === false ? { applies: false, reason: a.reason || null } : { applies: true, reason: null };
    } catch { return { applies: true, reason: null }; }
  };

  // The definition with its function-valued fields read now (see the header).
  const resolved = (def) => {
    let r = def;
    for (const k of DYNAMIC_FIELDS) {
      if (typeof def[k] !== 'function') continue;
      if (r === def) r = { ...def };
      try { r[k] = def[k](d); } catch { r[k] = undefined; }
    }
    if (r.kind === 'choice' && !Array.isArray(r.options)) r = { ...r, options: [] };
    if (typeof r.label !== 'string' || !r.label) r = { ...r, label: def.id };
    return r;
  };

  const readOf = (def) => {
    if (def.kind === 'action') return null;
    try { return def.read(d); } catch { return null; }
  };

  // The entry as a host sees it: plain data, the value read now.
  const describe = (raw) => {
    const def = resolved(raw);
    const e = { id: def.id, group: def.group, label: def.label, kind: def.kind, value: readOf(def), scope: def.scope };
    if (def.help) e.help = def.help;
    // An option may say it is the current one (`on`: a host ticks it).
    if (def.kind === 'choice' || (def.kind === 'action' && Array.isArray(def.options))) {
      e.options = def.options.map((o) => (typeof o.on === 'boolean' ? { value: o.value, label: o.label, on: o.on } : { value: o.value, label: o.label }));
    }
    if (def.kind === 'range') for (const k of ['min', 'max', 'step', 'unit']) if (def[k] !== undefined) e[k] = def[k];
    if (def.kind === 'text') for (const k of ['placeholder', 'maxLength']) if (def[k] !== undefined) e[k] = def[k];
    const a = appliesOf(def);
    e.applies = a.applies;
    if (!a.applies && a.reason) e.reason = a.reason;
    e.inView = def.inView === true;
    if (typeof def.symbol === 'string' && def.symbol) e.symbol = def.symbol;
    if (typeof def.parent === 'string' && def.parent) e.parent = def.parent;
    if (typeof def.section === 'string' && def.section) e.section = def.section;
    if (def.opensForm === true) e.opensForm = true;
    if (typeof def.hostControl === 'string' && def.hostControl) e.hostControl = def.hostControl;
    if (typeof def.hostHandles === 'string' && def.hostHandles) e.hostHandles = def.hostHandles;
    if (def.kind === 'action' && typeof def.on === 'function') {
      try { e.on = def.on(d) === true; } catch { /* left out: the host draws no mark */ }
    }
    return e;
  };

  const notify = () => {
    for (const fn of subs) {
      try { fn(); } catch (e) { /* a listener must not break the writer */ }
    }
  };

  const registry = {
    // The deps the readers and writers get; the page adds the manager once it is up.
    attach(more) {
      Object.assign(d, more);
      notify();
    },
    get deps() { return d; },

    get groups() { return groupList.map((g) => ({ ...g })); },
    has(id) { return defs.has(id); },
    // Whether the entry is there right now (present(), see presentOf).
    present(id) { const def = defs.get(id); return !!def && presentOf(def); },
    ids() { return [...defs.keys()]; },

    // The current value of an option (undefined for an unknown id; null for an action).
    get(id) {
      const def = defs.get(id);
      return def ? readOf(def) : undefined;
    },

    // The described entry (a copy), or null.
    entry(id) {
      const def = defs.get(id);
      return def && presentOf(def) ? describe(def) : null;
    },

    // Change an option: the only way the page or a host writes one. True when the
    // value is allowed and written (also when it equals the current value); false
    // for an unknown id, an action, a value not allowed, an entry that does not
    // apply now, or a write the writer refuses. `strict` (the host's setSetting) also
    // refuses a shared or tmux write on a read-only server: the page's own buttons
    // keep changing this browser's copy there, as they always have.
    set(id, value, { strict = false } = {}) {
      const def = defs.get(id);
      if (!def || def.kind === 'action' || !presentOf(def) || !validValue(resolved(def), value)) return false;
      if (!appliesOf(def).applies) return false;
      if (strict && def.scope !== 'device' && d.manager?.readOnly) return false;
      let ok = false;
      try { ok = def.write(d, value) === true; } catch { ok = false; }
      notify();
      return ok;
    },

    // Run an action: true when it ran, as the page's own button would run it. An
    // action with `options` takes one of their values, or none (it then lets the
    // user choose in the page); one without takes none. `ctx` is for the page's own
    // callers (the control that asked, to anchor a question at).
    run(id, value, ctx) {
      const def = defs.get(id);
      if (!def || def.kind !== 'action' || !presentOf(def) || !appliesOf(def).applies) return false;
      // A host that does this itself (the entry's `hostHandles`, named in the host's
      // profile; host-bridge.js gives the deps): hand it over, open nothing here. The
      // page's own controls and chords come through here too, so they reach the host.
      // With its own `hostRun(deps, value)` the entry asks the host itself (true: done);
      // a false answer runs the page's own action after all.
      if (typeof def.hostHandles === 'string' && typeof d.hostTakes === 'function' && d.hostTakes(def.hostHandles)) {
        if (typeof def.hostRun === 'function') {
          let done = false;
          try { done = def.hostRun(d, value) === true; } catch { done = false; }
          if (done) { notify(); return true; }
        } else {
          let ok = false;
          try { ok = d.toHost?.(def.id, def.hostHandles, value) === true; } catch { ok = false; }
          return ok;
        }
      }
      if (value !== undefined) {
        const opts = resolved(def).options;
        if (!Array.isArray(opts) || !opts.some((o) => sameValue(o.value, value))) return false;
      }
      let ok = false;
      try { ok = def.run(d, value, ctx) === true; } catch { ok = false; }
      notify();
      return ok;
    },

    // The group of the element in front (see currentOf).
    current() { return currentOf(d); },

    // { rev, current, groups, entries } with every value read now. `rev` goes up by
    // one each time the content differs from the snapshot before it.
    snapshot() {
      const content = { current: currentOf(d), entries: [...defs.values()].filter((x) => presentOf(x) && visibleOf(x)).map(describe) };
      const json = JSON.stringify(content);
      if (json !== lastJson) {
        if (lastJson !== null) rev += 1;
        lastJson = json;
      }
      return { rev, current: content.current, groups: groupList.map((g) => ({ ...g })), entries: content.entries };
    },

    get rev() { return rev; },

    // fn() runs whenever something may have changed (a write, a store change, a
    // notify): listeners compare snapshots themselves (the bridge does, per frame).
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },

    // Something outside the shared store changed (local storage, a tmux reply, a
    // panel opening): tell the listeners.
    notify,
  };
  return registry;
}

// The page's registry. Components import it, like stateStore: they are built
// before anything could be injected. The shared store's subscription covers a
// change made by any route, another browser included.
export const settings = createSettings({ groups: GROUPS, deps: { stateStore, commonStore } });
stateStore.subscribe(() => settings.notify());
commonStore.subscribe(() => settings.notify());
// The side|bottom choice lives in local storage; whoever flips it dispatches this.
globalThis.addEventListener?.(BOTTOM_BAR_EVENT, () => settings.notify());
