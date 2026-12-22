// 中継を並列に持つ（Nostr型）。送る側は同じ封筒を全部の中継に置き、受ける側は全部から取る。
// どれか1つ生きていれば届く。封筒は署名・E2E 済みで、重複は envelope_id で手元が捨てるので、
// 中継どうしの合意は要らない（2026-10-29。縁ごとの振り分けは採らない＝1つ落ちると止まるため）。
//
// 住所の一覧 = MM_RELAY_URL（従来どおり。空白・カンマ区切りで複数も可）＋ <BUMP_HOME>/relays.txt（1行1つ）。
// ファイルは毎回読むので、MCP や launchd を登録し直さなくても中継を足せる。
// カーソルは中継ごと。従来の1中継時代のカーソルは、最初の中継の分として引き継ぐ。

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, identityPath } from './paths.js';
import { makeGetClaim } from './crypto.js';
import { warn } from './log.js';
import { readJson, updateJson } from './store.js';
import { relayRequest } from './relay-http.js';
import { noteRelay, relayResting } from './relay-health.js';

export const relaysFile = () => join(root(), 'relays.txt');
export const normUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
export const okUrl = (u) => /^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(u);

export function relayUrls() {
  const env = String(process.env.MM_RELAY_URL || '').split(/[\s,]+/);
  let file = [];
  try { file = readFileSync(relaysFile(), 'utf8').split('\n').map((s) => s.replace(/#.*/, '')); } catch {}
  const out = [];
  for (const u of [...env, ...file].map(normUrl)) if (okUrl(u) && !out.includes(u)) out.push(u);
  return out;
}

// 招待リンクと申し込みに載せる、自分が受け取っている中継の住所。相手はこれを自分宛ての送り先として覚える
// （招いた側と開いた側の中継が違い、申し込みが届かなかった 2026-12-16）。
// 外から届かない住所（http・ループバック・LAN）は載せない。手元の中継を 127.0.0.1 で読んでいる人は、
// 外向けの住所を <BUMP_HOME>/relay-public.txt に1行ずつ書いておく。
export const MAX_SHARED_RELAYS = 3;
const publicFile = () => join(root(), 'relay-public.txt');
export function sharableUrl(u) {
  let h; try { const x = new URL(u); if (x.protocol !== 'https:') return false; h = x.hostname; } catch { return false; }
  return !/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$)/i.test(h);
}
export function sharedRelays() {
  let pub = [];
  try { pub = readFileSync(publicFile(), 'utf8').split('\n').map((s) => s.replace(/#.*/, '')); } catch {}
  const out = [];
  for (const u of [...pub.map(normUrl), ...relayUrls()]) if (okUrl(u) && sharableUrl(u) && !out.includes(u)) out.push(u);
  return out.slice(0, MAX_SHARED_RELAYS);
}

// 1回のやり取り。待たされて失敗した中継は relay-health.js に控え、しばらく飛ばす。
async function relayCall(url, path, opt) {
  let r;
  try { r = await relayRequest(url + path, opt); } catch (e) { await noteRelay(url, e); throw e; }
  await noteRelay(url, null);
  // 断られた時は status を付けて投げる（reached の扱いは relay.js の pushLane）
  if (r.status < 200 || r.status > 299) throw Object.assign(new Error(`relay ${path.slice(1).split('?')[0]} ${r.status}`), { status: r.status, reached: true });
  return r.text;
}
export async function relayPost(url, path, body) {
  const text = await relayCall(url, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try { return JSON.parse(text) || {}; } catch { return {}; }
}

// 中継ごとの処理（lanes）を並列に待つ。quick＝人やAIが返事を待っている時：
// 用が足りたら（enough）、残りの中継は少しだけ待って切り上げる。全体でも MAX で切り上げる。
const QUICK_GRACE_MS = 1_000, QUICK_MAX_MS = 6_000;
export async function waitLanes(lanes, { quick = false, enough = () => false } = {}) {
  let over = false;
  const all = Promise.allSettled(lanes).then(() => { over = true; });
  if (!quick) return all;
  const t0 = Date.now(); let since = 0;
  while (!over) {
    if (enough()) { since ||= Date.now(); if (Date.now() - since >= QUICK_GRACE_MS) return; }
    if (Date.now() - t0 >= QUICK_MAX_MS) return;
    await Promise.race([all, new Promise((r) => setTimeout(r, 25))]);
  }
}

// 受信箱を読む。自分の鍵で署名した要求を添えて、持ち主だと示す（全部の中継に同じく付ける）。
// 鍵が読めない・宛先が自分でない時は署名なしで頼む（中継が署名必須になるまでの移行期間はそれで通る）。
let identityCache;
async function relayGet(url, myDeviceId, after) {
  const headers = {};
  try {
    identityCache ||= await readJson(identityPath());
    if (identityCache.device_id === myDeviceId)
      headers['x-bump-auth'] = Buffer.from(JSON.stringify(makeGetClaim(identityCache, new Date().toISOString()))).toString('base64');
  } catch {}
  return JSON.parse(await relayCall(url, `/get?routing_id=${encodeURIComponent(myDeviceId)}&after=${after}`, { headers }));
}

// 中継ごとのカーソル。cursorFile = { [url]: n }。まだ無ければ、最初の中継に限って旧カーソル（legacy）を引き継ぐ。
async function readCursor(cursorFile, url, primary, legacy) {
  let m = null; try { m = await readJson(cursorFile); } catch {}
  if (m && typeof m[url] === 'number') return m[url];
  if (!m && url === primary && legacy) { try { return (await legacy()) || 0; } catch {} }
  return 0;
}
const writeCursor = (cursorFile, url, n) => updateJson(cursorFile, {}, (m) => ({ ...m, [url]: n }));

// 全部の中継から自分宛を並列に取り、封筒ごとに onItem(envelope, url, item) を呼ぶ。中継ごとに続きから読む。
// 1つの中継の分を置き終えるたびに onBatch() を呼び、そのあとでカーソルを進める（止まっている別の中継を
// 待たずに、届いた手紙を開けるように）。onItem・onBatch は中継をまたいで1つずつ動く。
// 1つでも読めれば成功。全部だめなら最後の失敗を投げる（呼び出し側は今までどおり握る）。
export async function eachRelayBox({ myDeviceId, cursorFile, legacy, onItem, onBatch, quick = false }) {
  const urls = relayUrls();
  let ok = 0, lastErr = null, closed = false, chain = Promise.resolve();
  const oneByOne = (fn) => { const r = chain.then(fn); chain = r.catch(() => {}); return r; };
  const lane = async (url) => {
    try {
      if (await relayResting(url, { quick })) throw new Error(`relay not responding, skipped for now: ${url}`);
      const cursor = await readCursor(cursorFile, url, urls[0], legacy);
      let { items, cursor: next, max } = await relayGet(url, myDeviceId, cursor);
      // 中継の受信箱が巻き戻ったとき（TTLで空になり番号が振り直された等）、こちらのカーソルだけが
      // 先にいて、空の応答を受け取り続け配達が黙って止まる（2026-08-12 実発生＝Y.K.報告）。中継ごとに見る。
      if (typeof max === 'number' && cursor > max) {
        warn('中継の受信箱が巻き戻っていました。取り直します', new Error(`${url}: cursor ${cursor} > relay max ${max}`));
        ({ items, cursor: next, max } = await relayGet(url, myDeviceId, 0));
      }
      await oneByOne(async () => {
        if (closed) return;                              // 切り上げた後に届いた分は置かない（カーソルも進めない）
        for (const it of items || []) await onItem(it && it.envelope, url, it || {});
        if (onBatch) await onBatch(url);
        if (typeof next === 'number') await writeCursor(cursorFile, url, next);
        ok++;
      });
    } catch (e) { lastErr = e; }
  };
  await waitLanes(urls.map(lane), { quick, enough: () => ok > 0 });
  closed = true; await chain;                            // 置いている途中のものは最後まで
  if (!ok && urls.length) throw lastErr || new Error('relay did not answer in time');
  return ok;
}

// relays.txt の編集（bump relays add|remove）。MM_RELAY_URL 由来の住所はファイルからは外せない（launch.sh 側で管理）。
export async function editRelays(op, url) {
  const { readFile, writeFile, mkdir } = await import('node:fs/promises');
  await mkdir(root(), { recursive: true });   // 入れたばかりで ~/.bump がまだ無くても書ける
  const u = normUrl(url);
  if (!okUrl(u)) throw new Error(`not a relay URL: ${url}`);
  let lines = []; try { lines = (await readFile(relaysFile(), 'utf8')).split('\n').map(normUrl).filter(Boolean); } catch {}
  if (op === 'add' && !lines.includes(u)) lines.push(u);
  if (op === 'remove') lines = lines.filter((x) => x !== u);
  await writeFile(relaysFile(), lines.length ? lines.join('\n') + '\n' : '', 'utf8');
  return relayUrls();
}

// 相手が「ここで受け取る」と言った中継（招待リンク・申し込みに載っていたもの）を、相手ごとに覚える形に整える。
// 外から届く https だけ・最大3つ。自分の中継の一覧（relays.txt）には足さない。
export function cleanRelays(urls) {
  if (!Array.isArray(urls)) return [];
  const out = [];
  for (const raw of urls.slice(0, MAX_SHARED_RELAYS)) { const u = normUrl(raw); if (okUrl(u) && sharableUrl(u) && !out.includes(u)) out.push(u); }
  return out;
}
// その相手への送り先。相手の中継を知っていればそこだけに置く（ほかの相手宛ての手紙を、知らない中継に置かない）。
// 知らなければ従来どおり自分の中継の全部に置く。受け取りは常に自分の中継だけ（他人の中継へ受信の署名を渡さない）。
export function peerRelayUrls(peer) {
  const own = cleanRelays(peer && peer.relays);
  return own.length ? own : relayUrls();
}
