// Drawing: the paper roll, the keyboard under it, and the whole-song strip.
import { isBlack, noteName, octaveOf } from './music.js';
import { HIT, MISS, SKIP } from './judge.js';

export const INK = {
  paper: '#cfe1cb', lane: '#c0d5bd', rule: '#a3bfa3', bar: '#5f8069', ink: '#10231d', soft: '#3f5c50',
  R: '#1e49c9', Rb: '#16358f', L: '#f2a20c', Lb: '#c47c00', felt: '#be1e2d', ivory: '#f6f7ef', shade: '#cdd3c4', lacquer: '#12261f', lamp: '#fff3a6', lampEdge: '#8a7a1c', slip: '#f4b4ac',
};
const FONT = '"Roll Round", "PingFang TC", "Microsoft JhengHei", sans-serif';
const font = (px, w = 600) => `${w} ${px}px ${FONT}`;

function fit(canvas) {
  const r = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
  const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, w, h };
}
// Older Safari has no roundRect; square corners are fine there.
if (!CanvasRenderingContext2D.prototype.roundRect) CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); };
const pill = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)); };

export class Stage {
  constructor({ roll, keys, player, prefs, onKey }) {
    Object.assign(this, { roll, keys, player, prefs });
    this.fx = [];           // short-lived marks above the felt line
    this.wrongAt = new Map();
    this.pressed = new Map(); // pitch -> source
    this.glow = new Map();    // pitch -> when it was last down, so a quick tap still shows
    this.letters = new Map(); // pitch -> computer key hint
    this.pointers = new Map();
    const at = e => { const r = keys.getBoundingClientRect(); return this.hitKey(e.clientX - r.left, e.clientY - r.top); };
    keys.addEventListener('pointerdown', e => {
      const p = at(e);
      if (p == null) return;
      e.preventDefault();
      try { keys.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      this.pointers.set(e.pointerId, p);
      onKey(p, true, e.pointerType);
    });
    const end = e => { const p = this.pointers.get(e.pointerId); if (p != null) { this.pointers.delete(e.pointerId); onKey(p, false, e.pointerType); } };
    keys.addEventListener('pointerup', end);
    keys.addEventListener('pointercancel', end);
    keys.addEventListener('contextmenu', e => e.preventDefault());
  }

  layout() {
    const song = this.player.song;
    if (!song) return;
    let lo = 21, hi = 108;
    if (this.prefs.range !== 'all') {
      lo = song.lo - (song.lo % 12); hi = song.hi + (11 - (song.hi % 12));
      while (hi - lo < 35) { if (lo > 24) lo -= 12; else hi += 12; }
      lo = Math.max(21, lo); hi = Math.min(108, hi);
    }
    this.R = fit(this.roll); this.K = fit(this.keys);
    this.gutter = this.R.w < 600 ? 26 : 44;
    const right = this.R.w < 600 ? 4 : 14, whites = [];
    for (let p = lo; p <= hi; p++) if (!isBlack(p)) whites.push(p);
    const w = (this.R.w - this.gutter - right) / whites.length;
    this.w = w; this.lo = lo; this.hi = hi;
    this.key = new Map();
    whites.forEach((p, i) => this.key.set(p, { x: this.gutter + i * w, w, black: false }));
    for (let p = lo; p <= hi; p++) if (isBlack(p)) {
      const l = this.key.get(p - 1);
      const bw = w * 0.6;
      this.key.set(p, { x: (l ? l.x + l.w : this.gutter) - bw / 2, w: bw, black: true });
    }
    this.perUnit = this.R.h / (this.prefs.beats * song.beat);
  }

  hitKey(x, y) {
    let found = null;
    for (const [p, k] of this.key || []) if (x >= k.x && x < k.x + k.w) { if (k.black) { if (y < this.K.h * 0.62) return p; } else found = p; }
    return found;
  }

  mark(p, kind, text = '') { this.fx.push({ p, kind, text, t: performance.now() }); if (this.fx.length > 40) this.fx.shift(); }
  wrong(p) { this.wrongAt.set(p, performance.now()); }

  draw() {
    const { player } = this, song = player.song;
    if (!song || !this.R) return;
    this.pos = player.pos;
    this.drawRoll(song);
    this.drawKeys(song);
  }

  drawRoll(song) {
    const { g, w, h } = this.R, { player, gutter } = this, pos = this.pos, u = this.perUnit;
    const right = w - (w < 600 ? 4 : 14), yOf = s => h - (s - pos) * u;
    const [a, z] = player.segment(), top = pos + h / u;
    g.fillStyle = INK.paper; g.fillRect(0, 0, w, h);

    g.fillStyle = INK.lane;
    for (const k of this.key.values()) if (k.black) g.fillRect(k.x, 0, k.w, h);
    this.drawLitLanes(g, h);
    // A heavy line at every Do marks where one group of seven white keys ends and the next begins.
    for (const [p, k] of this.key) {
      if (p % 12 === 0) { g.fillStyle = INK.bar; g.fillRect(Math.round(k.x) - 1.5, 0, 3, h); }
      else if (p % 12 === 5) { g.fillStyle = INK.rule; g.fillRect(Math.round(k.x), 0, 1, h); }
    }

    // Beats and bars, numbered down the margin the way a printed roll is.
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let b = Math.floor(pos / song.beat); b * song.beat <= top; b++) {
      const s = b * song.beat, y = Math.round(yOf(s)), inBar = ((b % song.beatsPerBar) + song.beatsPerBar) % song.beatsPerBar;
      if (y > h + 2) continue;
      const barNo = Math.floor(b / song.beatsPerBar) + 1;
      if (inBar === 0) {
        g.fillStyle = INK.bar; g.fillRect(0, y - 1, right, 2);
        if (barNo >= 1 && barNo <= song.bars) {
          g.fillStyle = INK.ink; pill(g, 3, y - 24, gutter - 6, 20, 5); g.fill();
          g.fillStyle = INK.ivory; g.font = font(gutter > 30 ? 14 : 10, 700); g.fillText(barNo, gutter / 2, y - 13.5);
        }
      } else {
        g.fillStyle = INK.rule; g.fillRect(gutter, y, right - gutter, 1);
        g.fillStyle = INK.soft; g.font = font(gutter > 30 ? 13 : 10, 500); g.fillText(inBar + 1, gutter / 2, y - 8);
      }
    }

    const judge = player.judge, listen = player.set.mode === 'listen';
    const due = player.waiting ? player.judge.current : null;
    const show = [];
    for (const n of song.notes) {
      if (n.s > top) break;
      if (n.s + n.d < pos - 1 && yOf(n.s) > h + 30) continue;
      if (this.key.has(n.p)) show.push(n);
    }
    // White-key notes first so the narrow black-key ones stay on top.
    show.sort((x, y) => (isBlack(x.p) - isBlack(y.p)));
    for (const n of show) {
      const mine = player.mineSet.has(n);
      const other = !mine && player.set.hand !== 'both' && n.h !== player.set.hand && n.lv <= player.set.level;
      if (!mine && !other) continue;
      const k = this.key.get(n.p), y1 = yOf(n.s), len = Math.max(8, n.d * u - 3), y0 = y1 - len;
      if (y1 < 0 || y0 > h) continue;
      const pad = k.black ? 0 : Math.max(1, k.w * 0.07), x = k.x + pad, nw = k.w - pad * 2;
      const outside = n.s < a - 0.01 || n.s >= z - 0.01, st = judge?.state.get(n);
      g.globalAlpha = outside || (st === SKIP && !listen) ? 0.18 : 1;
      if (other) {
        g.strokeStyle = n.h === 'R' ? INK.R : INK.Lb; g.lineWidth = 1.5; g.globalAlpha *= 0.55;
        pill(g, x + 1, y0, nw - 2, len, 7); g.stroke(); g.globalAlpha = 1; continue;
      }
      if (st === MISS) {
        g.fillStyle = INK.paper; pill(g, x, y0, nw, len, 7); g.fill();
        g.strokeStyle = INK.felt; g.lineWidth = 2; g.stroke();
      } else {
        // A punched slot: the dark cut edge shows along the top.
        g.fillStyle = INK.ink; pill(g, x, y0, nw, len, 7); g.fill();
        g.fillStyle = st === HIT ? INK.ivory : k.black ? INK[n.h + 'b'] : INK[n.h];
        pill(g, x + 1, y0 + 2.5, nw - 2, len - 3.5, 6); g.fill();
      }
      this.noteText(g, n, x, y1, nw, len, st, k.black);
      g.globalAlpha = 1;
    }

    // Outside the practice section the paper is shaded.
    if (player.set.loop) {
      g.fillStyle = 'rgba(16,35,29,.16)';
      const yz = yOf(z), ya = yOf(a);
      if (yz > 0) g.fillRect(0, 0, right, Math.min(h, yz));
      if (ya < h) g.fillRect(0, Math.max(0, ya), right, h);
    }

    // Early / late / missed marks, just above the felt.
    const now = performance.now();
    this.fx = this.fx.filter(f => now - f.t < 650);
    for (const f of this.fx) {
      const k = this.key.get(f.p); if (!k) continue;
      const q = (now - f.t) / 650, x = k.x + k.w / 2;
      g.globalAlpha = 1 - q * q;
      if (f.kind === 'hit') {
        g.strokeStyle = INK.ivory; g.lineWidth = 4; g.beginPath(); g.moveTo(k.x, h - 3); g.lineTo(k.x + k.w, h - 3); g.stroke();
      }
      if (f.text) {
        g.font = font(15, 800); g.lineWidth = 4; g.strokeStyle = INK.paper; g.fillStyle = INK.ink;
        g.strokeText(f.text, x, h - 22 - q * 14); g.fillText(f.text, x, h - 22 - q * 14);
      }
      g.globalAlpha = 1;
    }
    if (due) { g.fillStyle = INK.ink; g.globalAlpha = 0.9; g.fillRect(gutter, h - 2, right - gutter, 2); g.globalAlpha = 1; }
  }

