// Judging, independent of screen and sound so it can be tested on its own.
import { groupByStart } from './music.js';

export const PENDING = 0, HIT = 1, MISS = 2, SKIP = 3;

/** Shared bookkeeping: per-note state and wrong presses per bar. */
class Judge {
  constructor(notes, bar, from, to, start = from) {
    this.bar = bar;
    this.notes = notes.filter(n => n.s >= from - 0.01 && n.s < to - 0.01);
    this.state = new Map(this.notes.map(n => [n, n.s < start - 0.01 ? SKIP : PENDING]));
    this.wrong = new Map();   // bar index -> count
    this.deltas = [];         // seconds, + = late
  }
  addWrong(barIndex) { this.wrong.set(barIndex, (this.wrong.get(barIndex) || 0) + 1); }
}

/** Follow mode: time never stops, each note has a window around it. */
export class FollowJudge extends Judge {
  /** @returns {{note, delta}|null} null = wrong key */
  press(p, pos, rate, win) {
    let best = null, bd = Infinity;
    for (const n of this.notes) {
      const dt = (pos - n.s) / rate;
      if (dt < -win) break;
      if (n.p !== p || dt > win || this.state.get(n) !== PENDING) continue;
      if (Math.abs(dt) < bd) { bd = Math.abs(dt); best = n; }
    }
    if (!best) {
      this.addWrong(this.clampBar(pos));
      return null;
    }
    this.state.set(best, HIT);
    const delta = (pos - best.s) / rate;
    this.deltas.push(delta);
    return { note: best, delta };
  }
  clampBar(pos) {
    const n = this.notes;
    if (!n.length) return Math.max(0, Math.floor(pos / this.bar));
    const a = Math.floor(n[0].s / this.bar), b = Math.floor(n[n.length - 1].s / this.bar);
    return Math.min(b, Math.max(a, Math.floor(pos / this.bar)));
  }
  /** Forget everything from this position on, so the player can go back and redo it. */
  rewind(start) {
    for (const [n, st] of this.state) if (n.s >= start - 0.01 && st !== SKIP) this.state.set(n, PENDING);
    for (const b of [...this.wrong.keys()]) if (b >= Math.floor(start / this.bar)) this.wrong.delete(b);
  }
  /** Mark notes whose window has closed. @returns the newly missed notes */
  sweep(pos, rate, win) {
    const missed = [];
    for (const n of this.notes) {
      if ((pos - n.s) / rate <= win) break;
      if (this.state.get(n) === PENDING) { this.state.set(n, MISS); missed.push(n); }
    }
    return missed;
  }
  /** {n: judged notes, bad: misses + extra presses} for one bar */
  barResult(b) {
    let n = 0, bad = this.wrong.get(b) || 0;
    for (const x of this.notes) {
      if (Math.floor(x.s / this.bar) !== b) continue;
      const st = this.state.get(x);
      if (st === HIT) n++; else if (st === MISS) { n++; bad++; }
    }
    return { n, bad };
  }
  summary() {
    let hit = 0, total = 0, extra = 0;
    for (const st of this.state.values()) { if (st === HIT) { hit++; total++; } else if (st === MISS) total++; }
    for (const c of this.wrong.values()) extra += c;
    const d = this.deltas;
    return { hit, total, extra, acc: total ? hit / (total + extra) : null,
      drift: d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0 };
  }
}

/** Wait mode: the music stands still until every key of the next group is down together. */
export class WaitJudge extends Judge {
  constructor(notes, bar, from, to, start = from) {
    super(notes, bar, from, to, start);
    this.groups = groupByStart(this.notes.filter(n => this.state.get(n) === PENDING))
      .map(g => ({ s: g.s, notes: g.notes, need: new Set(g.notes.map(n => n.p)), slips: 0, done: false }));
    this.idx = 0;
    this.down = new Map();    // pitch -> true while it can still count for a coming group
  }
  get current() { return this.groups[this.idx] || null; }

  /**
   * @param latch true for the computer keyboard and mouse, which can't hold a whole chord
   * @returns {{kind:'right'|'early'|'wrong'|'idle', done: group[]}}
   */
  press(p, latch = false) {
    const g = this.current;
    if (!g) return { kind: 'idle', done: [] };
    let kind = 'right';
    if (!g.need.has(p)) {
      const nx = this.groups[this.idx + 1];
      // Rolling slightly ahead into the very next notes is normal playing, not a mistake.
      if (nx && nx.s - g.s <= 2.01 && nx.need.has(p)) kind = 'early';
      else {
        g.slips++;
        this.addWrong(Math.floor(g.s / this.bar));
        return { kind: 'wrong', done: [] };
      }
    }
    this.down.set(p, latch ? 'latched' : 'held');
    const done = [];
    for (let c = this.current; c && [...c.need].every(q => this.down.has(q)); c = this.current) {
      for (const q of c.need) this.down.delete(q);
      for (const n of c.notes) this.state.set(n, HIT);
      c.done = true;
      done.push(c);
      this.idx++;
    }
    return { kind, done };
  }
  release(p) { if (this.down.get(p) === 'held') this.down.delete(p); }
  releaseAll() { this.down.clear(); }

  rewind(start) {
    this.down.clear();
    const i = this.groups.findIndex(g => g.s >= start - 0.01);
    if (i < 0) return;
    for (const g of this.groups.slice(i)) { g.done = false; g.slips = 0; for (const n of g.notes) this.state.set(n, PENDING); }
    this.idx = Math.min(this.idx, i);
  }

  barResult(b) {
    let n = 0, bad = 0;
    for (const g of this.groups) {
      if (g.done && Math.floor(g.s / this.bar) === b) { n++; if (g.slips) bad++; }
    }
    return { n, bad };
  }
  summary() {
    const done = this.groups.filter(g => g.done);
    const clean = done.filter(g => !g.slips).length;
    return { hit: clean, total: done.length, extra: 0, acc: done.length ? clean / done.length : null, drift: 0 };
  }
}

/** Tempo ladder: what speed the next round should use. */
export function nextSpeed(speed, acc, goal, step = 5) {
  if (acc == null) return speed;
  if (acc >= 0.9) return speed >= goal ? speed : Math.min(goal, speed + step);
  if (acc < 0.7) return Math.max(30, speed - step);
  return speed;
}
