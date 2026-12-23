// 直接渡す時だけに使う鍵（<BUMP_HOME>/direct/key.json）。身元の鍵とは別に作る：公開鍵が外の名簿（DHT）に載るので、
// 身元と結びつけず、いつでも作り直せるように。相手には、署名と暗号化をした手紙に添えて伝える（message.js の direct）。
// 部品（hyperdht）が入っていない・BUMP_DIRECT=off の時は鍵を作らず、今までどおり中継だけで動く。
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './paths.js';
import { readJson, writeSecretJson } from './store.js';
import { withFileLock } from './filelock.js';

export const directDir = () => join(root(), 'direct');
export const validDirect = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
export function directEnabled() {
  if (/^(off|0|no)$/i.test(process.env.BUMP_DIRECT || '')) return false;
  try { import.meta.resolve('hyperdht'); return true; } catch { return false; }
}

export async function directKey() {
  if (!directEnabled()) return null;
  const file = join(directDir(), 'key.json');
  const read = async () => { try { const k = await readJson(file); return validDirect(k.pub) && validDirect(k.seed) ? k : null; } catch { return null; } };
  const had = await read(); if (had) return had;
  await mkdir(directDir(), { recursive: true, mode: 0o700 }); await chmod(directDir(), 0o700);   // 中の受け口（sock）も本人だけ
  return withFileLock(`${file}.lock`, async () => {
    const again = await read(); if (again) return again;
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    // DER の末尾32バイトが、公開鍵と種そのもの
    const k = { pub: publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex'),
      seed: privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('hex') };
    await writeSecretJson(file, k);
    return k;
  });
}
// 手紙に添える公開鍵。用意できなくても手紙は送る。
export const directPub = async () => { try { return (await directKey())?.pub; } catch { return undefined; } };
