// Shared helper of the desktop layout-invariant driver (item 254, verify-desktop-layout.js).
//
// Generic, implementation-agnostic geometry checks run IN THE PAGE: they know nothing about
// how a surface is built, only boxes, clipping and hit-testing. Install once per page with
// `await install(page)`; then `page.evaluate(() => window.__li.…)`.
//
//   __li.box(el)                 the element's border box, rounded, { x, y, w, h, r, b }
//   __li.painted(el, stop, {viewport}) the part of el's box that can paint: its box clipped by every
//                                ancestor (across shadow roots) that clips overflow, up to and
//                                NOT including `stop`; null when nothing is left or it is hidden
//   __li.outside(section, opts)  descendants of `section` (through open shadow roots) whose
//                                painted box reaches outside the section's own box by more than
//                                1px; opts.allow = [{ sel, why }] declared overlays (skipped with
//                                their subtree); position:fixed descendants are always reported
//                                unless allowed (they escape every box)
//   __li.overlaps(list, {raw})   pairs of [{ name, el }] whose painted boxes intersect by more
//                                than 1px on both axes
//   __li.hit(el)                 is el the target at its own centre? { ok, at, centre } — the
//                                hit is resolved through shadow roots down to the deepest node
//   __li.onScreen(el)            the element's box inside the viewport (1px tolerance)
//   __li.describe(el)            tag.class[data] for reports
//
// The tolerance (TOL = 1 px) absorbs sub-pixel rounding and hairline borders.
const TOL = 1;

function inPage(TOL) {
  const up = (n) => (n.parentNode && n.parentNode.nodeType === 11 ? n.parentNode.host : n.parentNode) || null;
  const rnd = (v) => Math.round(v * 10) / 10;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { x: rnd(r.left), y: rnd(r.top), w: rnd(r.width), h: rnd(r.height), r: rnd(r.right), b: rnd(r.bottom) };
  };
  const describe = (el) => {
    if (!el || el.nodeType !== 1) return String(el);
    const cls = [...el.classList].slice(0, 3).join('.');
    const data = el.dataset?.win ? `[win=${el.dataset.win}]` : el.dataset?.section ? `[section=${el.dataset.section}]` : '';
    const txt = (el.children.length ? '' : (el.textContent || '').trim().slice(0, 24));
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${data}${txt ? ` "${txt}"` : ''}`;
  };
  const hidden = (el) => {
    for (let e = el; e && e.nodeType === 1; e = up(e)) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true;
    }
    return false;
  };
  const clips = (cs) => cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || (cs.contain && /paint|strict|content/.test(cs.contain));
  const inter = (a, b) => {
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), r = Math.min(a.r, b.r), bt = Math.min(a.b, b.b);
    return r - x > 0 && bt - y > 0 ? { x, y, r, b: bt, w: rnd(r - x), h: rnd(bt - y) } : null;
  };
  // The painted part of el: its box cut by every clipping ancestor below `stop`. A fixed
  // element is clipped only by the viewport.
  const painted = (el, stop = null, { viewport = true } = {}) => {
    if (hidden(el)) return null;
    let p = box(el);
    if (!(p.w > 0 && p.h > 0)) return null;
    const fixed = getComputedStyle(el).position === 'fixed';
    if (!fixed) {
      for (let a = up(el); a && a !== stop && a.nodeType === 1; a = up(a)) {
        const cs = getComputedStyle(a);
        if (cs.position === 'fixed') { if (clips(cs)) p = inter(p, box(a)); break; }
        if (clips(cs)) { p = inter(p, box(a)); if (!p) return null; }
      }
    }
    const vp = { x: 0, y: 0, r: innerWidth, b: innerHeight };
    return p && viewport ? inter(p, vp) : p;
  };
  const descendants = function* (root) {
    const kids = (n) => [...(n.shadowRoot ? n.shadowRoot.children : []), ...n.children];
    const stack = kids(root).reverse();
    while (stack.length) {
      const n = stack.pop();
      yield n;
      stack.push(...kids(n).reverse());
    }
  };
  const matches = (el, allow) => allow.find((a) => { try { return el.matches(a.sel); } catch (e) { return false; } });
  const outside = (section, { allow = [] } = {}) => {
    // The section's own box against what its descendants paint INSIDE it (clipped by the
    // clipping boxes between them and it, not by the viewport or an outer scroller): a
    // layout answer that holds wherever the section is scrolled to.
    const sb = box(section);
    const bad = [];
    const skip = new Set();
    for (const el of descendants(section)) {
      let s = false;
      for (let a = el; a && a !== section; a = up(a)) if (skip.has(a)) { s = true; break; }
      if (s) continue;
      if (matches(el, allow)) { skip.add(el); continue; }
      // Clipped by the section itself too: a section that clips its overflow keeps its content.
      const p = painted(el, up(section), { viewport: false });
      if (!p) continue;
      const fixed = getComputedStyle(el).position === 'fixed';
      const out = Math.max(sb.x - p.x, sb.y - p.y, p.r - sb.r, p.b - sb.b);
      if (fixed || out > TOL) bad.push({ el: describe(el), fixed, by: rnd(out), at: p, section: box(section) });
      if (bad.length >= 6) break;
    }
    return bad;
  };
  // raw: compare the boxes as laid out (siblings in one scrolling column, wherever they are
  // scrolled); else what paints on screen.
  const overlaps = (list, { raw = false } = {}) => {
    const out = [];
    const ps = list.map((s) => ({ ...s, p: s.el && (raw ? (hidden(s.el) ? null : box(s.el)) : painted(s.el)) }));
    for (let i = 0; i < ps.length; i++) {
      for (let j = i + 1; j < ps.length; j++) {
        const a = ps[i], b = ps[j];
        if (!a.p || !b.p) continue;
        const x = inter(a.p, b.p);
        if (x && x.w > TOL && x.h > TOL) out.push({ a: a.name, b: b.name, at: x });
      }
    }
    return out;
  };
  const deepAt = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  };
  const contains = (a, b) => { for (let e = b; e; e = up(e)) if (e === a) return true; return false; };
  const hit = (el) => {
    const p = painted(el);
    if (!p) return { ok: false, at: 'not painted', centre: null };
    const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
    const at = deepAt(cx, cy);
    return { ok: !!at && contains(el, at), at: describe(at), centre: [rnd(cx), rnd(cy)] };
  };
  const onScreen = (el) => {
    const b = box(el);
    return b.x >= -TOL && b.y >= -TOL && b.r <= innerWidth + TOL && b.b <= innerHeight + TOL;
  };
  return { box, painted, outside, overlaps, hit, onScreen, describe, deepAt, inter };
}

async function install(page) {
  await page.evaluate(([src, tol]) => { window.__li = (0, eval)(`(${src})`)(tol); }, [inPage.toString(), TOL]);
}

module.exports = { install, TOL, inPage };
