// Builds ../roll/ (what the website serves) from this folder plus the private song data.
//   node build.mjs <data dir>
// <data dir> is the project's private folder (it holds piano_app/ and piano_roll/). Nothing from it is
// written out unencrypted. Needs: npm i (esbuild) and python3 with fonttools + brotli for the font.
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { webcrypto as C, createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url)), out = path.join(here, '../roll');
const [data, fontFile] = process.argv.slice(2);
if (!data) { console.error('usage: node build.mjs <data dir> [ChironGoRoundTC ttf]'); process.exit(1); }
const read = f => fs.readFileSync(path.join(data, f), 'utf8');
const hash = b => createHash('sha256').update(b).digest('hex').slice(0, 10);

// ---- songs ----
const group = id => (/^op63_/.test(id) ? 'etude' : /^fk_/.test(id) ? 'fujii' : 'other');
const raws = [JSON.parse(read('piano_roll/exn.json')), ...fs.readdirSync(path.join(data, 'piano_app/songs')).filter(f => f.endsWith('.json')).sort()
  .map(f => JSON.parse(read('piano_app/songs/' + f)))];
const ids = new Set();
const songs = raws.map(r => {
  if (!/^[\w-]+$/.test(r.id) || ids.has(r.id)) throw new Error('bad or repeated id ' + r.id);
  ids.add(r.id);
  for (const n of r.n) if (!(n[0] >= 0 && n[1] > 0 && n[2] >= 21 && n[2] <= 108 && 'RL'.includes(n[3]))) throw new Error(`${r.id}: bad note ${n}`);
  // The last sentence of some notes describes the older app's screen.
  const note = (r.note || '').replace(/下面每格是一個小節[^。]*。/, '');
  return { id: r.id, group: group(r.id), title: r.title, artist: r.artist, src: r.src, note, bpm: r.bpm, bpb: r.bpb, beat: r.beat, last: r.last, tempo: r.tempo, melodyMarked: r.melodyMarked, n: r.n };
});

// ---- encrypt ----
const pw = read('piano_app/web_locked/password.txt').trim(), salt = read('piano_app/web_locked/salt.txt').trim(), iterations = 600000;
const base = await C.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
const key = await C.subtle.deriveKey({ name: 'PBKDF2', salt: Buffer.from(salt, 'base64'), iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
fs.mkdirSync(out, { recursive: true });
const files = {};
for (const [name, text] of [['songs', JSON.stringify({ songs })], ['sheets', read('piano_app/crops_exn.json')]]) {
  const iv = C.getRandomValues(new Uint8Array(12));
  const ct = Buffer.from(await C.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  fs.writeFileSync(path.join(out, name + '.enc'), ct);
  files[name] = { url: `${name}.enc?v=${hash(ct)}`, iv: Buffer.from(iv).toString('base64') };
}

// ---- font: only the characters the app and the song list use ----
const srcText = fs.readFileSync(path.join(here, 'index.html'), 'utf8') + fs.readdirSync(path.join(here, 'js')).map(f => fs.readFileSync(path.join(here, 'js', f), 'utf8')).join('');
const chars = [...new Set(srcText + songs.map(s => [s.title, s.artist, s.src, s.note].join('')).join('') + '♯♭')].filter(c => c > ' ').sort().join('');
if (fontFile) {
  const list = path.join(process.env.TMPDIR || '/tmp', 'roll-chars.txt');
  fs.writeFileSync(list, chars);
  execFileSync('python3', ['-m', 'fontTools.subset', path.resolve(fontFile), `--text-file=${list}`, '--unicodes=U+0020-007E', '--flavor=woff2', '--layout-features=kern,tnum,palt,ccmp,locl', `--output-file=${path.join(out, 'round.woff2')}`]);
  fs.writeFileSync(path.join(here, 'font-chars.txt'), hash(chars));
} else if (fs.readFileSync(path.join(here, 'font-chars.txt'), 'utf8') !== hash(chars)) console.warn('WARNING: text changed since the font was cut; pass the font file again or some characters will look different');

// ---- page ----
const js = await build({ entryPoints: [path.join(here, 'js/main.js')], bundle: true, minify: true, format: 'esm', target: ['safari15', 'chrome100'], write: false, define: { __VAULT__: JSON.stringify({ salt, iterations, files }) } });
fs.writeFileSync(path.join(out, 'app.js'), js.outputFiles[0].contents);
const css = fs.readFileSync(path.join(here, 'style.css'), 'utf8').replace('round.woff2', `round.woff2?v=${hash(fs.readFileSync(path.join(out, 'round.woff2')))}`);
fs.writeFileSync(path.join(out, 'style.css'), css);
fs.copyFileSync(path.join(here, 'icon.svg'), path.join(out, 'icon.svg'));
let html = fs.readFileSync(path.join(here, 'index.html'), 'utf8');
html = html.replace('src="app.js"', `src="app.js?v=${hash(js.outputFiles[0].contents)}"`).replace('href="style.css"', `href="style.css?v=${hash(css)}"`)
  .replace('href="round.woff2"', `href="round.woff2?v=${hash(fs.readFileSync(path.join(out, 'round.woff2')))}"`);
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log(`ok: ${songs.length} songs, ${chars.length} characters`);
for (const f of fs.readdirSync(out)) { const s = fs.statSync(path.join(out, f)); if (s.isFile()) console.log(' ', f, Math.round(s.size / 1024) + ' KB'); }
