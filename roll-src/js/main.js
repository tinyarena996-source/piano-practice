import { buildSong, effort, mmss } from './music.js';
import { Store } from './store.js';
import { Sound } from './audio.js';
import { Midi } from './midi.js';
import { Player } from './player.js';
import { Stage, paintStrip, paintStripOverlay } from './stage.js';
import { Vault } from './vault.js';

/* global __VAULT__ */
const $ = s => document.querySelector(s);
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const ICON = {
  play: '<svg viewBox="0 0 20 20"><path d="M5 2.500v15l12.500-7.500z"/></svg>',
  pause: '<svg viewBox="0 0 20 20"><path d="M4 3h4v14H4zM12 3h4v14h-4z"/></svg>',
};
const MODES = [['listen', '聽'], ['follow', '跟拍'], ['wait', '等我']];
const LEVELS = [[1, '旋律'], [2, '＋低音'], [3, '＋和弦'], [4, '原曲']];
const HANDS = [['both', '兩手'], ['L', '左手'], ['R', '右手']];
const HINT = {
  listen: '聽：App 自己彈給你聽，先記住曲子的樣子。',
  follow: '跟拍：音樂不會停。音符碰到紅線的那一刻，按下對應的琴鍵。',
  wait: '等我：你按對了才會往下走。同時落下的音要一起按住。',
};
const IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const store = new Store();
const prefs = store.prefs({ names: 'solfa', backing: true, click: true, countIn: true, out: 'app', thru: false, volume: 0.8, beats: 8, range: 'song', songs: {}, last: null, sort: 'shelf', group: 'all', sheet: true });
const savePrefs = () => store.savePrefs(prefs);

const sound = new Sound('samples/');
sound.volume = prefs.volume;
const midi = new Midi({
  onDown: (p, v, src, ago) => keyDown(p, 'midi', v, ago),
  onUp: p => keyUp(p, 'midi'),
  onChange: midiChanged,
});
const vault = new Vault(__VAULT__);
let raws = [], songs = [], sheets = null, letterBase = 60, usedLetters = false;

const player = new Player({ sound, midi, store, emit: onPlayer });
Object.assign(player.opt, { backing: prefs.backing, click: prefs.click, countIn: prefs.countIn, out: prefs.out });
const stage = new Stage({ roll: $('#roll'), keys: $('#keys'), player, prefs, onKey: (p, on, kind) => (on ? keyDown(p, kind === 'mouse' ? 'mouse' : 'touch') : keyUp(p, kind === 'mouse' ? 'mouse' : 'touch')) });

// ================= unlocking =================
async function boot() {
  vault.preload('songs');
  midi.auto();
  if (!vault.usable) { $('#lock').hidden = false; $('#lockMsg').textContent = '這個瀏覽器太舊，或網址不是 https，打不開曲庫。'; return; }
  try {
    const data = await vault.remembered('songs');
    if (data) return void open(data);
  } catch { $('#lockMsg').textContent = '曲庫下載失敗。檢查網路後，重新整理這一頁。'; }
  $('#lock').hidden = false;
  $('#pw').focus();
}
$('#lockForm').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('#lockMsg'), btn = e.target.querySelector('button');
  const pw = $('#pw').value.trim();
  if (!pw) { msg.textContent = '請先輸入密碼。'; return; }
  msg.textContent = '開鎖中…'; btn.disabled = true;
  try { open(await vault.withPassword(pw, 'songs')); }
  catch (err) { msg.textContent = err.name === 'OperationError' ? '密碼不對，再試一次。' : '曲庫下載失敗。檢查網路後再按一次。'; }
  btn.disabled = false;
});
function open(data) {
  raws = data.songs;
  songs = raws.map(buildSong);
  songs.forEach((s, i) => { s.order = i; s.group = raws[i].group; });
  $('#lock').remove();
  route();
}

// ================= pages: #/ and #/song-id =================
addEventListener('hashchange', route);
function route() {
  if (!songs.length) return;
  const song = songs.find(s => '#/' + s.id === location.hash);
  closePop(); player.pause(); setFocus(false);
  stage.pressed.clear();
  $('#library').hidden = !!song; $('#desk').hidden = !song;
  if (song) openDesk(song);
  else { player.song = null; document.title = '琴捲'; showLibrary(); }
}

// ================= library =================
const GROUPS = [['all', '全部'], ['etude', '入門'], ['fujii', '藤井風'], ['other', '其他']];
const seen = new IntersectionObserver(es => {
  for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); drawThumb(e.target); }
}, { rootMargin: '300px' });
const drawThumb = c => { const s = songs.find(x => x.id === c.dataset.id); if (s) paintStrip(c, s, store.heat(s.id), { heatH: 9 }); };

