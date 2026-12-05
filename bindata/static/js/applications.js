// Applications (items 288, 232, 302): the one list of applications a person manages, and the
// edits to it. Pure (test/applications.test.mjs).
//
// The data is this server's layer, as the layout carries it (layout.sequenceGroups:
// { applications: [{ key, name?, match, groups?, suggestions?, prose? }], groups? }), kept in the
// machine's settings file (pkg/tmux/applications.go). On top of it: the BUILT-IN recognised
// applications (webtmux names them with no pattern), listed whether or not the file has an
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

// ---- edits: each takes the layer and returns the new one to save, or null (refused) -------
// `groups` is carried only when the layer has it: a server whose groups were never written
// keeps them unwritten (the phone app reads that as "migrate me").
const withApps = (layer, applications) => ({
  applications,
  ...(Array.isArray(layer?.groups) ? { groups: layer.groups } : {}),
});

// Change application `key`, making its entry when there is none.
function change(layer, key, fn) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9._+@-]{1,40}$/.test(key)) return null;
  const apps = applicationsOf(layer).map((a) => ({ ...a }));
  let i = apps.findIndex((a) => a.key === key);
  if (i < 0) { apps.push({ key, match: [] }); i = apps.length - 1; }
  if (!Array.isArray(apps[i].match)) apps[i].match = [];
  fn(apps[i]);
  return withApps(layer, apps);
}

// "Follow" is sent as prose: null: a save that leaves the field out keeps what the file holds.
export function setProse(layer, key, choice) {
  if (!PROSE_CHOICES.includes(choice)) return null;
  return change(layer, key, (a) => { a.prose = choice === 'mono' ? 'mono' : null; });
}

export function setSuggestions(layer, key, on) {
  return change(layer, key, (a) => { a.suggestions = !!on; });
}

export const validName = (name) => typeof name === 'string' && [...name].length <= MAX_NAME && !/[\0\r\n\t]/.test(name);

// A built-in with an empty name goes back to its own name; an own application needs one.
export function rename(layer, key, name) {
  const n = String(name ?? '').trim();
  if (!validName(n) || (!n && !isBuiltin(key))) return null;
  return change(layer, key, (a) => { if (n && n !== builtinOf(key)?.name) a.name = n; else delete a.name; });
}

// Patterns as typed, one per line; blank lines dropped.
export const patternLines = (text) => String(text ?? '').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim() !== '');

export function setPatterns(layer, key, patterns) {
  if (!Array.isArray(patterns) || !patterns.every((p) => typeof p === 'string' && p && p.length <= MAX_PATTERN)) return null;
  return change(layer, key, (a) => { a.match = [...patterns]; });
}

// The application's ordered groups: turn one on (at the end) or off.
export function enableGroup(layer, key, id, on) {
  return change(layer, key, (a) => {
    const g = Array.isArray(a.groups) ? a.groups.filter((x) => x !== id) : [];
    if (on) g.push(id);
    a.groups = g;
  });
}

// Move an enabled group one place up (-1) or down (+1) among the application's groups that
// the layer has (an id it does not know keeps its place).
export function moveGroup(layer, key, id, by) {
  const known = new Set(groupsOf(layer).map((g) => g.id));
  const entry = applicationsOf(layer).find((a) => a.key === key);
  const g = Array.isArray(entry?.groups) ? [...entry.groups] : [];
  const places = g.map((x, i) => (known.has(x) ? i : -1)).filter((i) => i >= 0);
  const at = places.findIndex((i) => g[i] === id);
  const to = at + (by < 0 ? -1 : 1);
  if (at < 0 || to < 0 || to >= places.length) return null;
  [g[places[at]], g[places[to]]] = [g[places[to]], g[places[at]]];
  return change(layer, key, (a) => { a.groups = g; });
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

// A new application of the person's own: { layer, key }, or null.
export function addApp(layer, name) {
  const n = String(name ?? '').trim();
  if (!n || !validName(n)) return null;
  const key = newKey(layer, n);
  return { key, layer: withApps(layer, [...applicationsOf(layer), { key, name: n, match: [] }]) };
}

export function deleteApp(layer, key) {
  if (isBuiltin(key)) return null;
  const apps = applicationsOf(layer);
  if (!apps.some((a) => a.key === key)) return null;
  return withApps(layer, apps.filter((a) => a.key !== key));
}
