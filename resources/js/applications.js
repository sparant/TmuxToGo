// Applications (items 288, 232, 302): the one list of applications a person manages, and the
// edits to it (sent one change at a time). Pure (test/applications.test.mjs).
//
// The data is this server's layer, as the layout carries it (layout.sequenceGroups:
// { applications: [{ key, name?, match, groups?, suggestions?, prose? }], groups? }), kept in the
// machine's settings file (pkg/tmux/applications.go). On top of it: the BUILT-IN recognised
// applications (tmuxtogo names them with no pattern), listed whether or not the file has an
// entry; giving a built-in a setting stores an entry with its key.
//
// Prose per application is one override (item 302): "Always monospace" (prose: "mono"; false
// reads the same), else the application follows the one Smart text switch (no field). There is
// no per-application "on": the switch off beats everything.

export const BUILTIN_APPS = Object.freeze([
  { key: 'claude', name: 'Claude', how: 'Claude Code: its program, its script, or the title it sets' },
  { key: 'codex', name: 'Codex', how: 'the program named codex' },
  { key: 'gemini', name: 'Gemini', how: 'the program named gemini, or the title Gemini CLI sets' },
  { key: 'vim', name: 'Vim', how: 'the program named vim, or the title it sets' },
  { key: 'nvim', name: 'Neovim', how: 'the program named nvim, or the title it sets' },
  { key: 'shell', name: 'Shell', how: 'bash, zsh, fish, sh and other shells' },
  { key: 'ssh', name: 'SSH', how: 'ssh or mosh with no remote command' },
].map((a) => Object.freeze(a)));

export const PROSE_CHOICES = Object.freeze(['follow', 'mono']);
export const MAX_NAME = 40;
export const MAX_PATTERN = 500;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const builtinOf = (key) => BUILTIN_APPS.find((b) => b.key === key) || null;
export const isBuiltin = (key) => builtinOf(key) !== null;

// The stored prose flag means the monospace override: false or "mono".
export const isMonoProse = (v) => v === false || v === 'mono';

const applicationsOf = (layer) => (Array.isArray(layer?.applications) ? layer.applications.filter((a) => isObj(a) && typeof a.key === 'string' && a.key) : []);
export const groupsOf = (layer) => (Array.isArray(layer?.groups) ? layer.groups.filter((g) => isObj(g) && typeof g.id === 'string') : []);

// Suggestions in compose (item 236): a record without the field means on for Claude only.
export const suggestionsOn = (key, entry) => (typeof entry?.suggestions === 'boolean' ? entry.suggestions : key === 'claude');

const row = (key, entry, running) => {
  const b = builtinOf(key);
  const isRunning = running?.key === key;
  return {
    key,
    name: entry?.name || b?.name || (isRunning && running.label) || key,
    builtin: !!b,
    inFile: !!entry,
    match: Array.isArray(entry?.match) ? [...entry.match] : [],
    groups: Array.isArray(entry?.groups) ? [...entry.groups] : [],
    suggestions: suggestionsOn(key, entry),
    prose: isMonoProse(entry?.prose) ? 'mono' : 'follow',
    running: isRunning,
  };
};

// The list a person sees: the built-ins (in their order), then their own in the file's order,
// then the running application when it is neither. `running` is { key, label } or null.
export function appList(layer, running = null) {
  const apps = applicationsOf(layer);
  const byKey = new Map(apps.map((a) => [a.key, a]));
  const out = BUILTIN_APPS.map((b) => row(b.key, byKey.get(b.key), running));
  for (const a of apps) if (!isBuiltin(a.key)) out.push(row(a.key, a, running));
  if (running?.key && !out.some((a) => a.key === running.key)) out.push(row(running.key, null, running));
  return out;
}

// The application of a pane, for its override: the recognised key (the focused pane's), else
// what tmux names as its command (a version-named process is Claude Code's).
export function paneAppKey({ app = null, command = null } = {}) {
  if (typeof app === 'string' && app) return app;
  const c = typeof command === 'string' ? command.trim().toLowerCase() : '';
  if (!c) return null;
  return /^\d+\.\d+\.\d+$/.test(c) || c === 'claude-code' ? 'claude' : c;
}

// The name of the pane's application when it is set to Always monospace, else ''.
export function monoOverride(layer, pane) {
  const key = paneAppKey(pane);
  if (!key) return '';
  const e = applicationsOf(layer).find((a) => a.key === key);
  if (!e || !isMonoProse(e.prose)) return '';
  return e.name || builtinOf(key)?.name || key;
}

// ---- edits -------------------------------------------------------------------------------
// A change is sent as that change, never as the whole layer: a layer built from the last
// layout push replaces whatever was saved after it (two quick edits lost the first). Each
// function takes the layer as this view has it and returns the edits to send (a list;
// pkg/tmux/appedit.go applies them to what the file holds then), or null (refused).
export const EDIT_OPS = Object.freeze(['add', 'delete', 'name', 'match', 'group', 'order', 'move', 'suggestions', 'prose']);

