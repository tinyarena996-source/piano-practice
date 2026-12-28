// Practice records in localStorage. Counters are kept per device so that importing
// a backup can merge by "take the larger", which is safe to repeat any number of times.
const KEY = 'roll.records.v1', PREFS = 'roll.prefs.v1', DEV = 'roll.device';
const MAX_RUNS = 150;

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const uid = () => Math.random().toString(36).slice(2, 10);

const num = (x, lo = 0, hi = 1e14) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : null);

/** Keep only well-formed data; anything odd in an imported file is dropped. */
export function cleanRecords(raw) {
  const out = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, r] of Object.entries(raw)) {
    if (!/^[\w-]{1,40}$/.test(id) || id === '__proto__' || !r || typeof r !== 'object') continue;
    const song = { dev: {}, runs: [] };
    for (const [d, v] of Object.entries(r.dev || {})) {
      if (!/^[a-z0-9]{1,16}$/.test(d) || !v || typeof v !== 'object') continue;
      const bars = {};
      for (const [b, a] of Object.entries(v.bars || {})) {
        if (!/^\d{1,4}$/.test(b) || !Array.isArray(a)) continue;
        const [n, bad, heat, ts] = [num(a[0]), num(a[1]), num(a[2], 0, 1), num(a[3])];
        if (n != null && bad != null && heat != null && ts != null) bars[b] = [n, bad, heat, ts];
      }
      song.dev[d] = { t: num(v.t) ?? 0, bars };
    }
    for (const x of Array.isArray(r.runs) ? r.runs : []) {
      if (!x || typeof x.id !== 'string' || !/^[a-z0-9]{1,24}$/.test(x.id)) continue;
      const at = num(x.at), acc = num(x.acc, 0, 1), speed = num(x.speed, 1, 400);
      const level = num(x.level, 1, 4), from = num(x.from, 0, 9999), to = num(x.to, 0, 9999);
      if ([at, acc, speed, level, from, to].includes(null)) continue;
      song.runs.push({ id: x.id, at, acc, speed, level, from, to,
        mode: x.mode === 'wait' ? 'wait' : 'follow', hand: ['R', 'L'].includes(x.hand) ? x.hand : 'both', full: !!x.full });
    }
    out[id] = song;
  }
  return out;
}

export function mergeRecords(a, b) {
  const out = cleanRecords(a), add = cleanRecords(b);
  for (const [id, r] of Object.entries(add)) {
    const s = (out[id] ||= { dev: {}, runs: [] });
    for (const [d, v] of Object.entries(r.dev)) {
      const mine = (s.dev[d] ||= { t: 0, bars: {} });
      mine.t = Math.max(mine.t, v.t);
      for (const [n, bar] of Object.entries(v.bars)) if (!mine.bars[n] || bar[0] > mine.bars[n][0]) mine.bars[n] = bar;
    }
    const seen = new Set(s.runs.map(x => x.id));
    s.runs = [...s.runs, ...r.runs.filter(x => !seen.has(x.id))].sort((x, y) => x.at - y.at).slice(-MAX_RUNS);
  }
  return out;
}

export class Store {
  constructor() {
    this.device = localStorage.getItem(DEV);
    if (!this.device) { this.device = uid(); try { localStorage.setItem(DEV, this.device); } catch { /* private mode */ } }
    this.rec = cleanRecords(read(KEY, {}));
    this.dirty = false;
    this.failed = false;
    addEventListener('storage', e => { if (e.key === KEY && e.newValue) this.rec = mergeRecords(this.rec, read(KEY, {})); });
  }
  song(id) { return (this.rec[id] ||= { dev: {}, runs: [] }); }
  mine(id) { return (this.song(id).dev[this.device] ||= { t: 0, bars: {} }); }

  addBar(id, b, n, bad) {
    if (!n && !bad) return;
    const bars = this.mine(id).bars, old = bars[b];
    const rate = Math.min(1, bad / Math.max(1, n));
    // New results count double so the picture follows how you play now, not last month.
    const prev = this.heat(id)[b];
    bars[b] = [(old?.[0] || 0) + Math.max(1, n), (old?.[1] || 0) + bad, prev == null ? rate : prev / 3 + rate * 2 / 3, Date.now()];
    this.dirty = true;
  }
  addTime(id, sec) { this.mine(id).t += sec; this.dirty = true; }
  addRun(id, run) {
    const s = this.song(id);
    s.runs.push({ id: uid(), at: Date.now(), ...run });
    if (s.runs.length > MAX_RUNS) s.runs.splice(0, s.runs.length - MAX_RUNS);
    this.dirty = true;
  }
  /** {bar: 0..1} using whichever device played that bar last */
  heat(id) {
    const out = {}, when = {};
    for (const v of Object.values(this.rec[id]?.dev || {})) {
      for (const [b, a] of Object.entries(v.bars)) if (!(when[b] >= a[3])) { when[b] = a[3]; out[b] = a[2]; }
    }
    return out;
  }
  stats(id) {
    const r = this.rec[id];
    if (!r) return { seconds: 0, last: 0, best: null };
    let seconds = 0, last = 0;
    for (const v of Object.values(r.dev)) { seconds += v.t; for (const a of Object.values(v.bars)) last = Math.max(last, a[3]); }
    let best = null; // best = highest level, then highest speed, among full run-throughs at 90%+
    for (const x of r.runs) if (x.full && x.hand === 'both' && x.acc >= 0.9 && (!best || x.level > best.level || (x.level === best.level && x.speed > best.speed))) best = x;
    return { seconds, last, best };
  }
  clearSong(id) { delete this.rec[id]; write(KEY, this.rec); }
  save() {
    if (!this.dirty) return;
    // Another tab may have saved since: merge before writing.
    this.rec = mergeRecords(this.rec, read(KEY, {}));
    this.failed = !write(KEY, this.rec);
    this.dirty = this.failed;
  }
  exportText() { return JSON.stringify({ app: 'roll', version: 1, savedAt: new Date().toISOString(), records: this.rec }); }
  importText(text) {
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('這個檔案讀不出來，不是練習紀錄檔。'); }
    if (data?.app !== 'roll' || !data.records) throw new Error('這不是琴捲匯出的紀錄檔。');
    const add = cleanRecords(data.records);
    this.rec = mergeRecords(this.rec, add);
    this.dirty = true; this.save();
    return Object.keys(add).length;
  }
  prefs(d) { return { ...d, ...read(PREFS, {}) }; }
  savePrefs(p) { write(PREFS, p); }
}
