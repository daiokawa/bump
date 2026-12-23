// テストの道具。本物の ~/.bump には触らない（毎回新しい一時フォルダを BUMP_HOME にする）。
// HOME と PATH も差し替える：点検役の claude を呼ばず、通知も出さないため。
import { spawn } from 'node:child_process';
import { createServer, request } from 'node:http';
import { mkdtemp, mkdir, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateIdentity, seal, signMessage } from '../lib/crypto.js';
import { buildMessage } from '../lib/message.js';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
export const now = () => new Date().toISOString();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms, what = 'condition') {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await sleep(50); }
}
export const timed = async (fn) => { const t = Date.now(); const value = await fn(); return { ms: Date.now() - t, value }; };
export const readJ = async (f, d = null) => { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return d; } };

const cleanups = [];
export async function cleanup() { for (const f of cleanups.reverse()) await f(); cleanups.length = 0; }
export async function tempDir() { const d = await mkdtemp(join(tmpdir(), 'bump-test-')); cleanups.push(() => rm(d, { recursive: true, force: true })); return d; }

export function start(args, env, { stdin } = {}) {
  const ch = spawn(process.execPath, args, { cwd: REPO, stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin', ...env } });
  const p = { ch, out: '', err: '' };
  ch.stdout.on('data', (d) => { p.out += d; }); ch.stderr.on('data', (d) => { p.err += d; });
  p.done = new Promise((r) => ch.on('close', r));
  ch.stdin.end(stdin || '');
  cleanups.push(async () => { if (ch.exitCode === null && ch.signalCode === null) { ch.kill(); await p.done; } });
  return p;
}
const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

// 本物の中継（server/relay-server.js）を一時フォルダで動かす。
export async function realRelay() {
  const box = await tempDir(), port = await freePort();
  start(['server/relay-server.js', String(port)], { MM_RELAYBOX: box, HOME: box });
  const url = `http://127.0.0.1:${port}`;
  await until(() => fetch(url + '/health').then((r) => r.ok, () => false), 10_000, 'relay');
  return { url, port, box, held: async (rid) => (await readdir(join(box, rid)).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.split('__')[1].slice(0, -5)) };
}
// 故障する中継。mode: 'hang'（つながるが答えない）／'swallow'（受け取るが返事をしない）／'ok'（普通に動く）
export async function flakyRelay(mode = 'hang') {
  const back = await realRelay(), self = { mode, hits: 0, held: back.held, box: back.box };
  const s = createServer((req, res) => {
    self.hits++;
    if (self.mode === 'hang') return;
    const answer = self.mode === 'ok';
    const up = request({ host: '127.0.0.1', port: back.port, path: req.url, method: req.method, headers: req.headers }, (r) => {
      if (answer) { res.writeHead(r.statusCode, r.headers); r.pipe(res); } else r.resume();
    });
    up.on('error', () => res.destroy()); req.pipe(up);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  cleanups.push(() => new Promise((r) => { s.closeAllConnections(); s.close(r); }));
  self.url = `http://127.0.0.1:${s.address().port}`;
  return self;
}
// 使っていないポート＝すぐに断られる中継
export const refusingUrl = async () => `http://127.0.0.1:${await freePort()}`;

// 自分の端末。peers＝つながっている相手の数。
export async function makeHome(relays, peers = 1) {
  const home = await tempDir(), me = generateIdentity(), them = [];
  await writeFile(join(home, 'identity.json'), JSON.stringify(me));
  await writeFile(join(home, 'relays.txt'), relays.join('\n') + '\n');
  for (let i = 0; i < peers; i++) {
    const id = generateIdentity(), pair = `peer${i}`, base = join(home, 'pairs', pair);
    for (const d of ['outbox', 'inbox', 'messages']) await mkdir(join(base, d), { recursive: true });
    const pub = (x) => ({ device_id: x.device_id, ed25519_pub: x.ed25519.pub, x25519_pub: x.x25519.pub });
    await writeFile(join(base, 'peer.json'), JSON.stringify({ pair_id: pair, ...pub(id), name: pair, confirmed_by: 'qr', verified: true }));
    // 相手から自分への手紙を作り、中継に置く
    const letter = (body) => { const msg = signMessage(id, buildMessage({ identity: id, peer: pub(me), pairId: pair, body, createdAtIso: now(), type: 'text/plain' }));
      return { msg, env: seal({ identity: id, peer: pub(me), pairId: pair, message: msg }) }; };
    them.push({ pair, base, id, letter, post: async (url, body) => { const l = letter(body); await put(url, me.device_id, l.env); return l; } });
  }
  return { home, me, them, env: { BUMP_HOME: home, MM_SELF: home, MM_RELAY: join(home, 'relay'), HOME: home, BUMP_DIRECT: 'off' } };
}
export async function put(url, to, envelope) {
  const r = await fetch(url + '/put', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to_routing_id: to, envelope }) });
  if (!r.ok) throw new Error(`put ${r.status}`);
}
export async function startWeb(h) {
  const port = await freePort(), p = start(['server/web.js', String(port)], h.env), base = `http://127.0.0.1:${port}`;
  await until(() => p.out.includes('bump console:'), 15_000, `web (${p.err})`);
  return { p, get: async (path) => (await fetch(base + path)).json(),
    post: async (path, b) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(b) })).json() };
}
// MCP の道具を1回呼ぶ
export async function tool(h, name, args) {
  const p = start(['bin/mcp-tools.js'], h.env, { stdin: JSON.stringify({ name, args }) }); await p.done;
  const r = JSON.parse(p.out); if (!r.ok) throw new Error(r.error); return r.result;
}
export const outboxOf = async (t) => (await readdir(join(t.base, 'outbox'))).filter((f) => f.endsWith('.env.json'));
// 「少しの間飛ばす」の時間が過ぎたことにする
export const forgetHealth = (h) => rm(join(h.home, 'relay-health.json'), { force: true });
