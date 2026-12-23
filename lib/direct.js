// 直接渡す（常駐の側）。縁のある相手の常駐とつないだままにし、封筒を中継に置かずに渡す。
// 起きた側が全員に声をかけるので、待っていた手紙は起動とほぼ同時に届く。
// 相手は公開鍵で探す（HyperDHT）。家のルーターには両側から同時に通信を出して道を開けるので、設定は要らない。
// 渡すのは中継に置くのと同じ封筒で、受け取った後の復号・署名・重複の確認も同じ処理（exchange.js）を通る。
// 相手がディスクに置き終えて返事をした時だけ「渡せた」とする。つながらない相手には、今までどおり中継で届く。
import { createServer } from 'node:net';
import { mkdir, unlink, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directKey, directDir, validDirect } from './direct-key.js';
import { sockPath } from './direct-send.js';
import { readLines, line } from './lines.js';
import { listPairs, readPeer, readJson, writeJson } from './store.js';
import { pairPaths, safePairId } from './paths.js';
import { placeEnvelope } from './relay.js';
import { hasRoom } from './disk.js';

const MAX_LINE = 1024 * 1024 + 4096;          // 中継の封筒の上限と同じ
const ACK_MS = 15_000, STALL_MS = 1_400;      // 返事を待つ長さ／これだけ返事が無い接続には、次の封筒を頼まない
const RETRY_MS = [5_000, 15_000, 60_000, 300_000, 600_000];   // つながらない相手（寝ている等）。起きた側からも声がかかる
const TICK_MS = 5_000, WAKE_GAP_MS = 30_000;
const MAX_LINKS = 3, PUTS_PER_MIN = 240, MAX_QUEUED = 16;
const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/;

const envList = (s) => String(s || '').split(/[\s,]+/).filter(Boolean);
const nodesFile = () => join(directDir(), 'nodes.json');

