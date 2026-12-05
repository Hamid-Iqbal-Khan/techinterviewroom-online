// A small collaborative whiteboard for architecture diagrams. Both sides can draw; every change is an
// operation sent to the other side, so the boards stay identical.
// Items live on a fixed virtual board (1600 × 1000) that is scaled to fit, so screen sizes can differ.

const W = 1600;
const H = 1000;
export const COLORS = ['#1f2937', '#6b5be2', '#dc2626', '#16a34a', '#d97706', '#0ea5e9'];
const STAMPS = [
  { label: 'Client', shape: 'box', icon: '📱' },
  { label: 'Load balancer', shape: 'box', icon: '⚖️' },
  { label: 'API gateway', shape: 'box', icon: '🚪' },
  { label: 'Service', shape: 'box', icon: '⚙️' },
  { label: 'Cache', shape: 'box', icon: '⚡' },
  { label: 'Queue', shape: 'queue', icon: '📨' },
  { label: 'Database', shape: 'db', icon: '🗄️' },
  { label: 'Storage', shape: 'db', icon: '🪣' },
];
const TOOLS = [
  ['select', '🖐', 'Move'],
  ['pen', '✏️', 'Pen'],
  ['arrow', '➜', 'Arrow'],
  ['rect', '▭', 'Box'],
  ['ellipse', '◯', 'Circle'],
  ['text', 'T', 'Text'],
  ['eraser', '⌫', 'Eraser'],
];

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
function segDist(px, py, ax, ay, bx, by) {
  const l2 = dist2(ax, ay, bx, by) || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l2));
  return Math.sqrt(dist2(px, py, ax + t * (bx - ax), ay + t * (by - ay)));
}

