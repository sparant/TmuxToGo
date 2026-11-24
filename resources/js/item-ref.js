// Item refs: every place that names a window names an ITEM, `kind:id`.
//   tmux:@12        a tmux window
//   service:grafana a service on the remote machine (plan-remote-services, item 106)
// Kinds to come (logs, files, notes) plug into the same shape.
//
// A bare id stored before this model ("@12") reads as `tmux:@12`: stores migrate
// ON READ (`legacy`/`migrate`), and everything writes `kind:id`. Pure and
// import-free so `node --test` loads it.

export const TMUX = 'tmux';
export const SERVICE = 'service';
const KIND = /^[a-z][a-z0-9_-]*$/;

// parse("tmux:@12") -> {kind:'tmux', id:'@12'}; a bare "@12" is read as tmux;
// anything else (empty, "tmux:", an unknown shape) -> null.
export function parse(ref) {
  if (typeof ref !== 'string' || !ref) return null;
  const i = ref.indexOf(':');
  if (i < 0) return /^@\d+$/.test(ref) ? { kind: TMUX, id: ref } : null;
  const kind = ref.slice(0, i), id = ref.slice(i + 1);
  if (!KIND.test(kind) || !id) return null;
  return { kind, id };
}

export function format(kind, id) {
  if (!KIND.test(String(kind)) || id == null || id === '') throw new Error(`bad item: ${kind}:${id}`);
  return `${kind}:${id}`;
}

export const kindOf = (ref) => parse(ref)?.kind ?? null;
export const idOf = (ref) => parse(ref)?.id ?? null;
export const isTmux = (ref) => kindOf(ref) === TMUX;
export const isService = (ref) => kindOf(ref) === SERVICE;

// legacy("@12") -> "tmux:@12"; an already-formed ref is returned as it is;
// unreadable input -> null.
export function legacy(ref) {
  const p = parse(ref);
  return p ? `${p.kind}:${p.id}` : null;
}

// migrate: a persisted list of ids/refs -> refs, dropping unreadable entries and
// duplicates (first wins, order kept).
export function migrateList(list) {
  const seen = new Set(), out = [];
  for (const r of Array.isArray(list) ? list : []) {
    const m = legacy(r);
    if (m && !seen.has(m)) { seen.add(m); out.push(m); }
  }
  return out;
}

// migrate an object keyed by ids/refs (same collision rule: first key wins).
export function migrateKeys(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj && typeof obj === 'object' ? obj : {})) {
    const m = legacy(k);
    if (m && !(m in out)) out[m] = v;
  }
  return out;
}
