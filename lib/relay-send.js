// 手紙の投函と取り消し（outbox → 中継）。
import { mkdir, copyFile, rename, unlink, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pairPaths } from './paths.js';
import { listBox, readJson, writeJson, readPeer } from './store.js';
import { sha256Hex } from './crypto.js';
import { withFileLock } from './filelock.js';
import { relayPost, waitLanes, peerRelayUrls } from './relays.js';
import { relayResting } from './relay-health.js';
import { mailbox } from './relay.js';
import { openDirect, DIRECT } from './direct-send.js';

// この縁の送り先（相手の中継を知っていればそこ、知らなければ自分の中継の全部）。
async function sendUrls(pairId) { let peer = null; try { peer = await readPeer(pairId); } catch {} return peerRelayUrls(peer); }

const TTL_MS = 7 * 24 * 60 * 60 * 1000;   // 中継の保持期限。これを過ぎた再送は打ち切る

// 封筒ごとの控え。
//  .relays.json＝置けた中継。取り消しはここに書かれた中継に送る。
//  .maybe.json ＝置けたか分からない中継（送った後に返事が途切れた・送っている最中）。取り消しの時、
//  ここが残っていれば「取り消せた」とは言わない（消したつもりの手紙が相手に届くのを、消せたと伝えないため）。
const sidePath = (outbox, id, kind) => join(outbox, `${id}.${kind}.json`);
async function readSide(outbox, id) {
  const get = async (k) => { try { const a = await readJson(sidePath(outbox, id, k)); return Array.isArray(a) ? a : null; } catch { return null; } };
  return { placed: await get('relays'), maybe: (await get('maybe')) || [] };
}
export const placedRelays = async (pairId, envelopeId) => (await readSide(pairPaths(pairId).outbox, envelopeId)).placed;
export const uncertainRelays = async (pairId, envelopeId) => (await readSide(pairPaths(pairId).outbox, envelopeId)).maybe;
// 中継は並列に動くので、控えの書き換えは封筒ごとのロックの中で。返り値は書き換えた後の控え。
const editSide = (outbox, id, { placed, maybe, clear }) => withFileLock(join(outbox, `${id}.side.lock`), async () => {
  const s = await readSide(outbox, id);
  if (placed && !(s.placed || []).includes(placed)) { s.placed = [...(s.placed || []), placed]; await writeJson(sidePath(outbox, id, 'relays'), s.placed); }
  const m = s.maybe.filter((u) => u !== placed && u !== clear);
  if (maybe && !m.includes(maybe)) m.push(maybe);
  if (m.length !== s.maybe.length) { if (m.length) await writeJson(sidePath(outbox, id, 'maybe'), m); else await unlink(sidePath(outbox, id, 'maybe')).catch(() => {}); }
  return { placed: s.placed || [], maybe: m };
});
const exists = (f) => stat(f).then(() => true, () => false);
const idOfFile = (f) => f.slice(0, -'.env.json'.length);
// 同じ縁の封筒を同じ中継へ送るのは、一度に1つ（画面・常駐・MCP の間でも）。中継ごとに分けるので、
// 止まっている中継を待つ処理が、ほかの中継への投函を止めない。
const laneLock = (outbox, url) => join(outbox, `.lane-${sha256Hex(url).slice(0, 12)}.lock`);
const ASK_MS = 5_000, LANE_WORK_MS = 60_000, LANE_STALE_MS = 5 * 60_000;