// onLetter(pairId)＝封筒を受信箱に置いた。onOpen(pairId)＝相手とつながった。onWake()＝Mac がスリープから戻った。
export async function startDirect({ identity, onLetter, onOpen, onWake, log = () => {} }) {
  const key = await directKey(); if (!key) return null;
  const { default: DHT } = await import('hyperdht');
  const keyPair = DHT.keyPair(Buffer.from(key.seed, 'hex'));
  // 前に使えていた相手先を控えておき、最初の入口（公開サーバー）が止まっていても名簿に入れるようにする
  const nodes = (await readJson(nodesFile()).catch(() => [])) || [];
  const own = envList(process.env.BUMP_DIRECT_BOOTSTRAP);
  const dht = new DHT({ keyPair, ephemeral: true, connectionKeepAlive: 15_000,
    ...(own.length ? { bootstrap: own, host: '127.0.0.1' } : { nodes: (Array.isArray(nodes) ? nodes : []).filter((n) => n && typeof n.host === 'string' && Number.isInteger(n.port)).slice(0, 50) }) });
  dht.on('error', (e) => log(`direct: ${e.message}`));

  // 鍵 → その鍵を名乗る縁。他人の鍵を名乗る相手がいても取り違えないよう、一覧で持ち、封筒の差出人で選ぶ。
  let byKey = new Map(), keyOf = new Map(), readAt = 0;
  const refresh = async () => {
    const k = new Map(), p = new Map();
    for (const id of await listPairs()) {
      try { const peer = await readPeer(id); if (!validDirect(peer.direct) || peer.direct === key.pub) continue;
        p.set(id, peer.direct); k.set(peer.direct, [...(k.get(peer.direct) || []), { pairId: id, device: peer.device_id }]); } catch {}
    }
    byKey = k; keyOf = p; readAt = Date.now();
    for (const [hex, set] of links) if (!byKey.has(hex)) for (const l of [...set]) l.socket.destroy();   // 縁を解いた相手とは切る
  };

  const links = new Map(), tries = new Map();   // 鍵 → つながっている接続／つなぎ直しの予定
  const best = (hex) => [...(links.get(hex) || [])].reverse().find((l) => !l.stalled);

  function attach(socket, hex) {
    const link = { socket, waiting: new Map(), stalled: false, puts: 0, queued: 0, since: Date.now(), chain: Promise.resolve() };
    const set = links.get(hex) || new Set(); links.set(hex, set); set.add(link);
    if (set.size > MAX_LINKS) [...set][0].socket.destroy();
    tries.delete(hex);
    socket.on('close', () => {
      set.delete(link); if (!set.size && links.get(hex) === set) links.delete(hex);
      for (const f of link.waiting.values()) f('maybe');
      if (!set.size && !tries.has(hex)) tries.set(hex, { n: 0, at: Date.now() + RETRY_MS[0] });
    });
    readLines(socket, MAX_LINE, (m) => {
      if (typeof m.ok === 'string') { const f = link.waiting.get(m.ok); if (f) f('ok'); return; }
      if (!m.put) return;                      // 知らない種類は読み飛ばす（先の版との互換）
      if (++link.queued > MAX_QUEUED) return socket.destroy();   // 置く速さを超えて送りつけられたら切る（メモリに溜めない）
      link.chain = link.chain.then(() => accept(link, hex, m.put)).catch((e) => log(`direct: ${e.message}`)).finally(() => { link.queued--; });
    }, () => socket.destroy());
    for (const { pairId } of byKey.get(hex) || []) { log(`direct: connected [${pairId}]`); onOpen(pairId); }
  }

  async function accept(link, hex, env) {
    if (Date.now() - link.since > 60_000) { link.since = Date.now(); link.puts = 0; }
    if (++link.puts > PUTS_PER_MIN || !env || env.to !== identity.device_id) return;   // 返事をしない＝相手は中継に置く
    const who = (byKey.get(hex) || []).find((x) => x.device === env.from);
    if (!who || !(await hasRoom())) return;
    // 縁を解いた直後の封筒を受けないよう、置く直前に縁を読み直す
    const peer = await readPeer(who.pairId).catch(() => null);
    if (!peer || peer.device_id !== env.from || peer.direct !== hex) return;
    const placed = await placeEnvelope(who.pairId, env); if (placed === null) return;
    if (!link.socket.destroyed) link.socket.write(line({ ok: env.envelope_id }));
    if (placed) onLetter(who.pairId);
  }

  // 封筒を1つ渡す。'ok'＝相手が置き終えた、'no'＝渡していない、'maybe'＝渡せたか分からない
  async function give(pairId, id) {
    const link = best(keyOf.get(pairId)); if (!link || !SAFE_ID.test(id)) return 'no';
    let env; try { env = JSON.parse(await readFile(join(pairPaths(pairId).outbox, `${id}.env.json`), 'utf8')); } catch { return 'no'; }
    const data = line({ put: env }); if (data.length > MAX_LINE || link.socket.destroyed) return 'no';
    return new Promise((resolve) => {
      const done = (v) => { clearTimeout(slow); clearTimeout(end); link.waiting.delete(id); if (v === 'ok') link.stalled = false; resolve(v); };
      const slow = setTimeout(() => { link.stalled = true; }, STALL_MS);
      const end = setTimeout(() => { done('maybe'); link.socket.destroy(); }, ACK_MS);
      link.waiting.set(id, done); link.socket.write(data);
    });
  }

  function dial(hex) {
    const t = tries.get(hex) || { n: 0, at: 0 }; if (t.busy || Date.now() < t.at) return;
    t.busy = true; tries.set(hex, t);
    const s = dht.connect(Buffer.from(hex, 'hex'), { keyPair });
    let open = false;
    s.on('error', () => {});
    s.on('open', () => { open = true; attach(s, hex); });
    s.on('close', () => { if (!open) { t.busy = false; t.at = Date.now() + RETRY_MS[Math.min(t.n++, RETRY_MS.length - 1)]; } });
  }
  const dialAll = () => { for (const hex of byKey.keys()) if (!links.get(hex)?.size) dial(hex); };

  const server = dht.createServer({ firewall: async (pub) => {       // true＝断る
    const hex = Buffer.from(pub).toString('hex');
    if (!byKey.has(hex) && Date.now() - readAt > 2_000) await refresh();
    return !byKey.has(hex);
  } }, (s) => { s.on('error', () => {}); const hex = Buffer.from(s.remotePublicKey).toString('hex');
    if (byKey.has(hex)) attach(s, hex); else s.destroy(); });

  // 同じ Mac の画面・MCP からの頼みごとを受ける口
  await mkdir(directDir(), { recursive: true, mode: 0o700 });
  await unlink(sockPath()).catch(() => {});
  const door = createServer((c) => {
    let pair = null; c.on('error', () => {});
    readLines(c, 4096, async (m) => {
      const say = (v) => { if (!c.destroyed) c.write(line(v)); };
      if (pair === null) {
        pair = safePairId(m.pair) ? m.pair : '';
        if (pair && !keyOf.has(pair) && Date.now() - readAt > 2_000) await refresh().catch(() => {});
        return say({ live: !!best(keyOf.get(pair)) });
      }
      if (typeof m.give === 'string') say({ id: m.give, result: await give(pair, m.give).catch(() => 'maybe') });
    }, () => c.destroy());
  });
  door.on('error', (e) => log(`direct: ${e.message}`));
  door.listen(sockPath());

  await refresh();
  server.listen(keyPair).catch((e) => log(`direct: ${e.message}`));   // 名簿に入れなくても、つなぐ側としては試し続ける
  dialAll();

  let last = Date.now(), savedAt = Date.now() - 9 * 60_000;
  const timer = setInterval(async () => {
    const gap = Date.now() - last; last = Date.now();
    if (gap > WAKE_GAP_MS) {                    // 寝ている間に切れた接続は、切れたと気づくまで時間がかかるので捨てる
      for (const set of [...links.values()]) for (const l of [...set]) l.socket.destroy();
      for (const t of tries.values()) { t.n = 0; t.at = 0; }
      onWake();
    }
    try {
      await refresh();
      dialAll();
      if (Date.now() - savedAt > 10 * 60_000) { savedAt = Date.now(); const a = dht.toArray({ limit: 50 }); if (a.length && !own.length) await writeJson(nodesFile(), a); }
    } catch (e) { log(`direct: ${e.message}`); }
  }, TICK_MS);
  return { stop: async () => { clearInterval(timer); door.close(); await dht.destroy({ force: true }); } };
}
