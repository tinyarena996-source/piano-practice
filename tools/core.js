/* Falling-notes video -> notes -> MIDI.  Shared core (no DOM UI here).
 * window.FNX = { analyzeVideo, calibrate, sampleFrame, extractNotes, estimateBpm, toMidi, zip, PITCH_NAMES }
 */
(function () {
  const SEMI = [0, 2, 4, 5, 7, 9, 11];            // C D E F G A B
  const HAS_BLACK = [1, 1, 0, 1, 1, 1, 0];        // black key to the right of this white letter?
  const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  // Per-pixel median of several RGBA frames (removes most lit keys / passing notes)
  function medianImage(frames, w, h) {
    const out = new Uint8ClampedArray(w * h * 4), n = frames.length, buf = new Array(n);
    for (let i = 0; i < w * h * 4; i++) {
      if ((i & 3) === 3) { out[i] = 255; continue; }
      for (let k = 0; k < n; k++) buf[k] = frames[k][i];
      buf.sort((a, b) => a - b); out[i] = buf[n >> 1];
    }
    return out;
  }

  // Find the keyboard and every key's sample point from a (median) RGBA image
  function calibrate(frames, w, h, opts = {}) {
    const img = frames.length > 1 ? medianImage(frames, w, h) : frames[0];
    const L = new Float32Array(w * h), S = new Float32Array(w * h);
    for (let p = 0, i = 0; p < w * h; p++, i += 4) {
      const r = img[i], g = img[i + 1], b = img[i + 2];
      L[p] = lum(r, g, b); S[p] = Math.max(r, g, b) - Math.min(r, g, b);
    }
    const isWhite = p => L[p] > 150 && S[p] < 70, isDark = p => L[p] < 90;
    // 1) rows where most pixels are white-ish = keyboard band (search bottom 70%)
    const rowW = new Float32Array(h);
    for (let y = 0; y < h; y++) { let c = 0; for (let x = 0; x < w; x++) if (isWhite(y * w + x)) c++; rowW[y] = c / w; }
    let best = null, y0 = -1, gap = 0;
    for (let y = Math.floor(h * 0.3); y <= h; y++) {
      const on = y < h && rowW[y] > 0.35;
      if (on) { if (y0 < 0) y0 = y; gap = 0; }
      else if (y0 >= 0 && (++gap > 2 || y === h)) {
        const y1 = y - gap; const len = y1 - y0 + 1;
        let mass = 0; for (let k = y0; k <= y1; k++) mass += rowW[k];
        if (len >= h * 0.03 && (!best || mass > best.mass)) best = { y0, y1, mass };
        y0 = -1; gap = 0;
      }
    }
    // Preferred: find the black-key zone (rows that are roughly half white, half dark) with a white-only zone right under it.
    // This avoids picking a white sheet-music area or camera footage as "the keyboard".
    const rowD = new Float32Array(h);
    for (let y = 0; y < h; y++) { let c = 0; for (let x = 0; x < w; x++) if (isDark(y * w + x)) c++; rowD[y] = c / w; }
    const isBZ = y => rowW[y] > 0.22 && rowD[y] > 0.22 && rowW[y] + rowD[y] > 0.75;
    let zone = null;
    for (let y = Math.floor(h * 0.15), z0 = -1, miss = 0; y <= h; y++) {
      if (y < h && isBZ(y)) { if (z0 < 0) z0 = y; miss = 0; }
      else if (z0 >= 0 && (++miss > 1 || y === h)) {
        const z1 = y - miss, len = z1 - z0 + 1;
        // white-only rows just below?
        let wy = z1 + 1, wl = 0; while (wy < h && rowW[wy] > 0.5 && rowD[wy] < 0.3) { wy++; wl++; }
        const sc = len + 2 * Math.min(wl, len);
        if (len >= h * 0.025 && wl >= 2 && (!zone || sc > zone.sc)) zone = { z0, z1, wl, sc };
        z0 = -1; miss = 0;
      }
    }
    if (!best && !zone) throw new Error('找不到鍵盤（畫面裡沒有偵測到完整的鋼琴鍵盤）');
    let kbTop = zone ? zone.z0 : best.y0, kbBot = zone ? zone.z1 + zone.wl : best.y1;
    // extend upward through black-key rows (rows that are mostly white OR dark)
    while (!zone && kbTop > 0) {
      const y = kbTop - 1; let c = 0;
      for (let x = 0; x < w; x++) { const p = y * w + x; if (isWhite(p) || isDark(p)) c++; }
      if (rowW[y] > 0.2 && c / w > 0.85) kbTop--; else break;
    }
    // 2) horizontal extent on a row low in the white keys
    const yLow = Math.round(kbBot - (kbBot - kbTop) * 0.2);
    let kbL = 0, kbR = w - 1;
    while (kbL < w && !isWhite(yLow * w + kbL)) kbL++;
    while (kbR > 0 && !isWhite(yLow * w + kbR)) kbR--;
    // 3) black-key zone: dark fraction per row inside the keyboard
    const darkFrac = y => { let c = 0; for (let x = kbL; x <= kbR; x++) if (isDark(y * w + x)) c++; return c / (kbR - kbL + 1); };
    let blackBot = kbTop;
    if (zone) blackBot = zone.z1;
    else for (let y = kbTop; y <= kbBot; y++) if (darkFrac(y) > 0.18) blackBot = y; else if (y > kbTop + 2 && blackBot > kbTop) break;
    if (blackBot - kbTop < 3) blackBot = Math.round(kbTop + (kbBot - kbTop) * 0.6);
    const yB = Math.round(kbTop + (blackBot - kbTop) * 0.55);
    const yW = Math.round(blackBot + (kbBot - blackBot) * 0.5);
    // 4) black keys = dark runs on row yB (use a few rows for robustness)
    const blacks = [];
    { let x0 = -1;
      for (let x = kbL; x <= kbR + 1; x++) {
        let d = 0; for (let dy = -1; dy <= 1; dy++) if (x <= kbR && isDark((yB + dy) * w + x)) d++;
        if (d >= 2) { if (x0 < 0) x0 = x; }
        else if (x0 >= 0) { if (x - x0 >= 2) blacks.push({ x0, x1: x - 1, c: (x0 + x - 1) / 2 }); x0 = -1; }
      }
    }
    if (blacks.length < 3) throw new Error('偵測不到黑鍵');
    const bw = blacks.map(b => b.x1 - b.x0 + 1).sort((a, b) => a - b)[blacks.length >> 1];
    // 5) fit: number of white keys N + starting letter o, scored against the black-key pattern
    const span = kbR - kbL + 1; let fit = null;
    for (let N = 14; N <= 90; N++) {
      const ww = span / N; if (bw > ww * 0.95 || ww < 3) continue;
      const idx = blacks.map(b => (b.c - kbL) / ww);
      let err = 0; const ks = idx.map(v => { const k = Math.round(v); err += Math.abs(v - k); return k; });
      if (new Set(ks).size !== ks.length) continue;
      err /= ks.length;
      for (let o = 0; o < 7; o++) {
        let match = 0, miss = 0, wrong = 0; const set = new Set(ks);
        for (let k = 1; k < N; k++) {
          const want = HAS_BLACK[(o + k - 1) % 7];
          if (want && set.has(k)) match++; else if (want) miss++; else if (set.has(k)) wrong++;
        }
        const score = match - 1.5 * miss - 2 * wrong - 10 * err;
        if (!fit || score > fit.score) fit = { N, o, ww, score, err };
      }
    }
    if (!fit) throw new Error('鍵盤樣式對不起來');
    const { N, o, ww } = fit;
    // octave: 52 white keys starting on A = standard 88-key piano (A0). Otherwise put the C nearest the centre at C4.
    let baseOct;
    if (N >= 51 && N <= 53 && o === 5) baseOct = 0;
    else {
      let bestC = null;
      for (let j = 0; j < N; j++) if ((o + j) % 7 === 0 && (bestC === null || Math.abs(j + 0.5 - N / 2) < Math.abs(bestC + 0.5 - N / 2))) bestC = j;
      if (bestC === null) bestC = 0;
      // octave of white 0 so that white bestC is C4
      baseOct = 4 - Math.floor((o + bestC) / 7);
    }
    baseOct += opts.octaveShift || 0;
    const keys = [];
    const whitePitch = j => { const t = o + j; return 12 * (baseOct + Math.floor(t / 7) + 1) + SEMI[t % 7]; };
    const pw = Math.max(1, Math.round(ww * 0.18)), pb = Math.max(1, Math.round(bw * 0.2));
    for (let j = 0; j < N; j++) keys.push({ pitch: whitePitch(j), x: Math.round(kbL + (j + 0.5) * ww), y: yW, rx: pw, ry: 1, black: false });
    const usedB = new Set();
    for (const b of blacks) {
      const k = Math.round((b.c - kbL) / ww);
      if (!HAS_BLACK[(o + k - 1 + 700) % 7] || usedB.has(k) || k < 1 || k >= N) continue; // separator line, not a black key
      usedB.add(k);
      keys.push({ pitch: whitePitch(k - 1) + 1, x: Math.round(b.c), y: yB, rx: pb, ry: 1, black: true });
    }
    keys.sort((a, b) => a.pitch - b.pitch);
    return { w, h, kbTop, kbBot, kbL, kbR, yB, yW, N, o, ww, keys, low: keys[0].pitch, high: keys[keys.length - 1].pitch, score: fit.score };
  }

  // Average RGB of each key's patch. data = RGBA for rows [rowStart..] of width w.
  function sampleFrame(cal, data, rowStart, out) {
    const w = cal.w;
    cal.keys.forEach((k, i) => {
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = k.y - k.ry; y <= k.y + k.ry; y++) for (let x = k.x - k.rx; x <= k.x + k.rx; x++) {
        const p = ((y - rowStart) * w + x) * 4; r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
      }
      out[i * 3] = r / n; out[i * 3 + 1] = g / n; out[i * 3 + 2] = b / n;
    });
    return out;
  }

  function hueOf(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 1) return 0;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  }

  /* samples: Uint8Array frames*keys*3, times: Float64Array per frame.
   * returns notes [{pitch, start, end, color:[r,g,b], hand}] */
  function extractNotes(cal, samples, times, opts = {}) {
    const K = cal.keys.length, F = times.length;
    const thr = opts.threshold ?? 55, minF = opts.minFrames ?? 2;
    const notes = [];
    for (let i = 0; i < K; i++) {
      // baseline = per-channel median over the whole video (a key is unlit most of the time)
      const base = [0, 1, 2].map(c => {
        const arr = new Uint8Array(F); for (let f = 0; f < F; f++) arr[f] = samples[(f * K + i) * 3 + c];
        arr.sort(); return arr[Math.floor(F * 0.4)];
      });
      let on = -1, acc = [0, 0, 0];
      const lit = f => {
        const q = (f * K + i) * 3, dr = samples[q] - base[0], dg = samples[q + 1] - base[1], db = samples[q + 2] - base[2];
        return Math.sqrt(dr * dr + dg * dg + db * db) > thr;
      };
      for (let f = 0; f <= F; f++) {
        const L = f < F && lit(f);
        if (L) {
          if (on < 0) { on = f; acc = [0, 0, 0]; }
          const q = (f * K + i) * 3; acc[0] += samples[q]; acc[1] += samples[q + 1]; acc[2] += samples[q + 2];
        } else if (on >= 0) {
          const n = f - on;
          if (n >= minF) notes.push({ pitch: cal.keys[i].pitch, start: times[on], end: f < F ? times[f] : times[F - 1] + (times[1] - times[0] || 1 / 30), color: acc.map(v => v / n), black: cal.keys[i].black });
          on = -1;
        }
      }
    }
    notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
    assignHands(notes, opts.handMode || 'auto');
    return notes;
  }

  // Two hands: by colour (k-means on hue, k=2) when colours clearly differ, else split at middle C.
  function assignHands(notes, mode) {
    if (!notes.length) return;
    const split = () => notes.forEach(n => n.hand = n.pitch < 60 ? 'L' : 'R');
    if (mode === 'pitch') return split();
    // compare white-key notes only (black keys tint differently)
    const hs = notes.map(n => hueOf(...n.color));
    const ang = h => [Math.cos(h * Math.PI / 180), Math.sin(h * Math.PI / 180)];
    let c1 = ang(Math.min(...hs)), c2 = ang(Math.max(...hs)), lab = [];
    for (let it = 0; it < 20; it++) {
      const s1 = [0, 0], s2 = [0, 0];
      lab = hs.map(h => { const v = ang(h); const d1 = (v[0] - c1[0]) ** 2 + (v[1] - c1[1]) ** 2, d2 = (v[0] - c2[0]) ** 2 + (v[1] - c2[1]) ** 2;
        const l = d1 <= d2 ? 0 : 1; const s = l ? s2 : s1; s[0] += v[0]; s[1] += v[1]; return l; });
      const nz = s => { const m = Math.hypot(s[0], s[1]) || 1; return [s[0] / m, s[1] / m]; };
      c1 = nz(s1); c2 = nz(s2);
    }
    const sep = Math.acos(Math.max(-1, Math.min(1, c1[0] * c2[0] + c1[1] * c2[1]))) * 180 / Math.PI;
    const n0 = lab.filter(l => l === 0).length, n1 = lab.length - n0;
    if (mode !== 'color' && (sep < 25 || Math.min(n0, n1) < notes.length * 0.08)) return split();
    // the group with the lower average pitch is the left hand
    let p0 = 0, p1 = 0; notes.forEach((n, i) => lab[i] ? p1 += n.pitch : p0 += n.pitch);
    const leftLab = (p0 / (n0 || 1)) < (p1 / (n1 || 1)) ? 0 : 1;
    notes.forEach((n, i) => n.hand = lab[i] === leftLab ? 'L' : 'R');
  }

  // Tempo guess from note onsets: best-fitting 8th-note grid between 60 and 180 BPM.
  function estimateBpm(notes) {
    const on = [...new Set(notes.map(n => Math.round(n.start * 100) / 100))];
    if (on.length < 8) return { bpm: 120, phase: 0, conf: 0 };
    const res = [];
    for (let bpm = 60; bpm <= 180; bpm += 0.25) {
      const p = 60 / bpm / 2; let sx = 0, sy = 0;
      for (const t of on) { const a = 2 * Math.PI * t / p; sx += Math.cos(a); sy += Math.sin(a); }
      res.push({ bpm, conf: Math.hypot(sx, sy) / on.length, phase: Math.atan2(sy, sx) / (2 * Math.PI) * p });
    }
    res.sort((a, b) => b.conf - a.conf);
    let top = res[0];
    // prefer the slower of two near-equal candidates related by 2x (16th-grid illusion)
    const half = res.find(r => Math.abs(r.bpm - top.bpm / 2) < 0.6);
    if (half && half.conf > top.conf * 0.9) top = half;
    return top;
  }

  // ---- MIDI file writer (format 1, 480 ppq) ----
  function vlq(n) { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; }
  function toMidi(notes, opts = {}) {
    const bpm = opts.bpm || 120, ppq = 480, q = opts.quantize || 0; // q = grid in 16ths (1 = 16th note)
    const offset = opts.offset || 0;                                   // seconds subtracted from all times
    const tick = s => {
      let t = (s - offset) * bpm / 60 * ppq;
      if (q) { const g = ppq / 4 * q; t = Math.round(t / g) * g; }
      return Math.max(0, Math.round(t));
    };
    const str = s => [...s].map(c => c.charCodeAt(0));
    const trk = ev => { const b = []; let last = 0; ev.sort((a, b) => a.t - b.t || a.o - b.o);
      for (const e of ev) { b.push(...vlq(e.t - last), ...e.d); last = e.t; } b.push(0, 0xff, 0x2f, 0);
      return [...str('MTrk'), (b.length >>> 24) & 255, (b.length >>> 16) & 255, (b.length >>> 8) & 255, b.length & 255, ...b]; };
    const us = Math.round(60e6 / bpm);
    const t0 = [{ t: 0, o: 0, d: [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255] }, { t: 0, o: 0, d: [0xff, 0x58, 4, 4, 2, 24, 8] }];
    const hands = opts.splitTracks === false ? [['Piano', null]] : [['Right hand', 'R'], ['Left hand', 'L']];
    const tracks = [trk(t0)];
    hands.forEach(([name, h], ch) => {
      const ev = [{ t: 0, o: 0, d: [0xff, 0x03, name.length, ...str(name)] }, { t: 0, o: 0, d: [0xc0 | ch, 0] }];
      for (const n of notes) if (!h || n.hand === h) {
        const a = tick(n.start); let b = tick(n.end); if (b <= a) b = a + (q ? ppq / 4 * q : 30);
        ev.push({ t: a, o: 1, d: [0x90 | ch, n.pitch, opts.velocity || 80] }, { t: b, o: 0, d: [0x80 | ch, n.pitch, 0] });
      }
      tracks.push(trk(ev));
    });
    const head = [...str('MThd'), 0, 0, 0, 6, 0, 1, 0, tracks.length, (ppq >> 8) & 255, ppq & 255];
    return new Uint8Array([...head, ...tracks.flat()]);
  }

  // ---- minimal store-only ZIP (for hosts that refuse .mid downloads) ----
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (const b of u8) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) { // [{name, data:Uint8Array}]
    const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
    const u16 = v => [v & 255, (v >> 8) & 255], u32 = v => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
    for (const f of files) {
      const nm = enc.encode(f.name), c = crc32(f.data), sz = f.data.length;
      const lh = [...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0)];
      parts.push(new Uint8Array(lh), nm, f.data);
      cen.push([...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(c), ...u32(sz), ...u32(sz), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off), ...nm]);
      off += lh.length + nm.length + sz;
    }
    const cd = cen.flat(), end = [...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length), ...u32(cd.length), ...u32(off), ...u16(0)];
    parts.push(new Uint8Array(cd), new Uint8Array(end));
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }


  // ---- drive a <video>: calibrate on a median of spread-out frames, then play through and sample every frame ----
  async function analyzeVideo(video, opts = {}) {
    const onProgress = opts.onProgress || (() => {}), maxW = opts.maxWidth || 960;
    const vw = video.videoWidth, vh = video.videoHeight, sc = Math.min(1, maxW / vw);
    const w = Math.round(vw * sc), h = Math.round(vh * sc);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const dur = video.duration, t0 = opts.start || 0, t1 = Math.min(dur, opts.end || dur);
    const seek = t => new Promise(res => { const f = () => { video.removeEventListener('seeked', f); setTimeout(res, 80); }; video.addEventListener('seeked', f); video.currentTime = t; });
    video.pause(); video.muted = true;
    const frames = [];
    for (let i = 0; i < 9; i++) {
      await seek(t0 + (t1 - t0) * (0.08 + 0.84 * i / 8));
      g.drawImage(video, 0, 0, w, h); frames.push(g.getImageData(0, 0, w, h).data);
      onProgress({ phase: 'calibrate', p: (i + 1) / 9 });
    }
    const cal = calibrate(frames, w, h, opts);
    const r0 = cal.yB - 2, r1 = cal.yW + 2;
    const K = cal.keys.length; let cap = 4096, samples = new Uint8Array(cap * K * 3), times = new Float64Array(cap), F = 0;
    const tmp = new Float32Array(K * 3);
    await seek(t0);
    await new Promise((resolve, reject) => {
      let stopped = false, lastT = -1;
      const finish = () => { if (stopped) return; stopped = true; video.pause(); resolve(); };
      const grab = (now, meta) => {
        if (stopped) return;
        const t = meta ? meta.mediaTime : video.currentTime;
        if (t > lastT) {
          lastT = t;
          const cw = video.videoWidth, ch = video.videoHeight; // can change mid-stream (adaptive quality)
          g.drawImage(video, 0, r0 * ch / h, cw, (r1 - r0 + 1) * ch / h, 0, r0, w, r1 - r0 + 1);
          const d = g.getImageData(0, r0, w, r1 - r0 + 1).data;
          sampleFrame(cal, d, r0, tmp);
          if (F === cap) { cap *= 2; const s2 = new Uint8Array(cap * K * 3); s2.set(samples); samples = s2; const t2 = new Float64Array(cap); t2.set(times); times = t2; }
          for (let k = 0; k < K * 3; k++) samples[F * K * 3 + k] = tmp[k];
          times[F++] = t;
          onProgress({ phase: 'scan', p: (t - t0) / (t1 - t0), t });
        }
        if (t >= t1 || video.ended) return finish();
        video.requestVideoFrameCallback ? video.requestVideoFrameCallback(grab) : requestAnimationFrame(() => grab());
      };
      video.addEventListener('ended', finish, { once: true });
      if (opts.signal) opts.signal.addEventListener('abort', finish, { once: true });
      video.playbackRate = opts.rate || 1;
      video.play().then(() => grab(0, null)).catch(reject);
    });
    return { cal, samples: samples.subarray(0, F * K * 3), times: times.subarray(0, F), frames: F };
  }

  const nameOf = p => PITCH_NAMES[p % 12] + (Math.floor(p / 12) - 1);
  window.FNX = { analyzeVideo, calibrate, sampleFrame, extractNotes, assignHands, estimateBpm, toMidi, zip, nameOf, hueOf, PITCH_NAMES };
})();