const levelName = lv => ['', '旋律', '旋律＋低音', '旋律＋低音＋和弦', '原曲'][lv];
function progress(s) {
  const st = store.stats(s.id);
  if (!st.last) return '還沒練過';
  const t = st.seconds < 60 ? '不到 1 分鐘' : `${Math.round(st.seconds / 60)} 分鐘`;
  return `練了 ${t}<br>${st.best ? `最好：${levelName(st.best.level)} ${st.best.speed}%` : '還沒完整彈過'}`;
}
function showLibrary() {
  segment($('#groupSeg'), GROUPS, prefs.group, v => { prefs.group = v; savePrefs(); listSongs(); });
  $('#sort').value = prefs.sort;
  const s = songs.find(x => x.id === prefs.last), first = songs.find(x => x.group === 'etude') || songs[0], pick = s || first;
  const set = prefs.songs[pick.id];
  $('#resume').innerHTML = `<div><h2>${esc(pick.title)}</h2><p>${s
    ? `上次練到這首：${levelName(set?.level || 1)}，速度 ${set?.speed || pick.startSpeed}%${set?.loop ? `，反覆第 ${set.from + 1} 到 ${set.to} 小節` : ''}。`
    : '第一次來？從這首短短的練習曲開始。先按「聽」聽一遍，再換「等我」慢慢彈，按對了才會往下走。'}</p></div>
    <button class="solid" data-song="${pick.id}">${s ? '接著練' : '開始練'}</button><canvas data-id="${pick.id}" aria-hidden="true"></canvas>`;
  requestAnimationFrame(() => $('#resume canvas') && paintStrip($('#resume canvas'), pick, store.heat(pick.id)));
  listSongs();
}
function listSongs() {
  const q = $('#find').value.trim().toLowerCase();
  const list = songs.filter(s => (prefs.group === 'all' || s.group === prefs.group) && (!q || `${s.title} ${s.artist}`.toLowerCase().includes(q)));
  if (prefs.sort === 'easy') list.sort((a, b) => a.moves - b.moves);
  if (prefs.sort === 'recent') { const at = new Map(list.map(s => [s, store.stats(s.id).last])); list.sort((a, b) => at.get(b) - at.get(a) || a.order - b.order); }
  $('#songs').innerHTML = list.map(s => `<li><button class="song" data-song="${s.id}">
    <span><b>${esc(s.title)}</b><small>${esc(s.artist)}</small></span>
    <canvas data-id="${s.id}" aria-hidden="true"></canvas>
    <small>${effort(s)}<br>${mmss(s.seconds)}</small><small class="prog">${progress(s)}</small></button></li>`).join('');
  $('#noSongs').hidden = list.length > 0;
  seen.disconnect();
  for (const c of $('#songs').querySelectorAll('canvas')) seen.observe(c);
}
$('#find').addEventListener('input', listSongs);
$('#sort').addEventListener('change', e => { prefs.sort = e.target.value; savePrefs(); listSongs(); });
document.addEventListener('click', e => { const b = e.target.closest('[data-song]'); if (b) location.hash = '#/' + b.dataset.song; });

function segment(el, items, value, pick) {
  el.innerHTML = items.map(([v, t]) => `<button type="button" role="radio" data-v="${v}">${t}</button>`).join('');
  const mark = v => { for (const b of el.children) {
    const on = b.dataset.v === String(v); b.setAttribute('aria-checked', on); b.tabIndex = on ? 0 : -1;
    b.classList.toggle('under', el.classList.contains('stack') && +b.dataset.v < +v);
  } };
  mark(value);
  const choose = b => { mark(b.dataset.v); pick(items.find(i => String(i[0]) === b.dataset.v)[0]); };
  el.onclick = e => { const b = e.target.closest('button'); if (b) choose(b); };
  el.onkeydown = e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], i = [...el.children].indexOf(document.activeElement);
    if (!d || i < 0) return;
    e.preventDefault(); e.stopPropagation();
    const b = el.children[(i + d + el.children.length) % el.children.length]; b.focus(); choose(b);
  };
}