  /** The whole track above a pressed key lights up; red for a moment when it was the wrong key. */
  drawLitLanes(g, h) {
    const now = performance.now();
    for (const p of this.pressed.keys()) this.glow.set(p, now);
    for (const [p, t] of this.glow) {
      const k = this.key.get(p), left = 1 - (now - t) / 220;
      if (left <= 0 || !k) { this.glow.delete(p); continue; }
      const bad = now - (this.wrongAt.get(p) ?? -1e9) < 420;
      g.globalAlpha = left;
      g.fillStyle = bad ? INK.slip : INK.lamp; g.fillRect(k.x, 0, k.w, h);
      g.fillStyle = bad ? INK.felt : INK.lampEdge; g.fillRect(k.x, 0, 2, h); g.fillRect(k.x + k.w - 2, 0, 2, h);
      g.globalAlpha = 1;
    }
  }

  /** The keys to press next, so the eye knows which way to move while the current ones are still down. */
  nextKeys() {
    const { player } = this, out = new Map(), pos = this.pos;
    if (player.set.mode === 'listen') return out;
    const j = player.judge;
    if (player.running && player.set.mode === 'wait') {
      const g = player.waiting ? player.judge.groups[j.idx + 1] : j.current;
      if (g) for (const n of g.notes) out.set(n.p, n);
      return out;
    }
    let first = null;
    for (const n of player.mine) {
      if (n.s < pos + (player.running ? 0.01 : -0.01) || j?.state.get(n) === HIT) continue;
      if (first == null) first = n.s;
      if (n.s - first > 0.02) break;
      out.set(n.p, n);
    }
    return out;
  }

