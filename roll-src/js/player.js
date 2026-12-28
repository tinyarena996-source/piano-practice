// The transport: where we are in the song, what to sound, what to judge.
import { myNotes } from './music.js';
import { FollowJudge, WaitJudge, nextSpeed, HIT, PENDING, SKIP } from './judge.js';

const AHEAD = 0.12, AHEAD_WAIT = 0.05, AHEAD_MIDI = 0.03;

export class Player {
  /**
   * @param sound Sound, @param midi Midi, @param store Store
   * @param emit (type, data) => void. Types: state, hit, wrong, miss, group, pass, finish, speed
   */
  constructor({ sound, midi, store, emit }) {
    Object.assign(this, { sound, midi, store, emit });
    this.song = null;
    this.running = false;
    this.cursor = 0;
    this.judge = null;
    this.set = { mode: 'follow', hand: 'both', level: 1, speed: 60, loop: false, from: 0, to: 4, ladder: false, goal: 100 };
    this.opt = { backing: true, click: true, countIn: true, out: 'app' };
    this.usePerf = false;
    this.pianoOffs = [];
  }

  // ---------- setup ----------
  load(song, set) {
    this.pause();
    this.song = song;
    Object.assign(this.set, set);
    this.set.from = Math.max(0, Math.min(song.bars - 1, this.set.from));
    this.set.to = Math.max(this.set.from + 1, Math.min(song.bars, this.set.to));
    this.judge = null;
    this.cursor = this.segment()[0];
    this.refreshMine();
  }
  refreshMine() {
    this.mine = myNotes(this.song, this.set.level, this.set.hand);
    this.mineSet = new Set(this.mine);
  }
  /** Change mode, level, hand, loop, sound options. Restarts from the current bar if playing. */
  change(set = {}, opt = {}) {
    const was = this.running;
    if (was) this.pause();
    Object.assign(this.set, set);
    Object.assign(this.opt, opt);
    if (this.song) { this.judge = null; this.refreshMine(); this.cursor = this.clampCursor(this.cursor); }
    if (was) this.play();
    this.emit('state');
  }
  setSpeed(v) {
    const speed = Math.max(20, Math.min(150, Math.round(v)));
    if (this.running) { const h = this.now(); this.anchor = { t: h, pos: this.posAt(h), rate: this.rateFor(speed), until: null }; }
    this.set.speed = speed;
    this.emit('speed');
  }
  segment() {
    const { loop, from, to } = this.set, b = this.song.bar;
    return loop ? [from * b, to * b] : [0, this.song.bars * b];
  }
  clampCursor(c) {
    const [a, z] = this.segment();
    return c < a || c >= z ? a : Math.floor(c / this.song.bar) * this.song.bar;
  }
  rateFor(speed) { return this.song.bpm * speed / 100 / 60 * 4; } // 16ths per second
  get rate() { return this.rateFor(this.set.speed); }
  get repeating() { return this.set.loop || (this.set.ladder && this.set.mode !== 'listen'); }
  get counting() { return this.opt.countIn && this.set.mode === 'follow'; }
  get seamless() { return this.repeating && this.set.mode !== 'wait' && !this.counting; }
  /** Half-width of the "in time" window in seconds; wider at slow speeds. */
  get win() { return Math.max(0.15, Math.min(0.3, 1.2 / this.rate)); }