// ================= practice desk =================
function openDesk(song) {
  const saved = prefs.songs[song.id] || {};
  const base = { mode: 'follow', hand: 'both', level: 1, speed: song.startSpeed, loop: false, from: 0, to: Math.min(4, song.bars), ladder: false, goal: 100 };
  player.load(song, { ...base, ...saved });
  prefs.last = song.id; savePrefs();
  document.title = `${song.title}｜琴捲`;
  $('#title').textContent = song.title; $('#artist').textContent = song.artist;
  $('#result').hidden = true;
  $('#sheetBtn').hidden = !song.src || song.id !== 'exn';
  $('#sheet').replaceChildren(); sheetAt = -1;
  autoLetters(song);
  syncDesk(); refreshSheet();
  requestAnimationFrame(resized);
}
function autoLetters(song) { letterBase = Math.max(24, Math.min(84, Math.round((song.lo + song.hi) / 24) * 12)); showLetters(); }
function change(set, opt) {
  player.change(set, opt);
  $('#result').hidden = true;
  remember(); syncDesk();
}
function remember() {
  if (!player.song) return;
  const { mode, hand, level, speed, loop, from, to, ladder, goal } = player.set;
  prefs.songs[player.song.id] = { mode, hand, level, speed, loop, from, to, ladder, goal };
  savePrefs();
}
function syncDesk() {
  if (!player.song) return;
  const s = player.set;
  segment($('#modeSeg'), MODES, s.mode, v => change({ mode: v }));
  segment($('#levelSeg'), LEVELS, s.level, v => { change({ level: v }); emptyNotice(); });
  segment($('#handSeg'), HANDS, s.hand, v => { change({ hand: v }); emptyNotice(); });
  syncState();
}
function emptyNotice() { if (!player.mine.length) say(player.set.hand === 'L' ? '這個難度左手沒有音要彈。把難度調高一點。' : '這個組合沒有音要彈。換個難度或手。'); }
function syncState() {
  if (!player.song) return;
  const s = player.set, on = player.running;
  for (const b of [$('#play'), $('#focusPlay')]) { b.innerHTML = on ? ICON.pause : ICON.play; b.setAttribute('aria-label', on ? '暫停' : '播放'); }
  $('#speedBtn').textContent = `${s.speed}%${s.ladder && s.mode !== 'listen' ? ' ↗' : ''}`;
  $('#speedBtn').setAttribute('aria-label', `速度 ${s.speed}%，打開速度設定`);
  $('#loopBtn').textContent = s.loop ? `第 ${s.from + 1}–${s.to} 小節` : '整首';
  $('#loopBtn').classList.toggle('on', s.loop);
  $('#hint').textContent = on || !$('#result').hidden ? '' : HINT[s.mode] + (player.cursor > player.segment()[0] ? '　從這裡繼續。' : '');
  awake(on);
}

let lock = null;
async function awake(on) { // hands are on the piano, so nothing touches the screen: keep it lit
  try {
    if (on && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); if (!player.running) lock?.release(); }
    else if (!on && lock) await lock.release();
  } catch { lock = null; }
}

let toastT;
function say(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 2600); }

// ================= what the player reports =================
function onPlayer(type, d) {
  if (type === 'hit') {
    stage.mark(d.note.p, 'hit', Math.abs(d.delta) > 0.09 ? (d.delta < 0 ? '早了' : '晚了') : '');
  } else if (type === 'group') { for (const g of d) for (const n of g.notes) stage.mark(n.p, 'hit'); }
  else if (type === 'wrong') stage.wrong(d.p);
  else if (type === 'state') { syncState(); stripDirty = true; }
  else if (type === 'speed') { syncState(); remember(); }
  else if (type === 'pass') {
    stripDirty = true;
    if (!d.played || d.acc == null) say('這一圈沒有收到琴鍵。鋼琴接上了嗎？');
    else say(`這一圈對了 ${Math.round(d.acc * 100)}%` + (d.next ? (d.next > d.speed ? `，加快到 ${d.next}%` : `，放慢到 ${d.next}%`)
      : player.set.ladder && d.speed >= player.set.goal && d.acc >= 0.9 ? '，目標速度達成！' : ''));
  } else if (type === 'finish') { stripDirty = true; if (d) showResult(d); }
}

function worstBars(song, n = 4) {
  const heat = store.heat(song.id);
  let best = null;
  for (let a = 0; a + 1 <= song.bars; a++) {
    let sum = 0;
    for (let b = a; b < Math.min(song.bars, a + n); b++) sum += heat[b] || 0;
    if (sum > 0.15 && (!best || sum > best.sum + 1e-9)) best = { from: a, to: Math.min(song.bars, a + n), sum };
  }
  if (best && best.to - best.from < n) best.from = Math.max(0, best.to - n);
  return best;
}
function showResult(r) {
  const box = $('#result'), song = player.song, bad = worstBars(song);
  if (!r.played || r.acc == null) {
    box.innerHTML = `<h3>這一遍沒有收到琴鍵</h3><p>${midi.state === 'on' ? '鋼琴有接上，但沒有按到琴鍵。只想聽的話，把「怎麼練」換成「聽」。' : '鋼琴還沒接上，也可以先用螢幕上的鍵盤試彈。'}</p>
      <div class="row"><button class="solid" data-act="again">再一次</button>${midi.state === 'on' ? '' : '<button class="line" data-act="midi">連接鋼琴</button>'}<button class="line" data-act="closeResult">關閉</button></div>`;
  } else {
    const wait = player.set.mode === 'wait', drift = Math.round(r.drift * 1000);
    const time = wait ? '' : Math.abs(drift) < 40 ? '拍子很準。' : drift < 0 ? `平均早了 ${(-drift / 1000).toFixed(2)} 秒，放鬆一點，等音符碰到紅線。` : `平均晚了 ${(drift / 1000).toFixed(2)} 秒，眼睛多看上面一點，提早準備。`;
    box.innerHTML = `<h3>${r.acc >= 0.95 ? '彈得很漂亮' : r.acc >= 0.8 ? '越來越穩了' : '這遍先暖手'}</h3><div class="big">${Math.round(r.acc * 100)}%</div>
      <p>${wait ? `${r.total} 組音裡，${r.hit} 組第一次就按對。` : `${r.total} 個音按對 ${r.hit} 個，多按了 ${r.extra} 個。`}${time}</p>
      ${bad ? `<p>最常錯的是第 ${bad.from + 1} 到 ${bad.to} 小節。</p>` : ''}
      <div class="row">${bad ? '<button class="solid" data-act="worst">只練這幾小節</button>' : ''}<button class="${bad ? 'line' : 'solid'}" data-act="again">再一次</button><button class="line" data-act="closeResult">關閉</button></div>`;
  }
  box.hidden = false;
  syncState();
}