  noteText(g, n, x, y1, nw, len, st, black) {
    const cx = x + nw / 2, dark = st === HIT || st === MISS || (n.h === 'L' && !black);
    let y = y1 - 5;
    if (n.f && nw >= 14) {
      const r = Math.min(10, nw / 2), named = this.prefs.names !== 'off', inside = len > (named ? r * 2 + 24 : r * 2 + 8);
      const cy = inside ? y - r : y1 - len - r - 3; // short notes carry the finger number on top
      const onDark = inside && !dark;
      g.fillStyle = onDark ? INK.ivory : INK.ink; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill();
      g.fillStyle = onDark ? INK.ink : INK.ivory; g.font = font(r * 1.45, 800); g.fillText(n.f, cx, cy + 0.5);
      if (inside) y -= r * 2 + 3;
    }
    if (this.prefs.names === 'off' || y - (y1 - len) < 13) return;
    const t = noteName(n.p, this.prefs.names);
    const size = Math.min(15, (nw - 2) / (t.length * (t.endsWith('♯') ? 0.66 : 0.56)));
    if (size < 8) return;
    g.font = font(size, 700); g.fillStyle = dark ? INK.ink : INK.ivory;
    g.fillText(t, cx, y - size * 0.5);
  }

  drawKeys(song) {
    const { g, w, h } = this.K, { player } = this, pos = this.pos, now = performance.now();
    g.fillStyle = INK.lacquer; g.fillRect(0, 0, w, h);
    const target = new Map(), sound = new Map(), due = player.waiting ? player.judge.current : null;
    if (due) for (const n of due.notes) target.set(n.p, n);
    else if (player.running && player.set.mode !== 'wait') {
      for (const n of player.mine) {
        if (n.s > pos) break;
        if (n.s + Math.max(1, n.d) - 0.4 > pos && n.s >= player.passStart - 0.01) sound.set(n.p, n);
      }
    }
    const next = this.nextKeys(), top = 7, bh = (h - top) * 0.62;
    const paint = (p, k, kh) => {
      const t = target.get(p) || sound.get(p), down = this.pressed.has(p), bad = now - (this.wrongAt.get(p) ?? -1e9) < 420;
      let c = k.black ? INK.ink : INK.ivory;
      if (down) c = INK.lamp;
      else if (t) c = k.black ? INK[t.h + 'b'] : INK[t.h];
      if (bad) c = INK.felt;
      g.fillStyle = INK.lacquer;
      g.beginPath(); g.roundRect(k.x, top, k.w, kh, [0, 0, 5, 5]); g.fill();
      g.fillStyle = c;
      const inset = k.black ? 1.5 : 0.75;
      g.beginPath(); g.roundRect(k.x + inset, top, k.w - inset * 2, kh - (down ? 1 : k.black ? 4 : 5), [0, 0, 4, 4]); g.fill();
      if (!k.black && !down) { g.fillStyle = t || bad ? 'rgba(16,35,29,.35)' : INK.shade; g.fillRect(k.x + 2, top + kh - 6, k.w - 4, 3); }
      const cx = k.x + k.w / 2, onDark = bad || (!down && ((t && (t.h === 'R' || k.black)) || (k.black && !t)));
      g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      g.fillStyle = onDark ? INK.ivory : INK.ink;
      if (bad) { g.font = font(Math.min(22, k.w * 0.8), 800); g.fillText('×', cx, top + kh - 12); return; }
      const nx = !t && next.get(p);
      if (nx) { // coming up next: a small tab in the hand's colour, clearly less than a key that is due now
        const y = k.black ? top + kh - 24 : top + bh + 5;
        g.save();
        g.fillStyle = INK.ink; pill(g, k.x + k.w * 0.14, y, k.w * 0.72, 13, 6); g.fill();
        g.fillStyle = INK[nx.h]; pill(g, k.x + k.w * 0.14 + 1.5, y + 1.5, k.w * 0.72 - 3, 10, 5); g.fill();
        g.restore();
      }
      const hint = this.letters.get(p);
      if (hint && k.w > 11) { g.font = font(Math.min(14, k.w * 0.6), 700); g.fillText(hint, cx, top + kh - (k.black ? 10 : 30)); }
      if (k.black) return;
      const names = this.prefs.names;
      if (names !== 'off' && k.w >= 21) {
        const s = noteName(p, names);
        g.font = font(Math.min(14, (k.w - 4) / (s.length * 0.58)), p % 12 === 0 ? 800 : 500); g.fillText(s, cx, top + kh - 12);
      } else if (p % 12 === 0) { g.font = font(Math.min(12, k.w * 0.62), 800); g.fillText('C' + octaveOf(p), cx, top + kh - 11); }
      if (p === 60 && k.w >= 21) { g.font = font(Math.min(10, k.w * 0.3), 600); if (!hint) g.fillText('中央', cx, top + kh - 28); }
    };
    for (const [p, k] of this.key) if (!k.black) paint(p, k, h - top - 1);
    for (const [p, k] of this.key) if (k.black) paint(p, k, bh);
    // The same heavy line between groups, carried down onto the keys.
    g.fillStyle = INK.lacquer;
    for (const [p, k] of this.key) if (p % 12 === 0 && p > this.lo) g.fillRect(k.x - 2, top, 4, h - top);
    // Red felt where paper meets keys, as on a real piano.
    g.fillStyle = INK.felt; g.fillRect(0, 0, w, top);
    g.fillStyle = 'rgba(16,35,29,.28)'; g.fillRect(0, top - 2, w, 2);
  }
}

