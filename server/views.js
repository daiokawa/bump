// 配線盤のデータ層＝ペアごとのサイドカー保存（seen/screen/triage/opened/inquiry）と
// 画面用JSONビュー（state/pair/inbox/letter/sent）。web.js から分離（2026-07-20 リファクタ③）。
// HTTPやプロセスのことは知らない。web.js（ルータ）が呼ぶだけの純データモジュール。

import { appVersion } from '../lib/version.js';
import { readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { identityPath, pairPaths } from '../lib/paths.js';
import { listPairs, readPeer, readJson, writeJson, updateJson } from '../lib/store.js';
import { pairSafetyNumber, confirmedBy } from '../lib/pairing.js';
import { sendReceipt, receiptsEnabled, readSentStatus, CONTROL_TYPES } from '../lib/exchange.js';
const isControl = (m) => CONTROL_TYPES.includes(m.type); // 受領・プロフィール等＝人間の一覧に出さない
import { receiveConnectRequests } from '../lib/connect.js';
import { autoApprovePending } from '../lib/approve.js';
import { pushToRelay } from '../lib/relay.js';
import { pullInbox } from '../lib/intake.js';
import { readOpened, markOpened, readTriage, readHanded, readScreen, markScreen } from '../lib/marks.js';
export { markTriage, clearTriage, markHanded } from '../lib/marks.js';
import { replyOf } from '../lib/reply.js';
import { screen, skipScreen, dueForScreen, failedEntry, screenState } from '../lib/guard.js';
import { warn } from '../lib/log.js';
import { hasRoom, humanBytes, freeBytes } from '../lib/disk.js';
import { t, tf } from '../lib/i18n.js';

const RELAY = process.env.MM_RELAY || '/tmp/mm-demo/relay';
const now = () => new Date().toISOString();

export async function identity() { return readJson(identityPath()); }

// --- 手元だけの小さな真実たち（サイドカー） --------------------------------
// 既読の定義は opened.json に一本化（2026-07-20・voicecode指摘）。「本文を開いた」が唯一の既読。
// 旧 seen.json は廃止（ディスクに残っていても読まない）。

// suspicious判定はサイドカー screen.json に置く（署名済みmessageは汚さない）。
const screenInFlight = new Set();
// 未点検の相手メッセージを手元AIでメタ点検（fire-and-forget、応答はブロックしない）。
async function screenPair(pairId, peerDeviceId) {
  const sc = await readScreen(pairId);
  const msgs = await messagesOf(pairId);
  for (const m of msgs) {
    if (m.from !== peerDeviceId || !dueForScreen(sc[m.id]) || skipScreen(m)) continue;
    const key = pairId + ':' + m.id;
    if (screenInFlight.has(key)) continue;
    screenInFlight.add(key);
    screen({ body: m.body }).then(async (v) => {
      await markScreen(pairId, { [m.id]: (cur) => (v.checked ? { flag: v.flag, reason: v.reason } : failedEntry(cur)) });
    }).catch((e) => {
      // 縁が消えた後の書き込み失敗(ENOENT)は正常なので警告に出さない
      // （正常なノイズで本当の異常が埋もれるのを防ぐ）。それ以外は記録する。
      if (e && e.code !== 'ENOENT') warn(tf('screening ({pair})', { pair: pairId }), e);
    }).finally(() => screenInFlight.delete(key)); // 失敗してもサーバは落とさない
  }
}

// triage（どの着信を Apply/Decline したか）・渡した先・開いた印の読み書きは lib/marks.js（MCP の道具と共用）。
// 「まだ／済」の2状態（2026-11-28）。済＝AIに渡した・確認した・断った。開いただけでは済にしない。
// この形に変える前に開いていた手紙まで「まだ」に戻ると、見張りの報告などが一度に溢れるので、
// 切り替えた時（初回）に開いてあった手紙の番号を控え、それらは済として扱う。元の帳簿は書き換えない。
let twoState = null;
async function twoStateDone() {
  if (twoState) return twoState;
  const p = join(dirname(identityPath()), 'two-state-since.json');
  try { const j = await readJson(p); twoState = { at: j.at, done: j.done || {} }; }
  catch {
    const done = {};
    for (const id of await listPairs()) { const o = await readOpened(id); if (o.size) done[id] = [...o]; }
    twoState = { at: new Date().toISOString(), done }; await writeJson(p, twoState);
  }
  for (const k of Object.keys(twoState.done)) if (!(twoState.done[k] instanceof Set)) twoState.done[k] = new Set(twoState.done[k]);
  return twoState;
}
const doneBefore = (ts, pairId, id) => !!(ts.done[pairId] && ts.done[pairId].has(id));
// 照会ログ＝別経路で本人に連絡しに行った「行為の記録」。{ [msgId]: [{ch,at,note}] }。
// 「確認済み」という状態は持たない（本人性は保証しない）。過去の行為だけを残す。
function inquiryPath(pairId) { return join(pairPaths(pairId).base, 'inquiry.json'); }
async function readInquiry(pairId) { try { return await readJson(inquiryPath(pairId)); } catch { return {}; } }
export async function addInquiry(pairId, msgId, entry) {
  const all = await updateJson(inquiryPath(pairId), {}, (m) => ({ ...m, [msgId]: [...(m[msgId] || []), entry] }));
  return all[msgId];
}

// --- 共有の小道具 -----------------------------------------------------------
// 連絡経路（本人確認で開くツール）＝ [{key,label,value}]。相手が自分の設定で宣言し、署名つきで届く。
// 開くURLの妥当性のみ検証（本人性は保証しない）。壊れた値は落とす。
export function sanitizeChannels(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 12).map((c) => ({
    key: String(c.key || 'other').slice(0, 20).replace(/[^a-z0-9_-]/gi, ''),
    label: String(c.label || '').slice(0, 30),
    value: String(c.value || '').slice(0, 300),
  })).filter((c) => c.value);
}
// 開いてよいURLスキーム（アプリ前面化用）。file:等は拒否。
export const OPEN_SCHEMES = ['http', 'https', 'mailto', 'tel', 'sms', 'line', 'tg', 'slack', 'msteams', 'zoommtg', 'fb-messenger'];