// ================= keys: piano, screen, computer keyboard =================
const voices = new Map();
function keyDown(p, src, vel = 0.7, ago = 0) {
  if ($('#desk').hidden) return;
  stage.pressed.set(p, src);
  if (src !== 'midi' || prefs.thru) {
    sound.unlock();
    sound.end(voices.get(p));
    voices.set(p, sound.play(p, src === 'midi' ? 0.25 + vel * 0.6 : 0.6, 0));
  }
  player.down(p, { latch: src === 'mouse' || src === 'letters', ago });
}
function keyUp(p, src) {
  if (stage.pressed.get(p) === src) stage.pressed.delete(p);
  if (voices.has(p)) { sound.end(voices.get(p)); voices.delete(p); }
  player.up(p);
}
// Two rows of letters are two octaves, laid out like piano keys.
const LETTER_KEYS = {};
['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM'].forEach((c, i) => { LETTER_KEYS[c] = i - 12; });
['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP'].forEach((c, i) => { LETTER_KEYS[c] = i; });
const letterDown = new Map();
function showLetters() {
  stage.letters.clear();
  if (usedLetters) for (const [c, o] of Object.entries(LETTER_KEYS)) stage.letters.set(letterBase + o, c.replace(/Key|Digit/, ''));
}
addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('#pop').hidden) closePop(); else if (!$('#sheetDialog').open && document.body.classList.contains('focus')) setFocus(false); return; }
  if ($('#desk').hidden || $('#sheetDialog').open || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
  if (e.target.closest?.('input, select, textarea')) return;
  if (e.code in LETTER_KEYS) {
    if (e.repeat) return;
    e.preventDefault();
    if (!usedLetters) { usedLetters = true; showLetters(); }
    const p = letterBase + LETTER_KEYS[e.code];
    if (p < 21 || p > 108 || letterDown.has(e.code)) return;
    letterDown.set(e.code, p); keyDown(p, 'letters'); return;
  }
  if (e.code === 'BracketLeft' || e.code === 'BracketRight') { letterBase = Math.max(24, Math.min(96, letterBase + (e.code === 'BracketLeft' ? -12 : 12))); usedLetters = true; showLetters(); return; }
  if (e.code === 'Space' || e.code === 'Enter') {
    if (e.code === 'Enter' || !$('#pop').hidden) return; // Enter still presses the focused button
    e.preventDefault(); if (!e.repeat) act.play(); return;
  }
  const here = Math.floor(Math.max(0, player.pos) / player.song.bar);
  if (e.key === 'ArrowLeft') { e.preventDefault(); player.seek(here - 1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); player.seek(here + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); act.faster(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); act.slower(); }
});
addEventListener('keyup', e => {
  if (e.code === 'Space' && !$('#desk').hidden && e.target.closest?.('button') && $('#pop').hidden && !$('#sheetDialog').open) e.preventDefault(); // Space already played/paused
  const p = letterDown.get(e.code);
  if (p != null) { letterDown.delete(e.code); keyUp(p, 'letters'); }
});
addEventListener('blur', () => { for (const [c, p] of letterDown) { letterDown.delete(c); keyUp(p, 'letters'); } });
addEventListener('pointerdown', () => sound.unlock(), { capture: true });