/** The whole song on one narrow strip: notes on top, mistakes per bar underneath. */
export function paintStrip(canvas, song, heat, { heatH = 14 } = {}) {
  const { g, w, h } = fit(canvas), body = h - heatH;
  g.fillStyle = INK.paper; g.fillRect(0, 0, w, h);
  const sx = w / song.len, span = Math.max(24, song.hi - song.lo + 1), sy = (body - 6) / span, nh = Math.max(1.2, sy);
  for (const hand of ['L', 'R']) {
    g.fillStyle = hand === 'R' ? INK.R : INK.Lb;
    for (const n of song.notes) if (n.h === hand) g.fillRect(n.s * sx, 3 + (song.hi - n.p) * sy, Math.max(1, n.d * sx - 0.4), nh);
  }
  if (heatH) {
    g.fillStyle = INK.lane; g.fillRect(0, body, w, heatH);
    const bw = song.bar * sx, gap = bw > 4 ? 1 : 0;
    for (const [b, v] of Object.entries(heat)) {
      if (b >= song.bars) continue;
      if (v < 0.03) { g.fillStyle = INK.soft; g.fillRect(b * bw, h - 3, bw - gap, 3); }
      else { g.fillStyle = INK.felt; const x = 4 + Math.min(1, v * 1.4) * (heatH - 4); g.fillRect(b * bw, h - x, bw - gap, x); }
    }
  }
}

