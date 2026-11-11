// The paste box — the fallback for pasting from the phone's clipboard when the
// page cannot read it directly (navigator.clipboard missing, or the read refused).
// A text box that takes the system's own Paste (long-press → Paste on iOS) and
// hands the text over; typing and Send works too. Plain DOM, one at a time.

let open = null;

export function openPasteBox(onText) {
  closePasteBox();
  const doc = globalThis.document;
  const wrap = doc.createElement('div');
  wrap.className = 'wt-paste-box';
  wrap.style.cssText = `position: fixed; inset: 0; z-index: 30001; background: rgba(0,0,0,0.6);
    display: flex; align-items: flex-start; justify-content: center; padding-top: 12vh;`;
  const card = doc.createElement('div');
  card.style.cssText = `background: #16213e; border: 1px solid #4a9eff; border-radius: 12px;
    padding: 12px; width: min(92vw, 520px); box-sizing: border-box; color: #ccc;
    font: 14px -apple-system, system-ui, sans-serif;`;
  card.innerHTML = '<div style="margin-bottom:8px">Long-press the box and choose <b>Paste</b>.</div>';
  const ta = doc.createElement('textarea');
  ta.rows = 4;
  ta.style.cssText = `width: 100%; box-sizing: border-box; background: #1a1a2e; color: #fff;
    border: 1px solid #0f3460; border-radius: 6px; padding: 8px; font: 14px Menlo, monospace;`;
  const row = doc.createElement('div');
  row.style.cssText = 'display: flex; gap: 8px; justify-content: flex-end; margin-top: 8px;';
  const btn = (label, fn) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.dataset.action = label.toLowerCase();
    b.style.cssText = `background: #0f3460; color: #fff; border: 1px solid #4a9eff;
      border-radius: 6px; padding: 8px 16px; font: inherit;`;
    b.addEventListener('click', fn);
    return b;
  };
  const send = (text) => { closePasteBox(); if (text) onText(text); };
  ta.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!text) return;               // let a non-text paste land in the box
    e.preventDefault();
    send(text);
  });
  row.append(btn('Cancel', () => closePasteBox()), btn('Send', () => send(ta.value)));
  card.append(ta, row);
  wrap.appendChild(card);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) closePasteBox(); });
  doc.body.appendChild(wrap);
  open = wrap;
  ta.focus();
  return wrap;
}

export function closePasteBox() {
  if (open) open.remove();
  open = null;
}