// ================= strip: tap to jump, drag to choose bars =================
let stripDirty = true, drag = null;
const strip = $('#strip');
const stripBar = e => { const r = strip.getBoundingClientRect(), s = player.song; return Math.max(0, Math.min(s.bars, (e.clientX - r.left) / r.width * s.bars)); };
strip.addEventListener('pointerdown', e => {
  if (!player.song) return;
  strip.setPointerCapture(e.pointerId);
  const r = strip.getBoundingClientRect(), x = e.clientX - r.left, px = b => b / player.song.bars * r.width, { loop, from, to } = player.set;
  let edge = null;
  if (loop) { const a = Math.abs(x - px(from)), z = Math.abs(x - px(to)); if (Math.min(a, z) < 16) edge = a < z ? 'from' : 'to'; }
  drag = { x: e.clientX, bar: stripBar(e), edge, moved: false };
});
strip.addEventListener('pointermove', e => {
  if (!drag) return;
  if (!drag.moved && Math.abs(e.clientX - drag.x) < 8) return;
  if (!drag.moved) { drag.moved = true; player.pause(); }
  const b = stripBar(e), n = player.song.bars, s = player.set;
  if (drag.edge === 'from') s.from = Math.max(0, Math.min(s.to - 1, Math.round(b)));
  else if (drag.edge === 'to') s.to = Math.min(n, Math.max(s.from + 1, Math.round(b)));
  else { s.from = Math.floor(Math.min(b, drag.bar, n - 1)); s.to = Math.max(s.from + 1, Math.min(n, Math.ceil(Math.max(b, drag.bar)))); }
  s.loop = true;
  player.cursor = s.from * player.song.bar;
  $('#loopBtn').textContent = `第 ${s.from + 1}–${s.to} 小節`;
});
const endDrag = e => {
  if (!drag) return;
  const d = drag; drag = null;
  if (d.moved) { change({}); return; }
  if (e.type === 'pointercancel') return;
  const b = Math.min(player.song.bars - 1, Math.floor(d.bar)), s = player.set;
  if (s.loop && (b < s.from || b >= s.to)) change({ loop: false });
  $('#result').hidden = true;
  player.seek(b);
};
strip.addEventListener('pointerup', endDrag);
strip.addEventListener('pointercancel', endDrag);

// ================= sheet music (only the first song has it) =================
let sheetAt = -1;
async function refreshSheet() {
  const has = !$('#sheetBtn').hidden, on = has && prefs.sheet;
  $('#sheetBtn').setAttribute('aria-pressed', on);
  $('#sheet').hidden = !on;
  if (on && !sheets) {
    $('#sheet').textContent = '';
    try { sheets = await vault.decrypt('sheets'); } catch { say('樂譜下載失敗，檢查網路後再按一次「看譜」。'); prefs.sheet = false; return void refreshSheet(); }
  }
  sheetAt = -1;
  requestAnimationFrame(resized);
}
function drawSheet() {
  if ($('#sheet').hidden || !sheets) return;
  const bar = Math.max(0, Math.min(player.song.bars - 1, Math.floor(Math.max(0, player.pos) / player.song.bar + 0.001)));
  if (bar === sheetAt) return;
  sheetAt = bar;
  $('#sheet').innerHTML = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => sheets[bar + 1 + i]).map((src, i) => (src ? `<figure><img alt="第 ${bar + 1 + i} 小節" src="${src}"></figure>` : '')).join('');
}