export function paintStripOverlay(canvas, player) {
  const { g, w, h } = fit(canvas), song = player.song, sx = w / song.len;
  g.clearRect(0, 0, w, h);
  const [a, z] = player.segment();
  if (player.set.loop) {
    g.fillStyle = 'rgba(16,35,29,.5)';
    g.fillRect(0, 0, a * sx, h); g.fillRect(z * sx, 0, w - z * sx, h);
    g.fillStyle = INK.ink;
    for (const [x, d] of [[a * sx, -1], [z * sx, 1]]) {
      const px = Math.max(0, Math.min(w - 4, x - (d < 0 ? 0 : 4)));
      g.fillRect(px, 0, 4, h);
      pill(g, Math.max(0, Math.min(w - 14, x - 7)), h / 2 - 11, 14, 22, 5); g.fill();
    }
    g.fillStyle = INK.ivory;
    for (const x of [a * sx, z * sx]) { const c = Math.max(7, Math.min(w - 7, x)); g.fillRect(c - 2.5, h / 2 - 5, 1.5, 10); g.fillRect(c + 1, h / 2 - 5, 1.5, 10); }
  }
  const x = Math.max(1, Math.min(w - 2, Math.max(0, player.pos) * sx));
  g.fillStyle = INK.ink; g.fillRect(x - 1.5, 0, 3, h);
  g.beginPath(); g.moveTo(x - 6, 0); g.lineTo(x + 6, 0); g.lineTo(x, 8); g.fill();
}
