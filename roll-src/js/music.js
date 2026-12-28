// Song model: turns raw [start, length, pitch, hand, extra] rows into notes with a difficulty level.
// Time unit everywhere is one 16th note. Pitch 60 = middle C.

const SOLFA = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];
const LETTER = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const BLACK = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

export const isBlack = p => BLACK[p % 12] === 1;
export const noteName = (p, style) => (style === 'letter' ? LETTER : SOLFA)[p % 12];
export const octaveOf = p => Math.floor(p / 12) - 1;

const EPS = 0.02;

/** Group notes that start together. Returns [{s, notes}] in time order. */
export function groupByStart(notes, eps = EPS) {
  const out = [];
  for (const n of notes) {
    const g = out[out.length - 1];
    if (g && n.s - g.s <= eps) g.notes.push(n);
    else out.push({ s: n.s, notes: [n] });
  }
  return out;
}

/**
 * Give every note the lowest level it appears in:
 * 1 melody, 2 + bass, 3 + chords, 4 everything.
 */
export function assignLevels(notes, { bar, beat, melodyMarked }) {
  for (const n of notes) n.lv = 4;
  const right = notes.filter(n => n.h === 'R');
  const left = notes.filter(n => n.h === 'L');

  // Bars where the sheet itself marks the melody use those marks and nothing else.
  const markedBars = new Set();
  if (melodyMarked) for (const n of notes) if (n.mel) markedBars.add(Math.floor(n.s / bar));

  const held = []; // melody candidates still sounding
  for (const g of groupByStart(right)) {
    if (markedBars.has(Math.floor(g.s / bar))) continue;
    const top = g.notes.reduce((a, b) => (b.p > a.p ? b : a));
    // A top note that sits under a longer, higher note is an inner voice, not the tune.
    const covered = held.some(h => h.s + h.d > top.s + 0.5 && h.p > top.p + 2);
    if (covered) continue;
    top.lv = 1;
    held.push(top);
    while (held.length > 6) held.shift();
  }
  for (const n of notes) if (n.mel) n.lv = 1;

  // Bass: the lowest left-hand note of each half bar (whole bar when the bar has an odd beat count).
  const beats = Math.round(bar / beat);
  const span = beats % 2 === 0 && beats > 2 ? bar / 2 : bar;
  const bass = new Map();
  for (const n of left) {
    const k = Math.floor((n.s + EPS) / span);
    const cur = bass.get(k);
    if (!cur || n.p < cur.p) bass.set(k, n);
  }
  for (const n of bass.values()) n.lv = Math.min(n.lv, 2);

  // Chords: whatever is struck together with a melody note, and left-hand notes on the beat.
  for (const g of groupByStart(right)) {
    if (g.notes.some(n => n.lv === 1)) for (const n of g.notes) n.lv = Math.min(n.lv, 3);
  }
  for (const g of groupByStart(left)) {
    const off = Math.abs(g.s / beat - Math.round(g.s / beat)) * beat;
    if (off <= EPS || g.notes.some(n => n.lv <= 2)) for (const n of g.notes) n.lv = Math.min(n.lv, 3);
  }
  return notes;
}

export function buildSong(raw) {
  const bar = (raw.bpb || 4) * 4;
  const beat = (raw.beat || 1) * 4;
  const notes = raw.n.map(([s, d, p, h, x]) => ({
    s, d, p, h,
    mel: !!(raw.melodyMarked && x),
    f: raw.melodyMarked ? 0 : x || 0,
  })).sort((a, b) => a.s - b.s || a.p - b.p);
  assignLevels(notes, { bar, beat, melodyMarked: raw.melodyMarked });
  notes.forEach((n, i) => { n.i = i; });
  const lastStart = notes[notes.length - 1].s;
  const bars = Math.max(raw.last || 0, Math.floor(lastStart / bar) + 1);
  let lo = 127, hi = 0;
  for (const n of notes) { if (n.p < lo) lo = n.p; if (n.p > hi) hi = n.p; }
  const seconds = (bars * bar) / 4 * 60 / raw.bpm;
  return {
    id: raw.id, title: raw.title, artist: raw.artist || '', src: raw.src || '', note: raw.note || '',
    bpm: raw.bpm, startSpeed: raw.tempo || 60, bar, beat, beatsPerBar: Math.round(bar / beat),
    bars, len: bars * bar, notes, lo, hi, seconds,
    // How many separate hand movements per second at full speed; a chord counts as one.
    moves: ['R', 'L'].reduce((t, h) => t + groupByStart(notes.filter(n => n.h === h)).length, 0) / seconds,
  };
}

/** Notes the player is responsible for, given a level (1-4) and hand ('both' | 'R' | 'L'). */
export const myNotes = (song, level, hand) =>
  song.notes.filter(n => n.lv <= level && (hand === 'both' || n.h === hand));

/** Plain label for how busy the original is at full speed. */
export const effort = song => (song.moves < 3.6 ? '好上手' : song.moves < 5 ? '普通' : song.moves < 6.5 ? '偏難' : '很難');

export const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
