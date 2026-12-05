// Shared helpers for the live interview room.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const app = () => $('#app');
export const now = () => Date.now();
export const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const duration = ms => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(sec).padStart(2, '0');
};
export const randomId = () => 'ipx-' + [...crypto.getRandomValues(new Uint8Array(10))].map(b => (b % 36).toString(36)).join('');
export const store = {
  get(k, area = localStorage) { try { return JSON.parse(area.getItem(k) || 'null'); } catch { return null; } },
  set(k, v, area = localStorage) { try { area.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};
export const debounce = (fn, ms) => {
  let t = 0;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export function toast(text, ms = 3800) {
  const root = $('#toast-root');
  root.innerHTML = `<div class="toast">${esc(text)}</div>`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (root.innerHTML = ''), ms);
}
export function modal(html, cls = '') {
  $('#modal-root').innerHTML = `<div class="modal-backdrop"><div class="modal ${cls}" role="alertdialog" aria-modal="true">${html}</div></div>`;
  return $('#modal-root .modal');
}
export const closeModal = () => ($('#modal-root').innerHTML = '');
export const topbar = (right = '') => `
  <header class="topbar">
    <a class="brand" href="./"><span class="brand-mark">TIR</span><span>Tech Interview Room <span style="opacity:.7;font-weight:700">Live</span></span></a>
    <span class="spacer"></span>${right}
  </header>`;

/** Tabs: buttons with data-tab, panes with data-pane, inside root. */
export function tabs(root, onChange = () => {}) {
  const set = name => {
    $$('[data-tab]', root).forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    $$('[data-pane]', root).forEach(p => p.classList.toggle('hidden', p.dataset.pane !== name));
    onChange(name);
  };
  $$('[data-tab]', root).forEach(b => (b.onclick = () => set(b.dataset.tab)));
  return set;
}

/** Small Markdown renderer for reference answers: headings, code fences, lists, bold and inline code. */
export function md(src) {
  const out = [];
  const parts = String(src || '').split(/```(\w*)\n([\s\S]*?)```/g);
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
  for (let i = 0; i < parts.length; i++) {
    if (i % 3 === 1) continue;
    if (i % 3 === 2) { out.push(`<pre><code>${esc(parts[i])}</code></pre>`); continue; }
    let list = null;
    for (const line of parts[i].split('\n')) {
      const li = /^\s*(?:[-*]|\d+(?:[–-]\d+)?[.)])\s+(.*)$/.exec(line);
      if (li) { (list ||= []).push(`<li>${inline(li[1])}</li>`); continue; }
      if (list) { out.push(`<ul>${list.join('')}</ul>`); list = null; }
      if (/^#{1,6}\s/.test(line)) out.push(`<h4>${inline(line.replace(/^#+\s*/, ''))}</h4>`);
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push(`<ul>${list.join('')}</ul>`);
  }
  return out.join('');
}

// PeerJS uses its free public broker by default. ?peerHost=localhost&peerPort=9000 points at a self-hosted one.
export function peerOptions() {
  const p = new URLSearchParams(location.search);
  const o = { debug: Number(p.get('peerDebug') || 0) };
  if (p.get('peerHost')) {
    o.host = p.get('peerHost');
    o.port = Number(p.get('peerPort') || 443);
    o.path = p.get('peerPath') || '/';
    o.secure = p.get('peerSecure') !== 'false';
  }
  return o;
}
export function requirePeer() {
  if (typeof window.Peer === 'function') return true;
  app().innerHTML = topbar() + `<div class="center-screen"><div class="card narrow"><h2>Could not load the connection library</h2>
    <p class="muted">Reload the page. If it keeps happening, check that an ad blocker is not blocking this site or peerjs.com.</p></div></div>`;
  return false;
}
export const inviteUrl = id => `${location.origin}${location.pathname}${location.search}#join=${id}`;

/** Read-only or editable CodeMirror editor with the dark theme used everywhere in the room. */
export function editor(host, opts = {}) {
  return window.CodeMirror(host, {
    theme: 'material-darker', lineNumbers: true, lineWrapping: true, indentUnit: 4, tabSize: 4,
    autoCloseBrackets: true, matchBrackets: true, ...opts,
  });
}

export const warningsText = W =>
  W === 0 ? 'Leaving the screen once ends the interview.' : `You get ${W === 1 ? 'one warning' : W === 2 ? 'two warnings' : W + ' warnings'}; leaving the screen a ${['', 'second', 'third', 'fourth'][W + 1 - 1] || (W + 1) + 'th'} time ends the interview.`;