// 1つの中継に、まだ置いていない封筒を順に置く。中継が答えない・いっぱいの時はそこでやめる
// （残りの封筒でも同じだけ待つことになるため）。残りは outbox に残り、次の投函で続きから。
async function pushLane({ outbox, url, urls, files, to, quick, settled }) {
  if (await relayResting(url, { quick })) return;
  const todo = [];
  for (const f of files) {
    if (((await readSide(outbox, idOfFile(f))).placed || []).includes(url)) continue;
    try { todo.push({ f, size: (await stat(join(outbox, f))).size }); } catch { settled.add(f); }
  }
  if (!todo.length) return;
  todo.sort((a, b) => a.size - b.size);                  // 小さい手紙から（大きな荷物が後ろの手紙を待たせない）
  await withFileLock(laneLock(outbox, url), async () => {
    if (await relayResting(url, { quick })) return;      // 順番を待つ間に、前の処理が時間切れになっていた
    const until = Date.now() + LANE_WORK_MS;
    for (const { f } of todo) {
      if (Date.now() > until) return;
      const src = join(outbox, f), id = idOfFile(f);
      let env; try { env = await readJson(src); } catch (e) { if (e.code === 'ENOENT') settled.add(f); continue; }   // 待つ間に送り終えた・取り消した
      if (((await readSide(outbox, id)).placed || []).includes(url)) { settled.add(f); continue; }
      // 先に「置けたか分からない」と書いてから、取り消されていないかを見る。取り消す側は先に outbox から
      // 外してから控えを読むので、どちらかが必ず相手に気づく。
      await editSide(outbox, id, { maybe: url });
      if (!(await exists(src))) { await editSide(outbox, id, { clear: url }); settled.add(f); continue; }
      try { await relayPost(url, '/put', { to_routing_id: to, envelope: env }); } catch (e) {
        if (!e.reached || (e.status && e.status < 500)) await editSide(outbox, id, { clear: url });   // 届いていない・断られた
        if (e.network || e.status >= 500 || e.status === 429) return;
        continue;                                        // この封筒だけの断り（大きすぎる等）
      }
      const side = await editSide(outbox, id, { placed: url });
      settled.add(f);
      if (urls.every((u) => side.placed.includes(u))) await rename(src, src + '.pushed').catch(() => {});
    }
  }, { waitMs: 20_000, staleMs: LANE_STALE_MS, busy: 'relay lane busy' });
}

// 相手とつながっていれば、中継に置かずに直接渡す。渡せた封筒は .pushed に退避する。返り値は渡せた数。
// もうどこかの中継に置けている封筒は、相手がそこから受け取るので渡さない。控えの付け方は pushLane と同じ順番。
async function pushDirect({ pairId, outbox, files, quick }) {
  const todo = [];
  for (const f of files) if (!((await readSide(outbox, idOfFile(f))).placed || []).length) todo.push(f);
  if (!todo.length) return 0;
  const d = await openDirect(pairId, { quick }); if (!d) return 0;
  let n = 0;
  try {
    await withFileLock(laneLock(outbox, DIRECT), async () => {
      for (const f of todo) {
        const src = join(outbox, f), id = idOfFile(f);
        if (!(await exists(src))) continue;
        await editSide(outbox, id, { maybe: DIRECT });
        const r = (await exists(src)) ? await d.give(id) : 'no';
        if (r === 'no') await editSide(outbox, id, { clear: DIRECT });
        if (r !== 'ok') { if (await exists(src)) return; continue; }     // 渡せない接続に、残りの封筒を待たせない
        await editSide(outbox, id, { placed: DIRECT });
        await rename(src, src + '.pushed').catch(() => {}); n++;
      }
    }, { waitMs: quick ? 1_500 : 20_000, staleMs: LANE_STALE_MS, busy: 'direct lane busy' });
  } catch {} finally { d.close(); }                      // 直接渡せなくても、中継に置く処理へ進む
  return n;
}

