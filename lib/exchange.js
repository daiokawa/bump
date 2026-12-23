// 送受信コア。CLIの send/receive とラリーループが共有する。
// 受信は復号・署名・整合を全て通ったものだけ messages/ に落とす。
// 失敗はログに残すが本文化しない（invariant 1）。

import { join } from 'node:path';
import { rename } from 'node:fs/promises';
import { pairPaths } from './paths.js';
import { seal, open, signMessage, verifyMessage, makeUnsendClaim } from './crypto.js';
import { buildMessage, messageIsSane } from './message.js';
import { logEvent, writeJson, readJson, updateJson, listBox, messageExists, readPeer, writePeer, readLog } from './store.js';
import { unsendFromRelay, placedRelays, uncertainRelays } from './relay.js';
import { confirmedBy, pubkeysChanged } from './pairing.js';
import { appVersion } from './version.js';
import { withBondLock } from './bondlock.js';
import { withFileLock } from './filelock.js';
import { directPub, validDirect } from './direct-key.js';

export async function sendMessage({ identity, peer, pairId, body, type, now, re }) {
  const p = pairPaths(pairId);
  const msg = signMessage(identity, buildMessage({ identity, peer, pairId, body, createdAtIso: now(), type: type || 'text/plain', re, direct: await directPub() }));
  const envelope = seal({ identity, peer, pairId, message: msg });
  await writeJson(join(p.messages, `${msg.id}.msg.json`), msg);
  await writeJson(join(p.outbox, `${envelope.envelope_id}.env.json`), envelope);
  await logEvent(pairId, { type: 'created', message_id: msg.id }, now());
  await logEvent(pairId, { type: 'sent', message_id: msg.id, envelope_id: envelope.envelope_id }, now());
  return { msg, envelope };
}

// --- 送信取り消し -----------------------------------------------------------
// 「未読のうちに取り消す」の実際の境界は既読/未読ではなく配達前/後。中継にまだ在る封筒は
// 消せるが、相手の端末へpullされた後は手が届かない（相手の端末には触れない＝invariant）。
// 取り消せたら sent-status を unsent にし、履歴の手紙本体（messages/）は消さず残す。
export async function unsendMessage({ identity, pairId, messageId, relayDir, peerDeviceId, now }) {
  const p = pairPaths(pairId);
  const ev = (await readLog(pairId)).find((e) => e.type === 'sent' && e.message_id === messageId);
  if (!ev || !ev.envelope_id) throw new Error('not a letter you sent (no send record)');
  const envelopeId = ev.envelope_id;
  let removed = false;
  // outboxに生のまま残っていれば、まずこれ以上の投函（再送）を止める。中継を並列に持つと、
  // 一部の中継にだけ置けて残りは再送待ち、という状態がある。
  let stopped = false;
  try { await rename(join(p.outbox, `${envelopeId}.env.json`), join(p.outbox, `${envelopeId}.env.json.unsent`)); stopped = true; } catch {}
  const placed = await placedRelays(pairId, envelopeId);
  const maybe = await uncertainRelays(pairId, envelopeId);
  if (stopped && !(placed && placed.length) && !maybe.length) removed = true;   // どこにも置く前＝家から出る前に止めた
  else {
    const claim = makeUnsendClaim(identity, envelopeId, now());
    ({ removed } = await unsendFromRelay({ pairId, relayDir, peerDeviceId, claim }));   // 置けた中継の全部で消えた時だけ
    if (removed && !stopped) await rename(join(p.outbox, `${envelopeId}.env.json.pushed`), join(p.outbox, `${envelopeId}.env.json.unsent`)).catch(() => {});
  }
  if (removed) {
    await setSentStatus(pairId, messageId, { status: 'unsent' });
    await logEvent(pairId, { type: 'unsent', message_id: messageId, envelope_id: envelopeId }, now());
  }
  return { removed, envelope_id: envelopeId };
}

// --- 受領（既読／断り）＝送信者へ返す control letter -------------------------
// 人間の本文ではない制御メッセージ。type で分ける。プロトコルは同じ配管に載る。
export const RECEIPT_TYPE = 'application/mm-receipt';
export function receiptsEnabled(peer) { return peer.receipts !== false; } // 縁ごとトグル・既定on
function statusPath(pairId) { return join(pairPaths(pairId).base, 'sent-status.json'); }
export async function readSentStatus(pairId) { try { return await readJson(statusPath(pairId)); } catch { return {}; } }
const setSentStatus = (pairId, id, v) => updateJson(statusPath(pairId), {}, (st) => ({ ...st, [id]: v }));

// 相手の手紙 re に対して status(read|declined) を返す。
export async function sendReceipt({ identity, peer, pairId, re, status, reason, now }) {
  return sendMessage({ identity, peer, pairId, type: RECEIPT_TYPE, body: JSON.stringify({ re, status, reason: reason || '' }), now });
}

