// Sound from this device: sampled piano (Salamander Grand, every 6 semitones) and a metronome click.
const ROOTS = [['A0', 21], ['C1', 24], ['Fs1', 30], ['C2', 36], ['Fs2', 42], ['C3', 48], ['Fs3', 54], ['C4', 60],
  ['Fs4', 66], ['C5', 72], ['Fs5', 78], ['C6', 84], ['Fs6', 90], ['C7', 96], ['Fs7', 102], ['C8', 108]];

export class Sound {
  constructor(base) {
    this.base = base;
    this.ctx = null;
    this.samples = [];      // {root, buf, skip}
    this.voices = new Set();
    this.volume = 0.8;
    this.off = null;        // smoothed (audio clock - performance clock)
    this.last = 0;
  }
  /** Must be called from a tap or key press the first time, or browsers keep the sound blocked. */
  unlock() {
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older iOS */ }
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.out = this.ctx.createGain();
      this.out.gain.value = this.volume;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.ratio.value = 4;
      this.out.connect(comp).connect(this.ctx.destination);
      this.load();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }
  get running() { return this.ctx?.state === 'running'; }

  async load() {
    // Middle of the keyboard first: that is where most notes are.
    const order = [...ROOTS].sort((a, b) => Math.abs(a[1] - 60) - Math.abs(b[1] - 60));
    await Promise.all(order.map(async ([name, root]) => {
      try {
        const res = await fetch(`${this.base}${name}.mp3`);
        if (!res.ok) return;
        const data = await res.arrayBuffer();
        const buf = await new Promise((ok, no) => this.ctx.decodeAudioData(data, ok, no));
        // MP3 adds a little silence at the front, and browsers disagree on trimming it.
        const ch = buf.getChannelData(0);
        let i = 0;
        const max = Math.min(ch.length, buf.sampleRate * 0.15);
        while (i < max && Math.abs(ch[i]) < 0.003) i++;
        this.samples.push({ root, buf, skip: i < max ? Math.max(0, i / buf.sampleRate - 0.001) : 0 });
      } catch { /* a missing sample falls back to its neighbour */ }
    }));
  }

  setVolume(v) { this.volume = v; if (this.out) this.out.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); }

  /** Seconds between scheduling a sound and hearing it. */
  get latency() {
    const l = (this.ctx?.outputLatency || this.ctx?.baseLatency || 0);
    return Math.min(0.3, Math.max(0, l));
  }
  /** Audio clock, smoothed against the screen clock so falling notes don't stutter. */
  time() {
    const p = performance.now() / 1000;
    if (!this.running) return this.last;
    const raw = this.ctx.currentTime - p;
    if (this.off == null || Math.abs(raw - this.off) > 0.05) this.off = raw;
    else this.off += (raw - this.off) * 0.04;
    return (this.last = Math.max(this.last, p + this.off));
  }

  play(p, vel, when, dur) {
    if (!this.running) return null;
    const c = this.ctx, t = Math.max(c.currentTime, when);
    const g = c.createGain();
    let src;
    if (this.samples.length) {
      const s = this.samples.reduce((a, b) => (Math.abs(b.root - p) < Math.abs(a.root - p) ? b : a));
      src = c.createBufferSource();
      src.buffer = s.buf;
      src.playbackRate.value = 2 ** ((p - s.root) / 12);
      src.start(t, s.skip);
      g.gain.setValueAtTime(vel * 1.6, t);
    } else {
      src = c.createOscillator();
      src.type = 'triangle';
      src.frequency.value = 440 * 2 ** ((p - 69) / 12);
      src.start(t);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * 0.4, t + 0.004);
      g.gain.setTargetAtTime(0, t + 0.01, 0.6);
    }
    src.connect(g).connect(this.out);
    const v = { src, g, t };
    this.voices.add(v);
    src.onended = () => { this.voices.delete(v); g.disconnect(); };
    if (dur != null) this.end(v, t + Math.max(0.12, dur));
    else src.stop(t + 8);
    return v;
  }
  end(v, when, fade = 0.09) {
    if (!v) return;
    const t = Math.max(this.ctx.currentTime, when ?? 0);
    try {
      if (v.g.gain.cancelAndHoldAtTime) v.g.gain.cancelAndHoldAtTime(t);
      v.g.gain.setTargetAtTime(0, t, fade);
      v.src.stop(t + fade * 7);
    } catch { /* already stopped */ }
  }
  hush() { for (const v of [...this.voices]) this.end(v, 0, 0.03); }

  click(when, strong) {
    if (!this.running) return;
    const c = this.ctx, t = Math.max(c.currentTime, when);
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'square'; o.frequency.value = strong ? 1760 : 1175;
    g.gain.setValueAtTime(strong ? 0.22 : 0.13, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.045);
    o.connect(g).connect(this.out);
    o.start(t); o.stop(t + 0.05);
    const v = { src: o, g, t };
    this.voices.add(v);
    o.onended = () => { this.voices.delete(v); g.disconnect(); };
  }
}