// outbox の封筒を届ける。まず直接渡し、残りを全部の中継へ並列に投函する。1つでも置けたらその封筒は送信成功。
// 全部に置けたら .pushed に退避。置けなかった中継の分は outbox に残り、常駐が後で投函し直す。
// どの中継にも置けなかった封筒があれば投げる（呼び出し側の「送信失敗」表示は従来どおり）。
// quick＝人やAIが返事を待っている時。どこかに置けたら、残りの中継は少しだけ待って戻る（残りは裏で続く）。
export async function pushToRelay({ pairId, relayDir, peerDeviceId, quick = false }) {
  const { outbox } = pairPaths(pairId);
  let files = await listBox(outbox, '.env.json');
  if (!files.length) return 0;
  const direct = await pushDirect({ pairId, outbox, files, quick });
  if (direct) { files = await listBox(outbox, '.env.json'); if (!files.length) return direct; }
  const urls = await sendUrls(pairId);
  if (!urls.length) {
    const box = mailbox(relayDir, pairId, peerDeviceId);
    await mkdir(box, { recursive: true });
    for (const f of files) {
      await copyFile(join(outbox, f), join(box, f));
      await rename(join(outbox, f), join(outbox, f + '.pushed')).catch(() => {});
    }
    return direct + files.length;
  }
  const had = new Set(), settled = new Set();            // 前から置けていた／どこかに置けた・もう outbox に無い
  for (const f of files) if (((await readSide(outbox, idOfFile(f))).placed || []).length) { had.add(f); settled.add(f); }
  await waitLanes(urls.map((url) => pushLane({ outbox, url, urls, files, to: peerDeviceId, quick, settled })),
    { quick, enough: () => files.every((f) => settled.has(f)) });
  let n = direct, failed = 0;
  for (const f of files) {
    const src = join(outbox, f), placed = (await readSide(outbox, idOfFile(f))).placed || [];
    if (!placed.length) { if (await exists(src)) failed++; continue; }
    if (!had.has(f)) n++;
    let old = false; try { old = Date.now() - (await stat(src)).mtimeMs > TTL_MS; } catch { continue; }
    if (old || urls.every((u) => placed.includes(u))) await rename(src, src + '.pushed').catch(() => {});
  }
  if (failed) throw new Error(`relay put failed (${failed})`);
  return n;
}

// 送信取り消し：置けた中継の全部に、差出人の署名付き要求で取り除くよう頼む。全部で消えた時だけ removed。
// 取り消せるのは配達前（相手がpullする前）だけ。控えの無い古い封筒は最初の中継にだけ置いたものとして扱う。
// 置けたか分からない中継は、送っている最中なら終わりを待ってから確かめる。そこで消えなければ removed にしない。
export async function unsendFromRelay({ pairId, relayDir, peerDeviceId, claim }) {
  const urls = await sendUrls(pairId);
  if (urls.length) {
    const { outbox } = pairPaths(pairId), id = claim.envelope_id;
    // 人が返事を待っているので、答えない中継は ASK_MS で見切って「消せたとは言えない」にする
    const ask = (url) => url === DIRECT ? false : Promise.race([   // 直接渡した封筒は相手の手元にある＝消せない
      relayPost(url, '/unsend', { to_routing_id: peerDeviceId, claim }).then((r) => !!r.removed, () => false),
      new Promise((r) => setTimeout(r, ASK_MS, false).unref())]);
    const settle = async (url) => {
      const now = await withFileLock(laneLock(outbox, url), () => readSide(outbox, id), { waitMs: 3_000, staleMs: LANE_STALE_MS }).catch(() => null);
      if (now && !(now.placed || []).includes(url) && !now.maybe.includes(url)) return true;   // 届いていなかった
      return ask(url);
    };
    const { placed, maybe } = await readSide(outbox, id);
    const at = placed || (maybe.length ? [] : urls.slice(0, 1));
    const gone = await Promise.all([...at.map(ask), ...maybe.filter((u) => !at.includes(u)).map(settle)]);
    return { removed: gone.length > 0 && gone.every(Boolean) };
  }
  const f = join(mailbox(relayDir, pairId, peerDeviceId), `${claim.envelope_id}.env.json`);
  try { await unlink(f); return { removed: true }; } catch { return { removed: false }; }
}