  // ---------- clock ----------
  now() { return this.usePerf ? performance.now() / 1000 : this.sound.time() - this.sound.latency; }
  /** Position without the wait-mode stop. */
  flow(h) {
    const a = this.anchor;
    let p = a.pos + (h - a.t) * a.rate;
    if (a.until != null && p > a.until) p = a.until + (h - (a.t + (a.until - a.pos) / a.rate)) * this.rate;
    return p;
  }
  posAt(h) { return Math.min(this.flow(h), this.stopAt()); }
  timeOf(pos) {
    const a = this.anchor;
    if (a.until != null && pos > a.until) return a.t + (a.until - a.pos) / a.rate + (pos - a.until) / this.rate;
    return a.t + (pos - a.pos) / a.rate;
  }
  stopAt() { return this.set.mode === 'wait' && this.judge?.current ? this.judge.current.s : Infinity; }
  get pos() { return this.running ? this.posAt(this.now()) : this.cursor; }
  get waiting() { return this.running && this.set.mode === 'wait' && !!this.judge.current && this.pos >= this.judge.current.s - 0.01; }

  // ---------- transport ----------
  toggle() { if (this.running) this.pause(); else this.play(); }

  play() {
    if (!this.song || this.running) return;
    this.sound.unlock();
    this.usePerf = !this.sound.ctx;
    const [a, z] = this.segment(), { bar, beat } = this.song;
    const start = this.clampCursor(this.cursor);
    const Kind = this.set.mode === 'wait' ? WaitJudge : FollowJudge;
    if (this.set.mode === 'listen') this.judge = null;
    else if (this.judge) this.judge.rewind(start);
    else { this.judge = new Kind(this.mine, bar, a, z, start); this.judge.startedAt = start; }
    this.running = true;
    this.tail = []; this.carry = [];
    this.lastInput = -1e9;
    this.begin(start, this.set.mode === 'listen' ? 0 : this.counting ? bar : beat);
    this.timer = setInterval(() => this.tick(), 20);
    if (!this.usePerf) {
      // If the browser refuses to start sound, keep time with the ordinary clock instead of freezing.
      this.guard = setTimeout(() => {
        if (this.running && !this.sound.running) { const p = this.pos; this.usePerf = true; this.anchor = { t: this.now(), pos: p, rate: this.rate, until: null }; }
      }, 1200);
    }
    this.emit('state');
  }

  /** Start (or restart) a round at `start`, coming in `lead` 16ths earlier. */
  begin(start, lead, pos = start - lead) {
    this.passStart = start;
    this.anchor = { t: this.now() + (lead ? 0.05 : 0), pos, rate: this.rate, until: null };
    const [a, z] = this.segment();
    const listen = this.set.mode === 'listen';
    this.events = this.song.notes.filter(n => n.s >= a - 0.01 && n.s < z - 0.01 &&
      (listen ? this.mineSet.has(n) || this.opt.backing : this.opt.backing && !this.mineSet.has(n)));
    this.evI = this.events.findIndex(n => n.s >= start - 0.01);
    if (this.evI < 0) this.evI = this.events.length;
    this.evOff = 0;
    this.nextClick = Math.ceil((pos - 0.01) / this.song.beat) * this.song.beat;
    this.nextCommit = Math.floor(start / this.song.bar);
    this.lastTick = this.now();
  }

  pause() {
    if (!this.running) return;
    this.cursor = Math.max(this.passStart, Math.min(this.posAt(this.now()), this.segment()[1] - 0.01));
    this.halt();
    this.store.save();
    this.emit('state');
  }
  halt() {
    this.running = false;
    clearInterval(this.timer); clearTimeout(this.guard);
    this.judge?.releaseAll?.();
    this.sound.hush();
    this.midi.hush();
    this.pianoOffs = [];
  }
  /** Jump to a bar (0-based). */
  seek(barIndex) {
    const was = this.running;
    if (was) this.halt();
    this.judge = null;
    this.cursor = this.clampCursor(Math.max(0, Math.min(this.song.bars - 1, barIndex)) * this.song.bar);
    if (was) this.play(); else this.emit('state');
  }