// ================= panels =================
function openPop(btn, html, bind) {
  const pop = $('#pop');
  if (!pop.hidden && pop.dataset.for === btn.id) { closePop(); return; }
  pop.dataset.for = btn.id; pop.innerHTML = html; pop.hidden = false;
  bind(pop);
  const b = btn.getBoundingClientRect(), r = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(10, Math.min(innerWidth - r.width - 10, b.left + b.width / 2 - r.width / 2))}px`;
  pop.style.top = `${Math.max(10, b.top - r.height - 12)}px`;
}
function closePop() {
  const pop = $('#pop');
  if (pop.hidden) return;
  // Give focus back, or a slider that is no longer visible would swallow the keyboard.
  const inside = pop.contains(document.activeElement);
  pop.hidden = true;
  if (inside) document.getElementById(pop.dataset.for)?.focus({ preventScroll: true });
}
addEventListener('pointerdown', e => { if (!$('#pop').hidden && !e.target.closest('#pop, #speedBtn, #loopBtn')) closePop(); });

const switchHTML = (id, on, label) => `<button class="switch" role="switch" id="${id}" aria-checked="${!!on}" aria-label="${label}"></button>`;
const onSwitch = (root, id, fn) => root.querySelector('#' + id)?.addEventListener('click', e => { const v = e.currentTarget.getAttribute('aria-checked') !== 'true'; e.currentTarget.setAttribute('aria-checked', v); fn(v); });

function speedPop() {
  openPop($('#speedBtn'), `<h3>速度 <span id="spNow"></span></h3><input type="range" id="sp" min="20" max="150" step="5" aria-label="速度百分比">
    <hr><div class="step"><h3>逐步加速</h3>${switchHTML('lad', player.set.ladder, '逐步加速')}</div>
    <p>每圈對 90% 以上，下一圈就加快 5%；低於 70% 就放慢 5%。手會不知不覺跟上。</p>
    <div class="step"><span>加到 <b id="goal"></b></span><div><button data-g="-5" aria-label="目標低一點">−</button><button data-g="5" aria-label="目標高一點">＋</button></div></div>`, pop => {
    const show = () => { pop.querySelector('#spNow').textContent = `${player.set.speed}%（每分鐘 ${Math.round(player.song.bpm * player.set.speed / 100 * 4 / player.song.beat)} 拍）`; pop.querySelector('#goal').textContent = player.set.goal + '%'; };
    const r = pop.querySelector('#sp'); r.value = player.set.speed;
    r.addEventListener('input', () => { player.setSpeed(+r.value); show(); });
    onSwitch(pop, 'lad', v => { change({ ladder: v }); if (v && player.set.mode === 'listen') say('「聽」的時候不會加速，換到「跟拍」或「等我」才會。'); });
    for (const b of pop.querySelectorAll('[data-g]')) b.onclick = () => { player.set.goal = Math.max(40, Math.min(150, player.set.goal + +b.dataset.g)); remember(); show(); };
    show();
  });
}
function loopPop() {
  const song = player.song, bad = worstBars(song);
  openPop($('#loopBtn'), `<div class="step"><h3>反覆練一段</h3>${switchHTML('lp', player.set.loop, '反覆練一段')}</div>
    <p>小節是樂譜的一格。也可以直接在上面的長條上拖曳選一段。</p>
    <div class="step"><span>從第 <b id="fa"></b> 小節</span><div><button data-k="from" data-d="-1" aria-label="起點往前">−</button><button data-k="from" data-d="1" aria-label="起點往後">＋</button></div></div>
    <div class="step"><span>到第 <b id="fz"></b> 小節</span><div><button data-k="to" data-d="-1" aria-label="終點往前">−</button><button data-k="to" data-d="1" aria-label="終點往後">＋</button></div></div>
    <hr>${bad ? `<button class="solid" id="bad" style="width:100%">練最常錯的：第 ${bad.from + 1}–${bad.to} 小節</button>` : '<p>彈過幾遍之後，這裡會列出你最常錯的小節。</p>'}
    <p>長條下緣的紅色越高，代表那一小節越常彈錯。</p>`, pop => {
    const show = () => { const s = player.set; pop.querySelector('#fa').textContent = s.from + 1; pop.querySelector('#fz').textContent = s.to; pop.querySelector('#lp').setAttribute('aria-checked', s.loop); };
    onSwitch(pop, 'lp', v => { change({ loop: v }); show(); });
    for (const b of pop.querySelectorAll('[data-k]')) b.onclick = () => {
      const s = player.set, v = s[b.dataset.k] + +b.dataset.d;
      const next = b.dataset.k === 'from' ? { from: Math.max(0, Math.min(s.to - 1, v)) } : { to: Math.min(song.bars, Math.max(s.from + 1, v)) };
      change({ ...next, loop: true }); show();
    };
    pop.querySelector('#bad')?.addEventListener('click', () => { closePop(); change({ from: bad.from, to: bad.to, loop: true }); });
    show();
  });
}

const dlg = $('#sheetDialog');
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
function drawer(html, bind) {
  closePop(); player.pause();
  dlg.firstElementChild.innerHTML = `<button class="x" aria-label="關閉">×</button>${html}`;
  dlg.querySelector('.x').onclick = () => dlg.close();
  bind?.(dlg);
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
}

function settings() {
  const set = (name, note, control) => `<div class="set"><span>${name}</span>${control}<small>${note}</small></div>`;
  const s = player.song;
  drawer(`<h2>設定</h2>
    ${set('音符上寫什麼', 'Do Re Mi 是唱名，C D E 是同一件事的英文寫法。', '<div class="seg on-paper small" id="names" role="radiogroup" aria-label="音符上寫什麼"></div>')}
    ${set('伴奏', '你沒彈的音，由 App 幫你補上，單手練也像完整的曲子。', switchHTML('backing', prefs.backing, '伴奏'))}
    ${set('App 的聲音從哪裡出來', '選「鋼琴」時，伴奏會直接從電子琴的喇叭出來。節拍聲還是從這台裝置出來。', '<div class="seg on-paper small" id="out" role="radiogroup" aria-label="聲音從哪裡出來"></div>')}
    ${set('彈鋼琴時 App 也發聲', '平常關著就好，不然同一個音會響兩次。耳機接在電腦上時再打開。', switchHTML('thru', prefs.thru, '彈鋼琴時 App 也發聲'))}
    ${set('節拍聲', '每拍「嗒」一聲，每小節第一下比較高。「等我」模式不會響。', switchHTML('click', prefs.click, '節拍聲'))}
    ${set('開始前先數一小節', '「跟拍」時先數完再進音樂，反覆練時每圈也會數。', switchHTML('countIn', prefs.countIn, '開始前先數一小節'))}
    ${set('一次看到幾拍', '數字小，音符大、掉得快；數字大，可以看得更遠。', '<div class="seg on-paper small" id="beats" role="radiogroup" aria-label="一次看到幾拍"></div>')}
    ${set('鍵盤範圍', '只顯示這首用到的鍵，琴鍵會比較大。', '<div class="seg on-paper small" id="range" role="radiogroup" aria-label="鍵盤範圍"></div>')}
    ${set('App 音量', '只影響這台裝置的聲音。', `<input type="range" id="vol" min="0" max="1" step="0.05" value="${prefs.volume}" aria-label="App 音量" style="width:150px">`)}
    <h3>關於這份譜</h3><p>${esc([s.src, s.note].filter(Boolean).join('。') || '沒有另外的說明。')}</p>
    <p>有些節奏是從影片抓下來的，聽起來怪怪的小節可能是譜的問題，不一定是你彈錯。</p>
    <h3>沒接鋼琴的時候</h3><p>可以點螢幕上的琴鍵，或用電腦鍵盤：Z 到 M 那排是低一點的八度，Q 到 P 那排是高一點的，[ 和 ] 可以整排往左右移。空白鍵播放，左右鍵換小節，上下鍵調速度。</p>`, d => {
    const pick = (id, items, key, fn) => segment(d.querySelector('#' + id), items, prefs[key], v => { prefs[key] = v; savePrefs(); fn?.(v); });
    pick('names', [['solfa', 'Do Re Mi'], ['letter', 'C D E'], ['off', '不寫']], 'names');
    pick('beats', [[4, '4'], [6, '6'], [8, '8'], [12, '12']], 'beats', resized);
    pick('range', [['song', '這首用到的'], ['all', '88 鍵']], 'range', resized);
    pick('out', [['app', '這台裝置'], ['piano', '鋼琴']], 'out', v => { player.change({}, { out: v }); if (v === 'piano' && !midi.output) d.querySelector('#out').closest('.set').querySelector('small').textContent = '現在還沒接上鋼琴，接上之前聲音仍從這台裝置出來。'; });
    for (const k of ['backing', 'click', 'countIn']) onSwitch(d, k, v => { prefs[k] = v; savePrefs(); player.change({}, { [k]: v }); });
    onSwitch(d, 'thru', v => { prefs.thru = v; savePrefs(); });
    d.querySelector('#vol').addEventListener('input', e => { prefs.volume = +e.target.value; sound.setVolume(prefs.volume); savePrefs(); });
  });
}

function midiPanel() {
  const st = midi.state, on = st === 'on';
  const steps = IOS && !midi.supported
    ? `<p>iPad 的 Safari 不能直接讀鋼琴，要換一個瀏覽器：</p><ol><li>在 App Store 裝免費的「Web MIDI Browser」。</li><li>用它打開這個網址，輸入密碼。</li><li>鋼琴用 USB 線接上 iPad，再按這裡的「連接鋼琴」。</li></ol>`
    : !midi.supported ? '<p>這個瀏覽器不能讀鋼琴。請改用 Chrome 或 Edge 打開這一頁。</p>'
      : st === 'denied' ? '<p>瀏覽器擋住了鋼琴。點網址列左邊的圖示，把「MIDI 裝置」改成允許，再重新整理。</p>'
        : `<ol><li>打開鋼琴電源，用 USB 線接到這台裝置。</li><li>按「連接鋼琴」，瀏覽器問能不能使用 MIDI 裝置時，按「允許」。</li><li>在鋼琴上隨便按一個鍵，下面會出現音名。</li></ol>
           <p>MIDI 就是鋼琴告訴電腦「哪個鍵被按下」的訊號，不是聲音。</p>${st === 'none' ? '<p><b>現在沒有找到鋼琴。</b>確認電源有開、線有插緊。Windows 上如果別的音樂軟體正在用鋼琴，先把它關掉。</p>' : ''}`;
  drawer(`<h2>${on ? '鋼琴接上了' : '連接鋼琴'}</h2>${on ? `<p>正在聽「${esc(midi.name)}」。按幾個鍵試試：</p>` : steps}
    <p id="midiTest" style="font-size:44px;font-weight:800;min-height:1.6em"></p>
    ${on || !midi.supported ? '' : '<div class="row" style="margin-top:0"><button class="solid" id="goMidi">連接鋼琴</button></div>'}`, d => {
    d.querySelector('#goMidi')?.addEventListener('click', async () => { sound.unlock(); await midi.connect(); midiPanel(); });
  });
  dlg.dataset.kind = 'midi';
}
dlg.addEventListener('close', () => { delete dlg.dataset.kind; stripDirty = true; });
function midiChanged(s) {
  document.body.dataset.midi = s;
  const t = { on: midi.name || '鋼琴接上了', none: '找不到鋼琴', asking: '連接中…', denied: '鋼琴被擋住了', unsupported: '連接鋼琴' }[s] || '連接鋼琴';
  for (const el of document.querySelectorAll('.midi-text')) el.textContent = t;
  for (const el of document.querySelectorAll('[data-act=midi]')) el.setAttribute('aria-label', s === 'on' ? `鋼琴已接上：${t}` : t);
  if (s === 'none' && player.running && player.set.mode !== 'listen') { player.pause(); say('鋼琴斷線了，先幫你暫停。'); }
  if (dlg.open && dlg.dataset.kind === 'midi' && s === 'on') midiPanel();
}

function records() {
  drawer(`<h2>練習紀錄</h2><p>紀錄只存在這台裝置的瀏覽器裡。清除瀏覽資料會一起消失，換裝置也看不到，所以偶爾匯出備份一下。</p>
    <div class="row"><button class="solid" id="exp">匯出到檔案</button><button class="line" id="imp">從檔案匯入</button></div>
    <p id="recMsg" role="status" style="min-height:1.6em;font-weight:700"></p>
    <p>匯入是合併，不會蓋掉現有的紀錄。同一個檔案匯入兩次也沒關係。電腦和 iPad 可以這樣互相同步。</p>`, d => {
    d.querySelector('#exp').onclick = async () => {
      store.save();
      const name = `piano-roll-records-${new Date().toLocaleDateString('sv')}.json`, file = new File([store.exportText()], name, { type: 'application/json' });
      if (IOS && navigator.canShare?.({ files: [file] })) { // in-app iPad browsers often can't download, but can share to Files
        try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
      }
      const a = document.createElement('a'), url = URL.createObjectURL(file);
      a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
      d.querySelector('#recMsg').textContent = '檔案已送去下載。';
    };
    d.querySelector('#imp').onclick = () => $('#importFile').click();
  });
}
$('#importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const msg = $('#recMsg');
  try { const n = store.importText(await f.text()); showLibrary(); msg.textContent = `合併好了，共 ${n} 首的紀錄。`; }
  catch (err) { msg.textContent = err.message; }
});

function setFocus(on) {
  document.body.classList.toggle('focus', on); $('#desk').classList.toggle('focus', on);
  $('#focusBtn span').textContent = on ? '縮小' : '放大';
  $('#focusBtn').setAttribute('aria-label', on ? '縮小，回到完整畫面' : '放大，只留下音符和鍵盤');
  closePop();
  try {
    if (on && !IOS) document.documentElement.requestFullscreen?.()?.catch(() => {});
    else if (!on && document.fullscreenElement) document.exitFullscreen();
  } catch { /* full screen is a bonus */ }
  requestAnimationFrame(resized);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('focus')) setFocus(false); });

const act = {
  back: () => { location.hash = '#/'; },
  play: () => { $('#result').hidden = true; closePop(); player.toggle(); syncState(); },
  again: () => { $('#result').hidden = true; player.play(); },
  closeResult: () => { $('#result').hidden = true; syncState(); },
  worst: () => { const b = worstBars(player.song); if (b) change({ from: b.from, to: b.to, loop: true }); player.play(); },
  slower: () => player.setSpeed(player.set.speed - 5), faster: () => player.setSpeed(player.set.speed + 5),
  speed: speedPop, loop: loopPop, settings, records, midi: midiPanel, focus: () => setFocus(!document.body.classList.contains('focus')),
  sheet: () => { prefs.sheet = !prefs.sheet; savePrefs(); refreshSheet(); },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (b) act[b.dataset.act](); });

// ================= frame loop =================
function resized() {
  if ($('#desk').hidden || !player.song) return;
  stage.layout(); stripDirty = true;
}
new ResizeObserver(resized).observe($('#stage'));
addEventListener('resize', () => { closePop(); resized(); if (!$('#library').hidden && songs.length) { for (const c of document.querySelectorAll('#songs canvas')) seen.observe(c); const c = $('#resume canvas'); if (c) drawThumb(c); } });
let lastCount = '', lastBar = -1;
function frame() {
  requestAnimationFrame(frame);
  if (dlg.open && dlg.dataset.kind === 'midi') { const t = [...midi.held.keys()].map(p => nameBoth(p)).join('　'); if (t) $('#midiTest').textContent = t; }
  if ($('#desk').hidden || !player.song || !stage.R) return;
  stage.draw(); drawSheet();
  if (stripDirty) { stripDirty = false; paintStrip($('#stripBase'), player.song, store.heat(player.song.id)); }
  paintStripOverlay($('#stripTop'), player);
  const song = player.song, left = player.running && player.counting ? player.passStart - player.pos : 0;
  const count = left > 0.05 ? String(song.beatsPerBar - Math.ceil(left / song.beat - 0.001) + 1) : '';
  if (count !== lastCount) $('#count').textContent = lastCount = count > '0' ? count : '';
  const bar = Math.max(1, Math.floor(Math.max(0, player.pos) / song.bar) + 1);
  if (bar !== lastBar) {
    lastBar = bar; stripDirty = true;
    strip.setAttribute('aria-valuemax', song.bars); strip.setAttribute('aria-valuenow', bar); strip.setAttribute('aria-valuetext', `第 ${bar} 小節，共 ${song.bars} 小節`);
  }
}
const nameBoth = p => ['Do / C', 'Do♯ / C♯', 'Re / D', 'Re♯ / D♯', 'Mi / E', 'Fa / F', 'Fa♯ / F♯', 'Sol / G', 'Sol♯ / G♯', 'La / A', 'La♯ / A♯', 'Si / B'][p % 12];

setInterval(() => store.save(), 5000);
document.addEventListener('visibilitychange', () => { if (document.hidden) { player.pause(); store.save(); } });
addEventListener('pagehide', () => { player.pause(); store.save(); });

document.fonts?.load('700 16px "Roll Round"');
requestAnimationFrame(frame);
boot();
