import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSong, myNotes } from '../js/music.js';
import { FollowJudge, WaitJudge, nextSpeed } from '../js/judge.js';
import { mergeRecords, cleanRecords } from '../js/store.js';

const song = buildSong({ id: 't', title: 't', bpm: 60, last: 2, n: [
  [0, 8, 72, 'R'], [0, 8, 64, 'R'], [2, 2, 60, 'R'], [8, 4, 74, 'R'],          // tune 72, 74; 60 is an inner voice
  [0, 2, 48, 'L'], [2, 2, 55, 'L'], [4, 2, 52, 'L'], [6, 2, 55, 'L'], [8, 8, 43, 'L'],
  [16, 4, 72, 'R'], [16, 4, 76, 'R'], [16, 4, 48, 'L'],
] });
const P = (lv, h = 'both') => myNotes(song, lv, h).map(n => `${n.s}:${n.p}`);

test('levels build on each other', () => {
  assert.deepEqual(P(1), ['0:72', '8:74', '16:76']);
  assert.deepEqual(P(2), ['0:48', '0:72', '8:43', '8:74', '16:48', '16:76']);
  assert.ok(P(3).includes('0:64') && P(3).includes('4:52') && !P(3).includes('2:60'));
  assert.equal(P(4).length, song.notes.length);
  for (let l = 1; l < 4; l++) for (const x of P(l)) assert.ok(P(l + 1).includes(x));
});

test('follow: hits inside the window, extra keys and misses are counted once', () => {
  const j = new FollowJudge(myNotes(song, 1, 'both'), 16, 0, 32);
  assert.equal(j.press(72, 0.4, 4, 0.2).note.p, 72);
  assert.equal(j.press(72, 0.5, 4, 0.2), null);           // same key again: nothing left to hit
  assert.equal(j.sweep(8.9, 4, 0.2).length, 1);           // 74 at 8 went by
  assert.deepEqual(j.barResult(0), { n: 2, bad: 2 });
  assert.equal(j.press(76, 15.5, 4, 0.2).delta < 0, true);
  const s = j.summary();
  assert.deepEqual([s.hit, s.total, s.extra], [2, 3, 1]);
  j.rewind(16);
  assert.equal(j.summary().hit, 1);
});

test('wait: a chord needs every key down together', () => {
  const j = new WaitJudge(myNotes(song, 3, 'R'), 16, 0, 32);
  assert.equal(j.press(72).done.length, 0);
  j.release(72);
  assert.equal(j.press(64).done.length, 0);               // 72 was let go
  assert.equal(j.press(72).done.length, 1);
  assert.equal(j.press(61).kind, 'wrong');
  assert.equal(j.press(74).done.length, 1);
  assert.deepEqual(j.barResult(0), { n: 2, bad: 1 });
});

test('wait: a held key does not count again for a repeated note', () => {
  const n = [0, 4].map(s => ({ s, d: 4, p: 60, h: 'R' }));
  const j = new WaitJudge(n, 16, 0, 16);
  assert.equal(j.press(60).done.length, 1);
  assert.equal(j.idx, 1);
  j.release(60);
  assert.equal(j.press(60).done.length, 1);
});

test('wait: computer keys may be pressed one after another', () => {
  const j = new WaitJudge(myNotes(song, 3, 'R'), 16, 0, 32);
  j.press(64, true); j.release(64);
  assert.equal(j.press(72, true).done.length, 1);
});

test('tempo ladder', () => {
  assert.equal(nextSpeed(60, 0.95, 100), 65);
  assert.equal(nextSpeed(98, 0.95, 100), 100);
  assert.equal(nextSpeed(60, 0.8, 100), 60);
  assert.equal(nextSpeed(60, 0.5, 100), 55);
  assert.equal(nextSpeed(120, 1, 100), 120);
});

test('importing merges, and importing twice changes nothing', () => {
  const run = (id, at) => ({ id, at, acc: 0.9, speed: 60, level: 1, from: 0, to: 4, mode: 'follow', hand: 'both', full: true });
  const a = { x: { dev: { pc: { t: 50, bars: { 0: [5, 1, 0.2, 10] } } }, runs: [run('a', 1)] } };
  const b = { x: { dev: { pad: { t: 30, bars: { 0: [2, 2, 1, 20] } }, pc: { t: 20, bars: { 0: [3, 0, 0, 5] } } }, runs: [run('b', 2), run('a', 1)] } };
  const m = mergeRecords(a, b);
  assert.equal(m.x.dev.pc.t, 50); assert.equal(m.x.dev.pad.t, 30); assert.equal(m.x.dev.pc.bars[0][0], 5);
  assert.equal(m.x.runs.length, 2);
  assert.deepEqual(JSON.stringify(mergeRecords(m, b)), JSON.stringify(m));
});

test('damaged import data is dropped, not stored', () => {
  const r = cleanRecords({ '__proto__': {}, 'a<b': {}, ok: { dev: { pc: { t: 'x', bars: { 0: ['<img>', 1, 1, 1], 1: [1, 0, 0, 1] } } }, runs: [{ id: 'z', at: NaN }] } });
  assert.deepEqual(Object.keys(r), ['ok']);
  assert.deepEqual(Object.keys(r.ok.dev.pc.bars), ['1']);
  assert.equal(r.ok.runs.length, 0);
});
