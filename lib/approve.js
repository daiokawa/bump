// 接続の申し込みの承認。画面（人が押す）と、合言葉が合った時の自動承認の両方がここを通る。
// 画面のサーバーと常駐のどちらが先に申し込みを取り込んでも同じ結果になるよう、処理は1か所に置く。
//
// 自動でつなぐのは、名前を付けて渡したパッケージの合言葉が合い、まだ使われていない時だけ。
// 自分のリンク・QRから来た初めての相手は、招いた側が一度押して承認する（2026-12-21 から。リンクは
// 転送されうるので、本人が気づく前に縁ができてプロフィールが届くのを止める）。
// もうつながっている相手（同じ端末・同じ鍵2本）からの申し込みは、承認に出さず黙って片付け、
// 「つながっています」の受領だけ返す（相手の「承認待ち」が外れる）。同じ端末IDで鍵が違う申し込みは、
// 既にある縁に触れない（承認しても上書きしない。人が別の経路で確かめる）。
// 自動でつないだら記録を残し、画面と通知で知らせる（auto-connected.json）。

import { join } from 'node:path';
import { rename, unlink, writeFile, link } from 'node:fs/promises';
import { withBondLock } from './bondlock.js';
import { root, pairPaths, safePairId } from './paths.js';
import { readPeer, writePeer, ensurePair, logEvent, readJson, writeJson, hasPeer } from './store.js';
import { engagePeer, markConfirmed, carryLocalPeer, pubkeysChanged } from './pairing.js';
import { findPeerByDevice } from './resolve.js';
import { listPending, pendingPath } from './connect.js';
import { matchInvite, inviteConflict, markInviteUsed } from './invite.js';
import { replayStrays, pushToRelay } from './relay.js';
import { receiveInbox, sendProfile, sendReceipt } from './exchange.js';

const autoPath = () => join(root(), 'auto-connected.json');
export async function readAuto() { try { const j = await readJson(autoPath()); return Array.isArray(j) ? j : []; } catch { return []; } }
export async function writeAuto(list) { await writeJson(autoPath(), list.slice(-50)); }

const clean = (s) => String(s || '').trim().slice(0, 40);
// 縁の名前：人が付けた名前 → 相手の名乗り → pair-xxxxxx。区切り文字などで使えない形は飛ばす。
function pairIdFor(rec, wanted) {
  for (const c of [clean(wanted), clean(rec.name)]) if (c && safePairId(c)) return c;
  return `pair-${rec.device_id.slice(0, 6)}`;
}

// 自分のプロフィールを1人に届ける（画面での保存と同じ中身）。プロフィールを保存していなければ送らない。
// 送ったら true（送らなかった時は、呼ぶ側が代わりに受領を返す）。
export async function sendMyProfile({ identity, pairId, relayDir, now }) {
  let prof; try { prof = await readJson(join(root(), 'profile.json')); } catch { return false; }
  const peer = await readPeer(pairId);
  await sendProfile({ identity, peer, pairId, profile: prof, now });
  await pushToRelay({ pairId, relayDir, peerDeviceId: peer.device_id }).catch(() => {});
  return true;
}

// つながったことを相手に知らせる最小の返事。決まった形の受領（点検を省ける形。lib/guard.js skipScreen）を
// 1通返す。相手は検証できる手紙が届いた時点で「承認待ち」を外す（exchange.js receiveInbox）。
// re は手紙のIDでなく固定の 'connected'。相手の送信控えに 'connected' の項が一つできるだけで、表示には出ない。
async function sendConnected({ identity, pairId, relayDir, now }) {
  const peer = await readPeer(pairId);
  await sendReceipt({ identity, peer, pairId, re: 'connected', status: 'read', now });
  await pushToRelay({ pairId, relayDir, peerDeviceId: peer.device_id }).catch(() => {});
}

// 確保した申し込みを列に戻す。その間に同じ端末から新しい申し込みが届いていたら、新しい方を残す（上書きしない）。
async function putBack(taking, src) {
  try { await link(taking, src); } catch {}
  await unlink(taking).catch(() => {});
}

// 承認する。返り値: { engaged, already? } ／ { error: 'not_found' | 'changed' | 'unreadable' } ／ { error: 'key_changed', existing, id }
//  - reqId: 画面・常駐が判断した申し込みのID。確保した申し込みが別のもの（同じ端末から新しく届いた）なら 'changed'
//  - mode: 'manual'（人が押した）／'known'（つながっている相手の申し込み直し＝受領だけ。縁は作らない）／'auto'（パッケージの合言葉）
// 端末の照合から縁の保存までは withBondLock の中で行う（画面と常駐が別の申し込みを同じ縁名で同時に結ばないように）。
// 中継への通信はロックの外で行う。
export async function approveRequest({ deviceId, reqId = null, mode = 'manual', id: wanted, identity, relayDir, now }) {
  const r = await withBondLock(() => settle({ deviceId, reqId, mode, wanted, now }));
  if (r.error) return r;
  const id = r.engaged;
  if (r.already) {
    await sendConnected({ identity, pairId: id, relayDir, now }).catch(() => {});
    return { engaged: id, already: true };
  }
  // 承認の前に届いていた手紙を受信箱に移し、その場で開いて確かめる（以前は移すだけで、
  // 次に常駐がこの縁を見るまで一覧に出なかった）。
  const peer = await readPeer(id);
  if (await replayStrays(id, peer.device_id)) await receiveInbox({ identity, peer, pairId: id, now }).catch(() => {});
  const sent = await sendMyProfile({ identity, pairId: id, relayDir, now }).catch(() => false);
  if (!sent) await sendConnected({ identity, pairId: id, relayDir, now }).catch(() => {});   // プロフィールが無くても相手の「承認待ち」を外す
  return { engaged: id };
}