// --- プロフィール伝播 -------------------------------------------------------
// 自分のプロフィール（名前・アイコン・バナー・リンク・連絡経路）を、engaged済みの相手へ
// 制御レターで届ける。手紙自体がE2E署名済み＝差出人は暗号的に確定しているので、
// 受信側は安心して peer.json のプロフィール欄だけを更新できる（手元設定 alias 等は触らない）。
export const PROFILE_TYPE = 'application/mm-profile';
// seed（ソフト配布）。中身は巨大なので通常の手紙一覧には出さず、専用の「届いた荷物」で扱う。
export { PACKAGE_TYPE } from './package.js';
import { PACKAGE_TYPE as PKG_TYPE, savePackage } from './package.js';
export const CONTROL_TYPES = [RECEIPT_TYPE, PROFILE_TYPE, PKG_TYPE]; // 人間の着信一覧に出さない型

// ソフトを送る（相手の画面には「アップデートが届きました」として出る。展開はされない）。
export async function sendPackage({ identity, peer, pairId, pkg, now }) {
  return sendMessage({ identity, peer, pairId, type: PKG_TYPE, body: JSON.stringify(pkg), now });
}
// 画像は data URI（埋め込み）だけを受ける。外部URLだと画面を開いた瞬間にブラウザが取りに行き、
// 開いた時刻とIPが相手に伝わる（無言の開封通知）。切り詰めも禁止（途中で切ると壊れた画像になる）。
// 上限超え・形の違うものは丸ごと落とす。
export function safeImage(v, cap) {
  const s = typeof v === 'string' ? v : '';
  return s.length <= cap && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]*$/.test(s) ? s : '';
}
export const AVATAR_MAX = 120000, BANNER_MAX = 200000;

export async function sendProfile({ identity, peer, pairId, profile, now }) {
  const img = safeImage;
  const p = {
    name: String(profile.name || '').trim().slice(0, 40), icon: String(profile.icon || '').slice(0, 8),
    avatar: img(profile.avatar, 120000), banner: img(profile.banner, 200000),
    links: String(profile.links || '').slice(0, 2000), channels: Array.isArray(profile.channels) ? profile.channels.slice(0, 12) : [],
    version: await appVersion(),   // 相手の画面に、こちらが動かしている版を出す（古い版の相手にだけ声をかけられるように）
  };
  // 確かめ方が none（合言葉・対面QR・番号の読み合わせのどれも無い）の相手には、リンクと連絡経路を送らない。
  // 招待リンクを横取りした人にも縁はできうるので、確認が済むまで連絡先は渡さない（codex 指摘 2026-10-30）。
  // 確認が済んだら（approve の invite・verify・対面QR）送り直す。
  if (confirmedBy(peer) === 'none') { delete p.links; delete p.channels; }
  // relayの封筒上限(256KB)に収める。溢れたら大きい順に諦める（バナー→アバター）。
  if (JSON.stringify(p).length > 230000) p.banner = '';
  if (JSON.stringify(p).length > 230000) p.avatar = '';
  return sendMessage({ identity, peer, pairId, type: PROFILE_TYPE, body: JSON.stringify({ profile: p }), now });
}
// 受信側：peer.json のプロフィール欄を更新（署名検証済みの手紙からのみ呼ばれる）。
async function applyProfile(pairId, msg) {
  let prof = null; try { prof = JSON.parse(msg.body).profile; } catch {}
  if (!prof || typeof prof !== 'object') return;
  const peer = await readPeer(pairId);
  const img = safeImage;
  peer.name = String(prof.name || '').trim().slice(0, 40); peer.icon = String(prof.icon || '').slice(0, 8);
  peer.avatar = img(prof.avatar, 120000); peer.banner = img(prof.banner, 200000);
  // 確認前の相手からはリンクと連絡経路が来ない（送らない作り）。来ていない項目は手元の値を消さない。
  if ('links' in prof) peer.links = String(prof.links || '').slice(0, 2000);
  if ('channels' in prof) peer.channels = Array.isArray(prof.channels) ? prof.channels.slice(0, 12) : [];
  // 相手の版（旧版の相手は送ってこない＝手元の値をそのまま残す）。形が違うものは載せない。
  if (typeof prof.version === 'string' && /^[0-9a-f]{7}$/.test(prof.version)) { peer.app_version = prof.version; peer.app_version_at = msg.created_at; }
  await writePeer(pairId, peer); // alias・区分等の手元設定はキーごと触らない＝保全
}

