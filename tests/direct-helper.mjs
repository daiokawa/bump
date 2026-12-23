// 直接渡すテストの道具：手元だけの名簿（testnet）と、互いに縁のある2人。外の公開サーバーには触らない。
import { join } from 'node:path';
import { readdir, writeFile, mkdir } from 'node:fs/promises';
import createTestnet from 'hyperdht/testnet.js';
import { makeHome, start, readJ, cleanup } from './helper.mjs';

export const net = await createTestnet(4);
export const finish = async () => { await cleanup(); await net.destroy(); };
const boot = net.bootstrap.map((b) => `${b.host}:${b.port}`).join(' ');

// 互いに縁のある2人。中継は relays。鍵は1通目の手紙ではなく、先に覚えた状態から始める。
export async function couple(relays) {
  const a = await makeHome(relays, 0), b = await makeHome(relays, 0);
  const pub = (x) => ({ device_id: x.device_id, ed25519_pub: x.ed25519.pub, x25519_pub: x.x25519.pub });
  for (const h of [a, b]) Object.assign(h.env, { BUMP_DIRECT: '', BUMP_DIRECT_BOOTSTRAP: boot });
  const key = async (h) => { const p = start(['--input-type=module', '-e', "import {directKey} from './lib/direct-key.js'; console.log((await directKey()).pub)"], h.env); await p.done; return p.out.trim(); };
  const [ka, kb] = [await key(a), await key(b)];
  const bond = async (h, name, id, direct) => { for (const d of ['outbox', 'inbox', 'messages']) await mkdir(join(h.home, 'pairs', name, d), { recursive: true });
    await writeFile(join(h.home, 'pairs', name, 'peer.json'), JSON.stringify({ pair_id: name, ...pub(id), name, confirmed_by: 'qr', verified: true, direct, direct_at: '2020-01-01T00:00:00.000Z' })); };
  await bond(a, 'bob', b.me, kb); await bond(b, 'ann', a.me, ka);
  return { a, b, ka, kb };
}
export const daemon = (h) => start(['bin/bump.js', 'daemon', '--every', '60000'], h.env);
export const bodies = async (h, pair) => { const d = join(h.home, 'pairs', pair, 'messages'), out = [];
  for (const f of await readdir(d)) if (f.endsWith('.msg.json')) out.push((await readJ(join(d, f), {})).body); return out; };
export const using = async (h, fn) => { const old = { ...process.env }; Object.assign(process.env, { BUMP_HOME: h.home, BUMP_DIRECT: '' }); try { return await fn(); } finally { process.env = old; } };