async function settle({ deviceId, reqId, mode, wanted, now }) {
  // 画面と常駐が同時に同じ申し込みを承認しないよう、先に申し込みのファイルを手元へ移す（移せた側だけが進む）。
  const src = pendingPath(deviceId), taking = `${src}.taking-${process.pid}`;
  try { await rename(src, taking); } catch { return { error: 'not_found' }; }
  let rec; try { rec = await readJson(taking); } catch { await unlink(taking).catch(() => {}); return { error: 'not_found' }; }
  if (reqId && rec.req_id !== reqId) { await putBack(taking, src); return { error: 'changed' }; }
  // 端末IDで既にある縁を引く（名前は変えられるので、名前で探すと同じ人の縁が増える）。
  const known = await findPeerByDevice(rec.device_id);
  if (known && pubkeysChanged(known.peer, rec)) {      // 同じ端末IDで鍵が違う＝既にある縁には触れない
    await putBack(taking, src); return { error: 'key_changed', existing: known.peer, id: known.id };
  }
  if (known) {                                         // もうつながっている。縁は作り直さず、受領だけ返す
    await unlink(taking).catch(() => {});
    // 相手から申し込みが来た＝相手の側にも縁がある。こちらが相手の承認待ちだったなら外す
    if (known.peer.awaiting) { const cur = await readPeer(known.id); delete cur.awaiting; await writePeer(known.id, cur); }
    return { engaged: known.id, already: true };
  }
  if (mode === 'known') { await putBack(taking, src); return { error: 'changed' }; }   // 判断の後に縁が解かれた。受領だけの処理で縁は作らない
  const id = pairIdFor(rec, wanted);
  let ex = null; try { ex = await readPeer(id); } catch {}
  // peer.json はあるのに読めない（壊れている）時は、新規として上書きしない
  if (!ex && await hasPeer(id)) { await putBack(taking, src); return { error: 'unreadable', id }; }
  const iv = rec.invite_proof ? await matchInvite(rec.invite_proof, rec.device_id) : null;
  const inviteOk = !!iv && !inviteConflict(iv, rec.device_id);
  const auto = mode === 'auto';
  // 自動は、確保した時点でもまだ使われていない・衝突のないパッケージの合言葉である時だけ
  if (auto && !(inviteOk && !iv.used_at)) { await putBack(taking, src); return { error: 'changed' }; }
  let replaced = null;
  if (ex) {
    // 同じ名前の縁に別の鍵（同じ端末なら上の known で済んでいる）。新しいパッケージの合言葉が通った人を
    // 人が承認した時だけ鍵を置き換える。それ以外は断る（黙って繋ぎ直さない）。古い peer.json は横へ退避する。
    if (!inviteOk || auto) { await putBack(taking, src); return { error: 'key_changed', existing: ex, id }; }
    replaced = ex.device_id;
    await writeFile(join(pairPaths(id).base, `peer.replaced-${now().replace(/[:.]/g, '')}.json`), JSON.stringify(ex, null, 2));
  }
  await ensurePair(id);
  const peer = engagePeer({ pairId: id, bundle: rec });
  const at = now();
  peer.engaged_at = at; peer.name = clean(rec.name);
  if (rec.relays && rec.relays.length) peer.relays = rec.relays;   // 送り先＝申し込みに載っていた相手の中継
  carryLocalPeer(peer, ex);
  markConfirmed(peer, inviteOk ? 'invite' : 'none', at);
  // 自動でつないだ印。知らせ（auto-connected.json）にも同じ時刻を書き、取り消しはこの組が合う時だけにする
  if (auto) peer.auto_connected = { via: 'invite', at };
  await writePeer(id, peer);
  if (iv) await markInviteUsed(iv.token, rec.device_id, at);   // どのパッケージの合言葉で来たか（系統）
  await logEvent(id, { type: 'engaged', peer: peer.device_id, via: auto ? 'auto-invite' : 'connect-request',
    invite: iv ? iv.label : null, confirmed_by: peer.confirmed_by, ...(replaced ? { replaced } : {}) }, at);
  await unlink(taking).catch(() => {});
  if (auto) {
    const list = await readAuto();
    list.push({ pair: id, device_id: rec.device_id, name: peer.name, at, via: 'invite', link_at: null, seen: false, notified: false });
    await writeAuto(list);
  }
  return { engaged: id };
}

// 合言葉が合った申し込みを自動でつなぐ。画面のサーバーと常駐の両方が、申し込みを取り込んだあとに呼ぶ。
// リンク・QRから来た申し込みは自動にしない（2026-12-21。招いた側が承認を一度押す）。
export function autoKind(rec) {
  if (rec.key_conflict) return null;
  if (rec.invite && !rec.invite.conflict && !rec.invite.reused) return { via: 'invite' };
  return null;
}
export async function autoApprovePending({ identity, relayDir, now }) {
  const done = [];
  for (const rec of await listPending({ all: true })) {
    if (rec.known) {   // もうつながっている相手の申し込み直し＝承認に出さず片付ける（受領だけ返す）
      await approveRequest({ deviceId: rec.device_id, reqId: rec.req_id, mode: 'known', identity, relayDir, now }).catch(() => null);
      continue;
    }
    if (!autoKind(rec)) continue;
    const r = await approveRequest({ deviceId: rec.device_id, reqId: rec.req_id, mode: 'auto', identity, relayDir, now }).catch(() => null);
    if (r && r.engaged) done.push({ pair: r.engaged, name: clean(rec.name), via: 'invite' });
  }
  return done;
}