export class Whiteboard {
  constructor(host, { onOp = () => {}, items = [], readOnly = false } = {}) {
    this.host = host;
    this.onOp = onOp;
    this.items = items.map(i => ({ ...i }));
    this.readOnly = readOnly;
    this.tool = 'pen';
    this.color = COLORS[0];
    this.width = 3;
    this.undoStack = [];
    this.redoStack = [];
    host.innerHTML = `
      <div class="wb">
        ${readOnly ? '' : `<div class="wb-bar">
          <div class="wb-group">${TOOLS.map(([id, icon, label]) => `<button class="wb-tool" data-tool="${id}" title="${label}" aria-label="${label}">${icon}</button>`).join('')}</div>
          <div class="wb-group">${COLORS.map(c => `<button class="wb-color" data-color="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}</div>
          <div class="wb-group"><button class="wb-tool" data-act="undo" title="Undo" aria-label="Undo">↶</button><button class="wb-tool" data-act="redo" title="Redo" aria-label="Redo">↷</button><button class="wb-tool" data-act="clear" title="Clear board" aria-label="Clear board">🗑</button></div>
        </div>
        <div class="wb-stamps"><span class="faint">Add:</span>${STAMPS.map((s, i) => `<button class="wb-stamp" data-stamp="${i}">${s.icon} ${s.label}</button>`).join('')}</div>`}
        <div class="wb-canvas-wrap"><canvas class="wb-canvas"></canvas><input class="wb-text hidden" maxlength="80" placeholder="Type, then Enter" /></div>
      </div>`;
    this.canvas = host.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.textInput = host.querySelector('.wb-text');
    if (!readOnly) this.bindUi();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host.querySelector('.wb-canvas-wrap'));
    this.resize();
  }

  // ---------- operations (local and remote) ----------
  apply(op, remote = true) {
    if (op.op === 'add') this.items.push(op.item);
    else if (op.op === 'remove') this.items = this.items.filter(i => !op.ids.includes(i.id));
    else if (op.op === 'update') this.items = this.items.map(i => (i.id === op.item.id ? op.item : i));
    else if (op.op === 'clear') this.items = [];
    else if (op.op === 'sync') this.items = op.items.map(i => ({ ...i }));
    this.render();
    if (!remote) this.onOp(op);
  }
  local(op, inverse) {
    this.apply(op, false);
    if (inverse) {
      this.undoStack.push({ op, inverse });
      this.redoStack = [];
    }
  }
  undo() {
    const a = this.undoStack.pop();
    if (!a) return;
    this.apply(a.inverse, false);
    this.redoStack.push(a);
  }
  redo() {
    const a = this.redoStack.pop();
    if (!a) return;
    this.apply(a.op, false);
    this.undoStack.push(a);
  }

  // ---------- input ----------
  bindUi() {
    const bar = this.host;
    bar.querySelectorAll('[data-tool]').forEach(b => (b.onclick = () => this.setTool(b.dataset.tool)));
    bar.querySelectorAll('[data-color]').forEach(b => (b.onclick = () => { this.color = b.dataset.color; this.syncBar(); }));
    bar.querySelector('[data-act="undo"]').onclick = () => this.undo();
    bar.querySelector('[data-act="redo"]').onclick = () => this.redo();
    bar.querySelector('[data-act="clear"]').onclick = () => {
      if (!this.items.length) return;
      const before = this.items.map(i => ({ ...i }));
      this.local({ op: 'clear' }, { op: 'sync', items: before });
    };
    bar.querySelectorAll('[data-stamp]').forEach(b => (b.onclick = () => {
      const s = STAMPS[Number(b.dataset.stamp)];
      const n = this.items.filter(i => i.kind === 'stamp').length;
      const item = { id: uid(), kind: 'stamp', shape: s.shape, label: s.label, x: 60 + (n % 6) * 255, y: 70 + ((Math.floor(n / 6) * 170) % 760), w: 220, h: 100, color: this.color };
      this.local({ op: 'add', item }, { op: 'remove', ids: [item.id] });
      this.setTool('select');
    }));
    const c = this.canvas;
    c.addEventListener('pointerdown', e => this.down(e));
    c.addEventListener('pointermove', e => this.move(e));
    window.addEventListener('pointerup', e => this.up(e));
    this.textInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') this.commitText();
      if (e.key === 'Escape') this.hideText();
    });
    this.textInput.addEventListener('blur', () => this.commitText());
    this.syncBar();
  }
  setTool(t) {
    this.tool = t;
    this.syncBar();
  }
  syncBar() {
    this.host.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === this.tool));
    this.host.querySelectorAll('[data-color]').forEach(b => b.classList.toggle('on', b.dataset.color === this.color));
    this.canvas.style.cursor = this.tool === 'select' ? 'grab' : this.tool === 'text' ? 'text' : this.tool === 'eraser' ? 'not-allowed' : 'crosshair';
  }
  point(e) {
    const r = this.canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  }
  down(e) {
    const [x, y] = this.point(e);
    this.canvas.setPointerCapture?.(e.pointerId);
    if (this.tool === 'text') return this.showText(x, y, e);
    if (this.tool === 'eraser') {
      const hit = this.hit(x, y);
      if (hit) this.local({ op: 'remove', ids: [hit.id] }, { op: 'add', item: hit });
      this.erasing = true;
      return;
    }
    if (this.tool === 'select') {
      const hit = this.hit(x, y);
      if (hit) this.drag = { item: hit, before: { ...hit, pts: hit.pts && hit.pts.map(p => [...p]) }, x, y };
      return;
    }
    const base = { id: uid(), color: this.color, width: this.width };
    this.draft = this.tool === 'pen' ? { ...base, kind: 'pen', pts: [[x, y]] } : { ...base, kind: this.tool, x1: x, y1: y, x2: x, y2: y };
  }
  move(e) {
    const [x, y] = this.point(e);
    if (this.erasing && this.tool === 'eraser') {
      const hit = this.hit(x, y);
      if (hit) this.local({ op: 'remove', ids: [hit.id] }, { op: 'add', item: hit });
      return;
    }
    if (this.drag) {
      const dx = x - this.drag.x, dy = y - this.drag.y;
      this.drag.x = x;
      this.drag.y = y;
      const it = this.drag.item;
      translate(it, dx, dy);
      this.render();
      return;
    }
    if (!this.draft) return;
    if (this.draft.kind === 'pen') {
      const last = this.draft.pts[this.draft.pts.length - 1];
      if (dist2(last[0], last[1], x, y) > 9) this.draft.pts.push([Math.round(x), Math.round(y)]);
    } else {
      this.draft.x2 = x;
      this.draft.y2 = y;
    }
    this.render();
  }
  up() {
    this.erasing = false;
    if (this.drag) {
      const { item, before } = this.drag;
      this.drag = null;
      if (item.x !== before.x || item.y !== before.y || item.x1 !== before.x1 || (item.pts && item.pts[0][0] !== before.pts[0][0])) {
        this.local({ op: 'update', item: { ...item } }, { op: 'update', item: before });
      }
      return;
    }
    const d = this.draft;
    this.draft = null;
    if (!d) return;
    if (d.kind !== 'pen' && dist2(d.x1, d.y1, d.x2, d.y2) < 64) return this.render();
    if (d.kind === 'pen' && d.pts.length < 2) d.pts.push([d.pts[0][0] + 1, d.pts[0][1] + 1]);
    this.local({ op: 'add', item: d }, { op: 'remove', ids: [d.id] });
  }
  showText(x, y, e) {
    const wrap = this.canvas.parentElement.getBoundingClientRect();
    this.textAt = [x, y];
    Object.assign(this.textInput.style, { left: `${e.clientX - wrap.left}px`, top: `${e.clientY - wrap.top - 14}px` });
    this.textInput.value = '';
    this.textInput.classList.remove('hidden');
    // Focus now (not on a timer) so the first keystrokes are not lost; stop the canvas taking focus back
    e.preventDefault();
    this.textInput.focus();
  }
  hideText() {
    this.textInput.classList.add('hidden');
    this.textAt = null;
  }
  commitText() {
    const text = this.textInput.value.trim();
    const at = this.textAt;
    this.hideText();
    if (!text || !at) return;
    const item = { id: uid(), kind: 'text', x: at[0], y: at[1], text, color: this.color, size: 30 };
    this.local({ op: 'add', item }, { op: 'remove', ids: [item.id] });
  }
  hit(x, y) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (it.kind === 'pen' && it.pts.some((p, j) => j > 0 && segDist(x, y, it.pts[j - 1][0], it.pts[j - 1][1], p[0], p[1]) < 12)) return it;
      if ((it.kind === 'arrow') && segDist(x, y, it.x1, it.y1, it.x2, it.y2) < 12) return it;
      if (it.kind === 'rect' || it.kind === 'ellipse') {
        const [l, r] = [Math.min(it.x1, it.x2), Math.max(it.x1, it.x2)];
        const [t, b] = [Math.min(it.y1, it.y2), Math.max(it.y1, it.y2)];
        if (x >= l - 10 && x <= r + 10 && y >= t - 10 && y <= b + 10) return it;
      }
      if (it.kind === 'stamp' && x >= it.x && x <= it.x + it.w && y >= it.y && y <= it.y + it.h) return it;
      if (it.kind === 'text') {
        this.ctx.font = `600 ${it.size}px Inter, sans-serif`;
        const w = this.ctx.measureText(it.text).width / this.scale;
        if (x >= it.x - 6 && x <= it.x + w + 6 && y >= it.y - it.size && y <= it.y + 8) return it;
      }
    }
    return null;
  }

  // ---------- drawing ----------
  resize() {
    const wrap = this.canvas.parentElement;
    // Fill the panel's width; the board's height follows its 16:10 shape
    const scale = wrap.clientWidth / W;
    const cssW = Math.max(200, Math.floor(W * scale));
    const cssH = Math.max(125, Math.floor(H * scale));
    const dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = cssW + 'px';
    this.canvas.style.height = cssH + 'px';
    this.canvas.width = cssW * dpr;
    this.canvas.height = cssH * dpr;
    this.scale = (cssW / W) * dpr;
    this.render();
  }
  render() {
    const { ctx } = this;
    const s = this.scale || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(s, 0, 0, s, 0, 0);
    ctx.fillStyle = '#d9dcea';
    for (let gx = 40; gx < W; gx += 40) for (let gy = 40; gy < H; gy += 40) ctx.fillRect(gx - 1, gy - 1, 2, 2);
    for (const it of this.draft ? [...this.items, this.draft] : this.items) drawItem(ctx, it, s);
  }
  toPNG() {
    return this.canvas.toDataURL('image/png');
  }
  destroy() {
    this.resizeObserver.disconnect();
  }
}

function translate(it, dx, dy) {
  if (it.kind === 'pen') it.pts = it.pts.map(([x, y]) => [x + dx, y + dy]);
  else if (it.kind === 'text' || it.kind === 'stamp') { it.x += dx; it.y += dy; }
  else { it.x1 += dx; it.x2 += dx; it.y1 += dy; it.y2 += dy; }
}

function drawItem(ctx, it) {
  ctx.strokeStyle = it.color;
  ctx.fillStyle = it.color;
  ctx.lineWidth = it.width || 3;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (it.kind === 'pen') {
    ctx.beginPath();
    it.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  } else if (it.kind === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(it.x1, it.y1);
    ctx.lineTo(it.x2, it.y2);
    ctx.stroke();
    const a = Math.atan2(it.y2 - it.y1, it.x2 - it.x1);
    const head = 18;
    ctx.beginPath();
    ctx.moveTo(it.x2, it.y2);
    ctx.lineTo(it.x2 - head * Math.cos(a - 0.45), it.y2 - head * Math.sin(a - 0.45));
    ctx.lineTo(it.x2 - head * Math.cos(a + 0.45), it.y2 - head * Math.sin(a + 0.45));
    ctx.closePath();
    ctx.fill();
  } else if (it.kind === 'rect') {
    roundRect(ctx, Math.min(it.x1, it.x2), Math.min(it.y1, it.y2), Math.abs(it.x2 - it.x1), Math.abs(it.y2 - it.y1), 10);
    ctx.stroke();
  } else if (it.kind === 'ellipse') {
    ctx.beginPath();
    ctx.ellipse((it.x1 + it.x2) / 2, (it.y1 + it.y2) / 2, Math.abs(it.x2 - it.x1) / 2, Math.abs(it.y2 - it.y1) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (it.kind === 'text') {
    ctx.font = `600 ${it.size}px Inter, system-ui, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(it.text, it.x, it.y);
  } else if (it.kind === 'stamp') {
    ctx.lineWidth = 3;
    ctx.fillStyle = it.color + '18';
    if (it.shape === 'db') {
      const rx = it.w / 2, ry = 14, cx = it.x + rx;
      ctx.beginPath();
      ctx.ellipse(cx, it.y + ry, rx, ry, 0, Math.PI, 0);
      ctx.lineTo(it.x + it.w, it.y + it.h - ry);
      ctx.ellipse(cx, it.y + it.h - ry, rx, ry, 0, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, it.y + ry, rx, ry, 0, 0, Math.PI);
      ctx.stroke();
    } else if (it.shape === 'queue') {
      roundRect(ctx, it.x, it.y, it.w, it.h, 10);
      ctx.fill();
      ctx.stroke();
      for (let k = 1; k <= 3; k++) {
        const lx = it.x + it.w - k * 22;
        ctx.beginPath();
        ctx.moveTo(lx, it.y + 8);
        ctx.lineTo(lx, it.y + it.h - 8);
        ctx.stroke();
      }
    } else {
      roundRect(ctx, it.x, it.y, it.w, it.h, 14);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = it.color;
    ctx.font = '700 25px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(it.label, it.x + it.w / 2 - (it.shape === 'queue' ? 30 : 0), it.y + it.h / 2 + (it.shape === 'db' ? 6 : 0));
    ctx.textAlign = 'start';
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
