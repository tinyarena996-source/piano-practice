// Talks to the piano over Web MIDI: keys in, optional notes out on channel 1.
const VIRTUAL = /midi through|iac driver|session 1|network/i;

export class Midi {
  constructor({ onDown, onUp, onChange }) {
    this.cb = { onDown, onUp, onChange };
    this.access = null;
    this.held = new Map();     // pitch -> input id, what the player's fingers are on
    this.sounding = new Set(); // pitches this app is holding down on the piano
    this.state = 'off';        // off | asking | none | on | denied | unsupported
    this.outId = null;
  }
  get supported() { return typeof navigator.requestMIDIAccess === 'function'; }
  get inputs() { return this.access ? [...this.access.inputs.values()].filter(p => p.state === 'connected' && !VIRTUAL.test(p.name || '')) : []; }
  get outputs() { return this.access ? [...this.access.outputs.values()].filter(p => p.state === 'connected' && !VIRTUAL.test(p.name || '')) : []; }
  get name() { return this.inputs[0]?.name || ''; }
  get output() {
    const outs = this.outputs;
    return outs.find(o => o.id === this.outId) || outs.find(o => o.name === this.name) || outs[0] || null;
  }

  /** Connect quietly at start-up only when the browser won't pop up a question. */
  async auto() {
    if (!this.supported) return this.set('unsupported');
    try {
      const st = await navigator.permissions.query({ name: 'midi' });
      if (st.state !== 'granted') return this.set(st.state === 'denied' ? 'denied' : 'off');
    } catch { /* the iPad MIDI browser has no permission question, so just connect */ }
    return this.connect();
  }
  async connect() {
    if (!this.supported) return this.set('unsupported');
    if (this.access) return this.bind();
    if (this.state === 'asking') return undefined;
    this.set('asking');
    try {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.access.onstatechange = () => this.bind();
      this.bind();
    } catch { this.set('denied'); }
    return undefined;
  }
  set(s) { if (this.state !== s) { this.state = s; this.cb.onChange(s); } }

  bind() {
    const ids = new Set();
    for (const inp of this.inputs) {
      ids.add(inp.id);
      inp.onmidimessage = e => this.message(e, inp.id); // assignment, so reconnecting never doubles it
    }
    for (const [p, id] of [...this.held]) if (!ids.has(id)) { this.held.delete(p); this.cb.onUp(p, 'midi'); }
    const sig = [...this.inputs, ...this.outputs].map(p => p.id).join();
    const s = ids.size ? 'on' : 'none';
    if (s === this.state && sig !== this.sig) { this.sig = sig; this.cb.onChange(s); }
    this.sig = sig;
    this.set(s);
  }

  message(e, id) {
    const [st, p, v] = e.data;
    const kind = st & 0xf0;
    if (kind === 0x90 && v > 0) {
      if (this.held.has(p)) return;   // same key reported by a second port
      this.held.set(p, id);
      this.sounding.delete(p);        // the finger owns this key now
      const age = performance.now() - e.timeStamp;
      this.cb.onDown(p, v / 127, 'midi', age > 0 && age < 250 ? age / 1000 : 0);
    } else if (kind === 0x80 || (kind === 0x90 && v === 0)) {
      if (this.held.get(p) !== id) return;
      this.held.delete(p);
      this.cb.onUp(p, 'midi');
    }
  }

  /** @param inMs how far in the future to sound it */
  noteOn(p, vel, inMs = 0) {
    const o = this.output;
    if (!o || this.held.has(p)) return false; // never touch a key the player is holding
    const t = performance.now() + Math.max(0, inMs);
    try {
      if (this.sounding.has(p)) o.send([0x80, p, 0]);
      o.send([0x90, p, Math.max(1, Math.min(127, Math.round(vel * 127)))], t);
      this.sounding.add(p);
      return true;
    } catch { return false; }
  }
  noteOff(p) {
    if (!this.sounding.delete(p)) return;
    try { this.output?.send([0x80, p, 0]); } catch { /* unplugged */ }
  }
  hush() {
    // A little late on purpose: a note already queued a few ms ahead must be switched off after it starts.
    const t = performance.now() + 60;
    for (const p of [...this.sounding]) { this.sounding.delete(p); try { this.output?.send([0x80, p, 0], t); } catch { /* unplugged */ } }
  }
}
