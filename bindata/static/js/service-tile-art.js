// What a service's tile shows (item 354): the last picture the service gave (an <img> of a stored
// data URL, never markup), else a designed card (glyph, name, address, whether it answers). Drawn
// over the tile's terminal, which keeps the plain lines underneath for search and accessibility.
// One art element per frame, re-used while the content is the same. Styles are inline: the tiles
// live in shadow roots.

const hue = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) % 360; return h; };

const set = (el, css) => { for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v); return el; };

// `frame`: the tile's frame element. `shot`: { image?, card?: { name, address, alive, how } }.
// Returns 'image', 'card' or 'none' (nothing drawn: the lines show).
export function paintServiceArt(frame, shot) {
  if (!frame) return 'none';
  const doc = frame.ownerDocument;
  const want = shot?.image ? 'image' : shot?.card ? 'card' : 'none';
  const sig = want === 'image' ? shot.image : want === 'card' ? JSON.stringify(shot.card) : '';
  let art = frame.querySelector(':scope > .svc-art');
  if (want === 'none') { art?.remove(); return 'none'; }
  if (art && art.dataset.sig === sig) return want;
  art?.remove();
  art = doc.createElement('div');
  art.className = 'svc-art';
  art.dataset.sig = sig;
  art.dataset.kind = want;
  set(art, { position: 'absolute', inset: '0', 'z-index': '1', 'pointer-events': 'none', overflow: 'hidden', background: '#1a1a2e' });
  if (want === 'image') {
    const img = doc.createElement('img');
    img.alt = '';
    img.draggable = false;
    img.src = shot.image;
    set(img, { width: '100%', height: '100%', 'object-fit': 'cover', 'object-position': 'top left', display: 'block' });
    art.appendChild(img);
  } else {
    const c = shot.card;
    const h = hue(c.name);
    set(art, {
      background: `linear-gradient(135deg, hsl(${h} 45% 22%), hsl(${(h + 40) % 360} 45% 12%))`,
      display: 'flex', 'flex-direction': 'column', 'align-items': 'center', 'justify-content': 'center',
      gap: '4px', padding: '6%', 'text-align': 'center', color: '#eee', font: '13px var(--ttg-ui-font)',
    });
    const mk = (cls, text, css) => {
      const e = doc.createElement('div');
      e.className = cls;
      e.textContent = text;
      art.appendChild(set(e, { 'max-width': '100%', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap', ...css }));
    };
    const initial = ([...String(c.name || '?')][0] || '?').toUpperCase();
    mk('svc-art-glyph', initial, { 'font-size': '2.4em', 'font-weight': '700', opacity: '0.9', 'line-height': '1.1' });
    mk('svc-art-name', c.name || '', { 'font-weight': '600', 'font-size': '1.1em' });
    mk('svc-art-addr', c.address || '', { opacity: '0.65', 'font-size': '0.85em' });
    mk('svc-art-state', `${c.alive ? '● answering' : '○ not answering'} · ${c.how || ''}`,
      { 'font-size': '0.8em', color: c.alive ? '#7ee787' : '#ff9a8b' });
  }
  frame.appendChild(art);
  return want;
}