  // ---------- every 20 ms ----------
  tick() {
    if (!this.running) return;
    const h = this.now(), { mode } = this.set;
    if (this.anchor.until != null && this.flow(h) >= this.anchor.until) this.anchor = { t: h, pos: this.flow(h), rate: this.rate, until: null };
    const pos = this.posAt(h), [, z] = this.segment();

    if (mode !== 'listen' && h - this.lastInput < 30) this.store.addTime(this.song.id, Math.max(0, Math.min(0.5, h - this.lastTick)));
    this.lastTick = h;

    this.schedule(h, z);

    if (mode === 'follow') {
      const missed = this.judge.sweep(pos, this.rate, this.win);
      if (missed.length) this.emit('miss', missed);
    }
    if (mode !== 'listen') this.commit(pos, h);

    const end = this.seamless || mode !== 'follow' ? z : z + (this.win + 0.03) * this.rate;
    if (pos >= end) this.endPass(pos, z);
  }

  schedule(h, z) {
    const piano = this.opt.out === 'piano' && !!this.midi.output;
    const wait = this.set.mode === 'wait';
    const span = this.segment()[1] - this.segment()[0];
    const until = sec => Math.min(this.flow(h + sec), this.stopAt());
    const lat = this.usePerf ? 0 : this.sound.latency;
    const audioTo = until(lat + (wait ? AHEAD_WAIT : AHEAD));
    const noteTo = piano ? until(AHEAD_MIDI) : audioTo;

    for (;;) {
      if (this.evI >= this.events.length) {
        if (!this.seamless || !this.events.length || noteTo < z + this.evOff) break;
        this.evI = 0; this.evOff += span;
      }
      const n = this.events[this.evI], s = n.s + this.evOff;
      if (s > noteTo + 1e-6) break;
      this.evI++;
      const t = this.timeOf(s), vel = this.mineSet.has(n) ? 0.62 : 0.4;
      if (piano) {
        this.pianoOffs = this.pianoOffs.filter(o => o.p !== n.p);
        if (this.midi.noteOn(n.p, vel, (t - h) * 1000)) this.pianoOffs.push({ p: n.p, t: t + Math.max(0.08, n.d / this.rate - 0.03) });
      } else this.sound.play(n.p, vel, t, n.d / this.rate);
    }
    if (this.pianoOffs.length) {
      this.pianoOffs = this.pianoOffs.filter(o => { if (o.t > h) return true; this.midi.noteOff(o.p); return false; });
    }

    // Metronome. The bar before the start is the count-in.
    const { beat, bar } = this.song;
    while (this.nextClick <= audioTo + 1e-6) {
      const c = this.nextClick; this.nextClick += beat;
      if (wait || (c >= z - 0.01 && !this.seamless)) continue;
      const lead = c < this.passStart - 0.01;
      if (lead ? this.counting : this.opt.click) this.sound.click(this.timeOf(c), Math.abs(((c % bar) + bar) % bar) < 0.01);
    }
  }

  /** Save finished bars one by one, so stopping halfway loses nothing. */
  commit(pos, h, all = false) {
    const { bar, bars } = this.song;
    const done = all ? Math.ceil(this.segment()[1] / bar) : Math.floor((pos - (this.set.mode === 'follow' ? this.win * this.rate : 0)) / bar);
    for (; this.nextCommit < Math.min(done, bars); this.nextCommit++) {
      const r = this.judge.barResult(this.nextCommit);
      // Nobody at the keys: just watching shouldn't paint the whole song red.
      if (h - this.lastInput > 10 && r.bad >= r.n) continue;
      this.store.addBar(this.song.id, this.nextCommit, r.n, r.bad);
    }
  }