// 相手の承認待ち（こちらが申し込んだが、相手からまだ何も届いていない）。合言葉は画面に出さない。
const awaitingOf = (peer) => (peer.awaiting ? { since: peer.awaiting.since, sent: !!peer.awaiting.sent, resent_at: peer.awaiting.resent_at || null } : null);
export { carryLocalPeer } from '../lib/pairing.js';   // 手元だけの設定の引き継ぎ（承認の処理と共用）
// 表示名。alias(手元の呼び名)があれば最優先でそのまま。無ければ 名前/縁名 に、
// 人間なら「さん」を付ける。AI/タブ(peer.ai=true 例:codex)には付けない。
export function contactLabel(pairId, name, alias, ai) { const al = String(alias || '').trim(); if (al) return al; const base = String(name || '').trim() || pairId; return ai ? base : tf('{name}', { name: base }); }

// --- メッセージの読み出し ---------------------------------------------------
// 自分のエンドが持つ履歴（自分発＋受信済）。分散＝各エンドが自分の分だけ持つ。
async function messagesOf(pairId) {
  const dir = pairPaths(pairId).messages;
  let files = [];
  try { files = (await readdir(dir)).filter((f) => f.endsWith('.msg.json')); } catch {}
  const out = [];
  for (const f of files) { try { out.push(await readJson(join(dir, f))); } catch {} }
  return out.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

// relayから取り込む（新着反映）。必ず裏で行い、画面への返事は待たせない：画面の口は手元にあるものを
// そのまま返し、新しく届いた分は次の読み直し（画面は3秒ごと）で出る。中継が1つ止まると、返事が10秒を
// 超えて画面が開けなくなっていた（2026-12-22）。
// 中継へ行くのは常駐と同じ60秒に1回まで（1.5秒だった頃は画面を開いたままの端末が1秒に1回中継を
// 叩いていた 2026-10-26）。開いた時・タブに戻った時だけ freshPull() で間隔を待たずに取りに行く。
export const PULL_INTERVAL_MS = 60_000;
// 裏の仕事を1つずつ・間隔をあけて動かす。動いている間に fresh() が来たら、終わってからもう一度動かす。
function background(scope, work) {
  let running = false, doneAt = 0, again = false;
  const kick = () => {
    if (running || Date.now() - doneAt < PULL_INTERVAL_MS) return;
    running = true; again = false;
    work().catch((e) => warn(scope(), e)).finally(() => { running = false; doneAt = again ? 0 : Date.now(); if (again) kick(); });
  };
  return { kick, fresh: () => { doneAt = 0; again = running; } };
}
const letters = background(() => t('receive'), async () => {
  // 空きが無いときは取り込まない。relayに残るので手紙は失われず、空けてから受け取れる。
  if (!(await hasRoom())) throw new Error(tf('receiving paused: low disk space ({free} left)', { free: humanBytes(await freeBytes()) }));
  const me = await identity();
  // 復号・検証の失敗は縁ごとに警告に残す（届かないのに画面が正常に見える、を防ぐ）
  const r = await pullInbox({ identity: me, relayDir: RELAY, now, onError: (id, e) => warn(id ? tf('receive ({pair})', { pair: id }) : t('receive'), e) });
  if (r.requests) await autoApprovePending({ identity: me, relayDir: RELAY, now });   // 合言葉が合えば自動でつなぐ
});
// 接続リクエストの取り込みと自動承認（/api/pending から）。
const requests = background(() => t('receiving connect requests'), async () => {
  const me = await identity();
  await receiveConnectRequests({ myDeviceId: me.device_id, relayDir: RELAY, now });
  await autoApprovePending({ identity: me, relayDir: RELAY, now });
});
export const pullRequestsSoon = () => requests.kick();
export function freshPull() { letters.fresh(); requests.fresh(); }

// --- 画面用JSONビュー -------------------------------------------------------
export async function stateJson() {
  letters.kick();
  const me = await identity();
  const pairs = [];
  for (const id of await listPairs()) {
    // 壊れた縁が1件あっても画面全体を落とさない（device_idを欠く peer.json で500になった
    // 2026-08-16の検証）。読めない・形が違うものは黙って飛ばす。
    let peer; try { peer = await readPeer(id); } catch { continue; }
    if (!peer || typeof peer.device_id !== 'string' || peer.device_id.length < 8) continue;
    const opened = await readOpened(id);
    const msgs = await messagesOf(id);
    screenPair(id, peer.device_id); // fire-and-forget メタ点検
    const sc = await readScreen(id);
    const tri = await readTriage(id), ts2 = await twoStateDone();
    // unread＝開いていない手紙（voice-code などがこの意味で読むので変えない）。
    // todo＝まだ（渡す・確認した・断るのどれもしていない。着信一覧の「まだ」と同じ数え方）。
    const theirs = msgs.filter((m) => m.from === peer.device_id && !isControl(m));
    const unread = theirs.filter((m) => !opened.has(m.id)).length;
    const todo = theirs.filter((m) => !tri[m.id] && !doneBefore(ts2, id, m.id)).length;
    const last = msgs.length ? msgs[msgs.length - 1].created_at : null;
    const flagged = msgs.some((m) => m.from === peer.device_id && sc[m.id] && sc[m.id].flag);
    pairs.push({ id, name: peer.name || '', alias: peer.alias || '', icon: peer.icon || '', avatar: peer.avatar || '', banner: peer.banner || '', label: contactLabel(id, peer.name, peer.alias, peer.ai),
      device: peer.device_id.slice(0, 8), verified: !!peer.verified, confirmed: confirmedBy(peer),
      awaiting: awaitingOf(peer), auto: peer.auto_connected || null,
      unread, todo, lastActivity: last, flagged, category: peer.category === 'report' ? 'report' : 'person' });
  }
  return { me: { device_id: me.device_id }, pairs };
}

// opt.limit / opt.before でサーバ側ページング（before=そのidより古い側を返す・最新から遡る用）。
export async function pairJson(id, opt = {}) {
  letters.kick();
  const me = await identity();
  const peer = await readPeer(id);
  const sn = pairSafetyNumber({ pairId: id, identity: me, peer });
  const all = (await messagesOf(id)).filter((m) => !isControl(m)); // 履歴＝人間の手紙だけ
  screenPair(id, peer.device_id);
  const sc = await readScreen(id);
  let list = all;
  if (opt.before) { const i = all.findIndex((m) => m.id === opt.before); if (i >= 0) list = all.slice(0, i); }
  const limit = Math.min(Number(opt.limit) || 0, 200);
  const first = limit && list.length > limit ? list.length - limit : 0;
  if (limit) list = list.slice(first);
  const hasMore = list.length > 0 ? all.findIndex((m) => m.id === list[0].id) > 0 : false;
  return {
    id, verified: !!peer.verified, confirmed: confirmedBy(peer), device: peer.device_id.slice(0, 12),
    awaiting: awaitingOf(peer), auto: peer.auto_connected || null,
    name: peer.name || '', alias: peer.alias || '', label: contactLabel(id, peer.name, peer.alias, peer.ai),
    avatar: peer.avatar || '', banner: peer.banner || '', links: peer.links || '', channels: sanitizeChannels(peer.channels),
    safety: sn.display, category: peer.category === 'report' ? 'report' : 'person',
    version: peer.app_version || '', version_at: peer.app_version_at || '', my_version: await appVersion(),
    total: all.length, hasMore,
    messages: list.map((m) => ({ id: m.id, mine: m.from === me.device_id, body: m.body,
      at: m.created_at, suspicious: sc[m.id] || null, ...(m.from === me.device_id ? {} : { screen: screenState(sc[m.id]) }), reply: replyOf(m, all) })),
  };
}

// 着信＝人間の裁定待ち＋裁定済み（相手発・受領でない）。本文は含めない（クリックで別途）。
export async function inboxJson() {
  letters.kick();
  const me = await identity();
  const items = [];
  for (const id of await listPairs()) {
    // 壊れた縁が1件あっても画面全体を落とさない（device_idを欠く peer.json で500になった
    // 2026-08-16の検証）。読めない・形が違うものは黙って飛ばす。
    let peer; try { peer = await readPeer(id); } catch { continue; }
    if (!peer || typeof peer.device_id !== 'string' || peer.device_id.length < 8) continue;
    screenPair(id, peer.device_id);
    const sc = await readScreen(id);
    const tri = await readTriage(id);
    const op = await readOpened(id);
    const handed = await readHanded(id);
    const ts2 = await twoStateDone();
    const category = peer.category === 'report' ? 'report' : 'person';
    for (const m of await messagesOf(id)) {
      if (m.from !== peer.device_id || isControl(m)) continue; // 手当て済み(applied/declined/done)も一覧に残す
      const triage = tri[m.id] || '';
      items.push({ pair: id, id: m.id, at: m.created_at, label: contactLabel(id, peer.name, peer.alias, peer.ai), icon: peer.icon || '', avatar: peer.avatar || '',
        unread: !op.has(m.id), // 開いていない
        triage, // ''｜'applied'｜'declined'｜'done'（手当ての結果）
        done: !!triage || doneBefore(ts2, id, m.id), // 済（バッジに数えない）
        handed_to: handed[m.id] || '', category,
        snip: String(m.body || '').split('\n').map((x) => x.trim()).find(Boolean)?.slice(0, 80) || '', // 一覧で見分けるための冒頭1行
        suspicious: sc[m.id] && sc[m.id].flag ? { reason: sc[m.id].reason } : false, screen: screenState(sc[m.id]) });
    }
  }
  return items.sort((a, b) => (a.at < b.at ? 1 : -1));
}

async function sendRead(pairId, peer, id) {
  try {
    await sendReceipt({ identity: await identity(), peer, pairId, re: id, status: 'read', now });
    await pushToRelay({ pairId, relayDir: RELAY, peerDeviceId: peer.device_id });
  } catch (e) { warn(tf('read receipt ({pair})', { pair: pairId }), e); }
}

// 1通の本文（点検つき）。本文ウィンドウ用。
export async function letterJson(pairId, id) {
  const sc = await readScreen(pairId);
  let label = pairId, channels = [], peer = null; try { peer = await readPeer(pairId); label = contactLabel(pairId, peer.name, peer.alias, peer.ai); channels = sanitizeChannels(peer.channels); } catch {}
  const inq = await readInquiry(pairId);
  const msgs = await messagesOf(pairId);
  for (const m of msgs) {
    if (m.id === id) {
      // 開いた＝既読。印が付けられなくても本文は返す。
      const first = await markOpened(pairId, [id]).catch((e) => { warn(tf('read receipt ({pair})', { pair: pairId }), e); return []; });
      // 相手の手紙を初めて開いたら、送信者へ「既読」を返す（Applyを待たない）。裏で行い、本文は待たせない。
      // 中継に置けなかった受領は outbox に残り、常駐が送り直す。
      if (first.length && peer && m.from === peer.device_id && receiptsEnabled(peer)) sendRead(pairId, peer, id);
      return { pair: pairId, id, at: m.created_at, body: m.body, label, suspicious: sc[id] || null, screen: screenState(sc[id]),
        channels, inquiries: inq[id] || [], reply: replyOf(m, msgs) }; }
  }
  return { error: 'not found' };
}

// 送信済み＋状態（sent|read|declined）。送信側の視界。
export async function sentJson() {
  const me = await identity();
  const rows = [];
  for (const id of await listPairs()) {
    const st = await readSentStatus(id);
    let label = id, avatar = '', icon = ''; try { const peer = await readPeer(id); label = contactLabel(id, peer.name, peer.alias, peer.ai); avatar = peer.avatar || ''; icon = peer.icon || ''; } catch {}
    const msgs = await messagesOf(id);
    for (const m of msgs) {
      if (m.from !== me.device_id || isControl(m)) continue;
      const s = st[m.id]; const status = (s && typeof s === 'object') ? s.status : (s || 'sent'); const reason = (s && typeof s === 'object') ? (s.reason || '') : '';
      rows.push({ pair: id, id: m.id, at: m.created_at, body: m.body, label, avatar, icon, status, reason, reply: replyOf(m, msgs) });
    }
  }
  return rows.sort((a, b) => (a.at < b.at ? 1 : -1));
}

// 着信の検索（送り主の名前＋本文）。解いた本文を探すので、この手元の画面の中だけで完結させる：
// 中継にも外のサービスにも行かず、ログにも残さない。開いた印も既読も付けない（探しただけで
// 相手に「読んだ」が返らないように）。空白で区切った語は全部を含むものだけ（どの語も名前か本文のどちらか）。
const fold = (s) => String(s || '').normalize('NFKC').toLowerCase();
export async function searchInbox(q) {
  const terms = fold(q).slice(0, 200).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits = [];
  for (const id of await listPairs()) {
    let peer; try { peer = await readPeer(id); } catch { continue; }
    if (!peer || typeof peer.device_id !== 'string') continue;
    const who = fold([id, peer.name, peer.alias, contactLabel(id, peer.name, peer.alias, peer.ai)].join(' '));
    for (const m of await messagesOf(id)) {
      if (m.from !== peer.device_id || isControl(m)) continue;
      const body = String(m.body || ''), fb = fold(body);
      if (!terms.every((t) => who.includes(t) || fb.includes(t))) continue;
      // 本文で当たった語があれば、その前後を一覧に出す（冒頭1行の代わり）。
      let hit = '';
      const t = terms.find((x) => fb.includes(x));
      if (t) {
        // 表示は元の字のまま（全角の「：」を「:」に変えない）。1字ずつ畳んで、畳んだ位置→元の位置を控える。
        const flat = [...body.replace(/\s+/g, ' ')]; let f = ''; const at = [];
        flat.forEach((c, k) => { const x = fold(c); f += x; for (let j = 0; j < x.length; j++) at.push(k); });
        const i = f.indexOf(t);
        if (i >= 0) { const k = at[i], a = Math.max(0, k - 24); hit = (a ? '…' : '') + flat.slice(a, k + t.length + 50).join(''); }
      }
      hits.push({ pair: id, id: m.id, hit });
    }
  }
  return hits;
}
