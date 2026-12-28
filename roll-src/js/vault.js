// The song library is encrypted, because many arrangements are for private practice only.
// The password becomes a key (PBKDF2); this device remembers the key, never the password.
const KEY = 'lock_key'; // same name and salt as the older page on this site, so an unlocked device stays unlocked

const bytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

export class Vault {
  constructor(meta) { this.meta = meta; this.key = null; }
  get usable() { return !!globalThis.crypto?.subtle; }

  async file(name) {
    const f = this.meta.files[name];
    const res = await fetch(f.url);
    if (!res.ok) throw new Error('download');
    return { iv: bytes(f.iv), ct: await res.arrayBuffer() };
  }
  async decrypt(name, key = this.key) {
    const { iv, ct } = await (this.cache?.[name] || this.file(name));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(plain));
  }
  /** Start the download before the password is typed. */
  preload(name) { (this.cache ||= {})[name] = this.file(name); this.cache[name].catch(() => { delete this.cache[name]; }); }

  async tryKey(raw, name) {
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const data = await this.decrypt(name, key);
    this.key = key;
    return data;
  }
  /** @returns decrypted data, or null when no remembered key fits */
  async remembered(name) {
    let s = null;
    try { s = localStorage.getItem(KEY); } catch { /* blocked storage */ }
    if (!s) return null;
    try { return await this.tryKey(bytes(s), name); } catch (e) { if (e.message === 'download' || e instanceof TypeError) throw e; return null; }
  }
  async withPassword(pw, name) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
    const raw = new Uint8Array(await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: bytes(this.meta.salt), iterations: this.meta.iterations, hash: 'SHA-256' }, base, 256));
    const data = await this.tryKey(raw, name);
    try { localStorage.setItem(KEY, btoa(String.fromCharCode(...raw))); } catch { /* must retype next time */ }
    return data;
  }
}