// 画面・常駐・MCP が同じ縁を同時に開けないよう、縁ごとに1つずつ（同じ手紙を二重に記録しないため）。
export async function receiveInbox(args) {
  const p = pairPaths(args.pairId);
  if (!(await listBox(p.inbox, '.env.json')).length) return { received: [], skipped: 0, rejected: 0 };
  return withFileLock(join(p.base, '.receive.lock'), () => openInbox(args));
}
async function openInbox({ identity, peer, pairId, now }) {
  const p = pairPaths(pairId);
  const files = await listBox(p.inbox, '.env.json');
  const received = [];
  let skipped = 0, rejected = 0, heard = '', direct = null;
  for (const f of files) {
    const envPath = join(p.inbox, f);
    let envelope;
    try { envelope = await readJson(envPath); } catch { rejected++; continue; }
    let msg;
    try {
      msg = open({ identity, peer, envelope });
      if (!verifyMessage(peer, msg)) throw new Error('signature invalid');
      const bad = messageIsSane(msg, peer, pairId, identity.device_id);
      if (bad) throw new Error(bad);
    } catch (e) {
      await logEvent(pairId, { type: 'rejected', envelope_id: envelope?.envelope_id, reason: e.message }, now());
      await rename(envPath, envPath + '.rejected').catch(() => {});
      rejected++;
      continue;
    }
    if (await messageExists(pairId, msg.id)) {
      await rename(envPath, join(p.inbox, f + '.dup')).catch(() => {});
      skipped++;
      continue;
    }
    if (validDirect(msg.direct) && (!direct || String(msg.created_at) > direct.at)) direct = { key: msg.direct, at: String(msg.created_at) };
    // 初めて開けた手紙（重複を除く）の作成時刻の最新。承認待ちを外す判断に使う（下）。荷物（seed）は
    // 重複判定の控えが残らず、再送でも「初めて」に見えるので数えない
    if (msg.type !== PKG_TYPE && (!heard || String(msg.created_at) > heard)) heard = String(msg.created_at || '');
    // seed（ソフト配布）＝保存してハッシュ照合するだけ。展開も実行も絶対にしない。
    // 巨大なので messages には残さず、packages/ にファイルとメタだけ置く。
    if (msg.type === PKG_TYPE) {
      try {
        const pkg = JSON.parse(msg.body);
        await savePackage({ pkg, fromLabel: pairId, fromDevice: msg.from, msgId: msg.id, at: msg.created_at });
        await logEvent(pairId, { type: 'package-received', message_id: msg.id, name: pkg.name, version: pkg.version }, now());
      } catch (e) {
        await logEvent(pairId, { type: 'package-rejected', message_id: msg.id, reason: e.message }, now());
      }
      await rename(envPath, join(p.inbox, f + '.done')).catch(() => {});
      continue;
    }
    // プロフィール伝播＝制御メッセージ。相手のプロフィール欄を更新して終わり（着信には出さない）。
    if (msg.type === PROFILE_TYPE) {
      try { await applyProfile(pairId, msg); } catch {}
      await writeJson(join(p.messages, `${msg.id}.msg.json`), msg); // 冪等用
      await logEvent(pairId, { type: 'profile-updated', message_id: msg.id }, now());
      await rename(envPath, join(p.inbox, f + '.done')).catch(() => {});
      continue;
    }
    // 受領(既読/断り)は制御メッセージ＝人間の受信リストには出さず、送信控えのステータスを更新。
    if (msg.type === RECEIPT_TYPE) {
      let r = null; try { r = JSON.parse(msg.body); } catch {}
      if (r && r.re) {
        await setSentStatus(pairId, r.re, r.reason ? { status: r.status, reason: r.reason } : r.status);
      }
      await writeJson(join(p.messages, `${msg.id}.msg.json`), msg); // 冪等用
      await logEvent(pairId, { type: 'receipt', re: r?.re, status: r?.status, message_id: msg.id }, now());
      await rename(envPath, join(p.inbox, f + '.done')).catch(() => {});
      continue;
    }
    await writeJson(join(p.messages, `${msg.id}.msg.json`), msg);
    await logEvent(pairId, { type: 'received', message_id: msg.id, envelope_id: envelope.envelope_id }, now());
    await rename(envPath, join(p.inbox, f + '.done')).catch(() => {});
    received.push(msg);
  }
  // 申し込みより後に相手が作った手紙が、初めて正しく届いた＝相手の側にも今のこちらの鍵で縁がある
  // （暗号化して送れるのは縁を持つ側だけ）。「相手の承認待ち」を外す。申し込みより前に作られた古い手紙や、
  // 一度受け取った手紙の再送では外さない。時計のずれに2分の余裕を見る。
  // 読み直しから保存までは縁のロックの中で（送り直しの記録と同時に書いて、外した印が戻らないように）。
  // 読み直した縁が、手紙を開けた時と同じ相手（端末と鍵2本）であることも確かめる（その間に縁が入れ替わっていたら外さない）
  const fresh = (cur) => cur.awaiting && cur.device_id === peer.device_id && !pubkeysChanged(cur, peer)
    && Date.parse(heard) >= Date.parse(cur.awaiting.since) - 120_000;
  if (heard) { try { if (fresh(await readPeer(pairId))) await withBondLock(async () => { const cur = await readPeer(pairId); if (fresh(cur)) { delete cur.awaiting; await writePeer(pairId, cur); } }); } catch {} }
  // 相手が直接渡す時の鍵を覚える（新しい手紙に書いてある方を残す）。縁が入れ替わっていたら書かない。
  const newer = (cur) => direct && cur.device_id === peer.device_id && !pubkeysChanged(cur, peer)
    && cur.direct !== direct.key && direct.at > (cur.direct_at || '');
  try { if (direct && newer(await readPeer(pairId))) await withBondLock(async () => { const cur = await readPeer(pairId); if (newer(cur)) await writePeer(pairId, { ...cur, direct: direct.key, direct_at: direct.at }); }); } catch {}
  return { received, skipped, rejected };
}