  endPass(pos, z) {
    const { mode, speed, level, hand, ladder, goal } = this.set;
    const [a] = this.segment(), h = this.now(), { bar, beat } = this.song;
    const seamless = this.seamless;
    let sum = null, tail = [];
    if (mode !== 'listen') {
      if (seamless) {
        // Notes right on the seam may still be played a hair late: don't count them either way.
        for (const n of this.judge.notes) if (this.judge.state.get(n) === PENDING) { this.judge.state.set(n, SKIP); tail.push({ p: n.p, s: n.s - (z - a) }); }
      }
      this.commit(pos, h, true);
      sum = this.judge.summary();
      sum.played = this.lastInput > -1e8 && (sum.hit > 0 || sum.extra > 0 || mode === 'wait');
      sum.judge = this.judge;
      sum.speed = speed;
      if (sum.played && sum.acc != null && this.judge.startedAt === a) {
        this.store.addRun(this.song.id, { acc: sum.acc, speed, level, hand, mode, from: a / bar, to: z / bar, full: !this.set.loop });
      }
      this.store.save();
    }
    if (!this.repeating) {
      this.halt();
      this.cursor = a; this.judge = null;
      this.emit('finish', sum);
      this.emit('state');
      return;
    }
    if (ladder && sum?.played) {
      const v = nextSpeed(speed, sum.acc, goal);
      if (v !== speed) { this.set.speed = v; sum.next = v; this.emit('speed'); }
    }
    this.tail = tail;
    if (mode !== 'listen') {
      this.judge = new (mode === 'wait' ? WaitJudge : FollowJudge)(this.mine, bar, a, z, a);
      this.judge.startedAt = a;
      for (const n of this.carry || []) this.judge.state.set(n, HIT);
    }
    this.carry = [];
    if (seamless) {
      const keep = { i: this.evI, off: this.evOff, click: this.nextClick };
      this.begin(a, 0, a + (pos - z));
      this.nextClick = keep.click - (z - a);
      if (keep.off > 0) this.evI = keep.i; // the first notes of this round are already queued
    } else this.begin(a, mode === 'listen' ? 0 : this.counting ? bar : beat);
    if (sum) this.emit('pass', sum);
  }

  // ---------- keys ----------
  /** @param ago seconds since the key really went down */
  down(p, { latch = false, ago = 0 } = {}) {
    if (!this.running || this.set.mode === 'listen') return null;
    const h = this.now() - ago, pos = this.posAt(h), rate = this.rate;
    if (this.set.mode === 'follow') {
      if (pos < this.passStart - this.win * rate) return null; // warming up during the count-in
      this.lastInput = h;
      const t = this.tail.findIndex(x => x.p === p && (pos - x.s) / rate <= this.win);
      if (t >= 0) { this.tail.splice(t, 1); return 'hit'; }
      const [a, z] = this.segment();
      if (this.seamless && (z - pos) / rate < this.win && !this.judge.notes.some(n => n.p === p && this.judge.state.get(n) === PENDING && Math.abs(pos - n.s) / rate <= this.win)) {
        const n = this.mine.find(x => x.p === p && x.s >= a - 0.01 && (x.s - a + z - pos) / rate <= this.win && !(this.carry ||= []).includes(x));
        if (n) { this.carry.push(n); this.emit('hit', { note: n, delta: 0 }); return 'hit'; }
      }
      const r = this.judge.press(p, pos, rate, this.win);
      if (r) { this.emit('hit', r); return 'hit'; }
      this.emit('wrong', { p });
      return 'wrong';
    }
    this.lastInput = h;
    const r = this.judge.press(p, latch);
    if (r.kind === 'wrong') this.emit('wrong', { p });
    if (r.done.length) {
      const g = r.done[r.done.length - 1];
      const at = Math.min(this.flow(h), r.done[0].s);
      // Played before the notes arrived: slide there quickly, the music follows the player.
      this.anchor = g.s - at > 0.05
        ? { t: h, pos: at, rate: Math.max(this.rate, (g.s - at) / 0.09), until: g.s }
        : { t: h, pos: g.s, rate: this.rate, until: null };
      this.emit('group', r.done);
    }
    return r.kind === 'wrong' ? 'wrong' : r.kind === 'idle' ? null : 'hit';
  }
  up(p) { if (this.set.mode === 'wait') this.judge?.release?.(p); }
}