const validKey = (key) => typeof key === 'string' && /^[A-Za-z0-9._+@-]{1,40}$/.test(key);
const entryOf = (layer, key) => applicationsOf(layer).find((a) => a.key === key) || null;

// One edit of application `key`. `create`: it is listed without an entry (a built-in, or the
// running one), so the edit may make it; otherwise a deleted application stays deleted.
function one(layer, key, op, fields = {}) {
  if (!validKey(key)) return null;
  return [{ op, key, ...fields, ...(isBuiltin(key) || !entryOf(layer, key) ? { create: true } : {}) }];
}

export function setProse(layer, key, choice) {
  if (!PROSE_CHOICES.includes(choice)) return null;
  return one(layer, key, 'prose', { prose: choice });
}

export function setSuggestions(layer, key, on) {
  return one(layer, key, 'suggestions', { on: !!on });
}

export const validName = (name) => typeof name === 'string' && [...name].length <= MAX_NAME && !/[\0\r\n\t]/.test(name);

// A built-in with an empty name goes back to its own name; an own application needs one.
export function rename(layer, key, name) {
  const n = String(name ?? '').trim();
  if (!validName(n) || (!n && !isBuiltin(key))) return null;
  return one(layer, key, 'name', { name: n === builtinOf(key)?.name ? '' : n });
}

// Patterns as typed, one per line; blank lines dropped.
export const patternLines = (text) => String(text ?? '').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() !== '');

export function setPatterns(layer, key, patterns) {
  if (!Array.isArray(patterns) || !patterns.every((p) => typeof p === 'string' && p && p.length <= MAX_PATTERN)) return null;
  return one(layer, key, 'match', { match: [...patterns] });
}

// The application's ordered groups: turn one on (at the end) or off.
export function enableGroup(layer, key, id, on) {
  return one(layer, key, 'group', { id, on: !!on });
}

// Move an enabled group one place up (-1) or down (+1) among the application's groups that
// the layer has (an id it does not know keeps its place).
export function moveGroup(layer, key, id, by) {
  const known = new Set(groupsOf(layer).map((g) => g.id));
  const ids = (entryOf(layer, key)?.groups || []).filter((x) => known.has(x));
  const at = ids.indexOf(id);
  const to = at + (by < 0 ? -1 : 1);
  if (at < 0 || to < 0 || to >= ids.length) return null;
  return one(layer, key, 'move', { id, by: by < 0 ? -1 : 1 });
}

// A key from a name (the phone app's rule): lower case, runs of anything else as one "-".
export function slug(name) {
  return String(name ?? '').toLowerCase().replace(/[^a-z0-9._+@]+/g, '-').replace(/^-+/, '').slice(0, 40).replace(/-+$/, '');
}

export function newKey(layer, name) {
  const base = slug(name) || 'app';
  const taken = new Set([...applicationsOf(layer).map((a) => a.key), ...BUILTIN_APPS.map((b) => b.key)]);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base.slice(0, 36)}-${n}`)) n++;
  return `${base.slice(0, 36)}-${n}`;
}

// A new application of the person's own: { edits, key }, or null.
export function addApp(layer, name) {
  const n = String(name ?? '').trim();
  if (!n || !validName(n)) return null;
  const key = newKey(layer, n);
  return { key, edits: [{ op: 'add', key, name: n }] };
}

export function deleteApp(layer, key) {
  if (isBuiltin(key) || !entryOf(layer, key)) return null;
  return [{ op: 'delete', key }];
}

// A list of edits from outside (the host bridge's editApplications): the known fields of
// each, or null when one is not an edit. The server checks what each op needs.
export function editsArg(list) {
  if (!Array.isArray(list) || list.length === 0 || list.length > 200) return null;
  const strings = (v) => Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === 'string' && x.length <= MAX_PATTERN);
  const out = [];
  for (const e of list) {
    if (!isObj(e) || !EDIT_OPS.includes(e.op) || !validKey(e.key)) return null;
    const x = { op: e.op, key: e.key };
    if (e.create === true) x.create = true;
    if (e.name !== undefined) { if (!validName(e.name)) return null; x.name = e.name; }
    for (const f of ['match', 'ids']) if (e[f] !== undefined) { if (!strings(e[f])) return null; x[f] = [...e[f]]; }
    if (e.id !== undefined) { if (typeof e.id !== 'string' || !e.id || e.id.length > 64) return null; x.id = e.id; }
    if (e.by !== undefined) { if (e.by !== 1 && e.by !== -1) return null; x.by = e.by; }
    if (e.on !== undefined) { if (typeof e.on !== 'boolean') return null; x.on = e.on; }
    if (e.prose !== undefined) { if (!PROSE_CHOICES.includes(e.prose)) return null; x.prose = e.prose; }
    out.push(x);
  }
  return out;
}
