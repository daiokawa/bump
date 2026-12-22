// 接続リクエスト＝「承認する着信」。新規参加者のAIが自分の署名付きバンドルを相手へ送り、
// 受けた人が画面で承認したら engage 完了（Chatworkでの接続情報の貼り戻しが消える）。
//
// 縁がまだ無い相手なので共有鍵が無く、E2E暗号は使えない。中身は招待QRと同じ「署名付き平文
// バンドル」で、公開鍵しか含まない（秘密は載らない）。だから漏れても害はなく、
// 署名で「その鍵の持ち主が確かに送った」ことだけが証明される。
// なりすまし防止は暗号でなく人間の承認＋招待の出所（誰の紹介か）で担保する＝bumpの型。

import { join } from 'node:path';
import { readdir, unlink, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { root } from './paths.js';
import { readJson, writeJson } from './store.js';
import { signedBundle, verifyBundle } from './crypto.js';
import { postConnectRequest, pullConnectRequests } from './relay.js';
import { sharedRelays, cleanRelays } from './relays.js';
import { inviteProof, matchInvite, claimInvite, inviteConflict, claimLinkInvite, linkClaims } from './invite.js';
import { findPeerByDevice } from './resolve.js';
import { pubkeysChanged } from './pairing.js';
import { withBondLock } from './bondlock.js';

const pendingDir = () => join(root(), 'pending');
export const pendingPath = (deviceId) => join(pendingDir(), `${String(deviceId).replace(/[^a-zA-Z0-9_-]/g, '')}.json`);

// ブロック＝鍵(device_id)の拒否リスト。連絡先にする前に効く（申請に鍵が入っているから）。
// 名前は変えられても鍵は変えられないので、同じ相手なら確実に弾ける。新しい鍵を作れば
// 申請自体は再びできるが、それは「別人として一からノックする」のと同じ＝承認しなければ何も起きない。
const blockedPath = () => join(root(), 'blocked.json');
export async function readBlocked() { try { const j = await readJson(blockedPath()); return Array.isArray(j) ? j : []; } catch { return []; } }
export async function isBlocked(deviceId) { return (await readBlocked()).some((b) => b.device_id === deviceId); }
export async function blockDevice(deviceId, name) {
  const list = await readBlocked();
  if (list.some((b) => b.device_id === deviceId)) return list;
  list.push({ device_id: String(deviceId), name: String(name || '').slice(0, 40), at: new Date().toISOString() });
  await writeJson(blockedPath(), list.slice(0, 500));
  return list;
}
export async function unblockDevice(deviceId) {
  const list = (await readBlocked()).filter((b) => b.device_id !== deviceId);
  await writeJson(blockedPath(), list);
  return list;
}

// 送る側：自分の公開バンドル＋名乗り＋一言を、相手のdevice_id宛に投函する。
// 専用パッケージで受け取った合言葉があれば、その証明値も載せる（相手側が機械で突き合わせる）。
// relays＝相手の中継（招待に載っていたもの）。申し込みにはこちらの中継を載せ、相手はそこへ返事を置く。
// 有効期間は中継の保持期限と同じ7日。相手の Mac が1日以上寝ていても捨てられないように（以前は24時間）。
export async function sendConnectRequest({ identity, toDeviceId, name, note, token, relayDir, now, relays, ttlSec = 7 * 86400 }) {
  const bundle = signedBundle(identity, now(), ttlSec, {
    name: String(name || '').trim().slice(0, 40),
    note: String(note || '').slice(0, 200),
    kind: 'connect-request',
    relays: sharedRelays(),
    ...(token ? { invite_proof: inviteProof(token, identity.device_id) } : {}),
  });
  const id = randomUUID();
  await postConnectRequest({ relayDir, toDeviceId, envelopeId: id, payload: bundle, relays });
  return { id, device_id: identity.device_id };
}

// 受ける側：申請を取り込み、署名を検証して pending/ に保存（承認待ちの列）。
// 検証に落ちたものは捨てる（ログにも本文化しない＝invariant 1）。
export async function receiveConnectRequests({ myDeviceId, relayDir, now }) {
  const saved = [];
  await pullConnectRequests({ relayDir, myDeviceId,
    onRequests: async (items) => { saved.push(...await handleConnectRequests(items, { myDeviceId, now })); } }).catch(() => {});
  return saved;
}

// 届いた申請（{ bundle, at }。at＝中継が預かった時刻）を確かめて pending/ に置く。
// 自分が出した招待リンク・QRの合言葉で来たものは via_link の印をつける。ここでは結ばない：
// 結ぶかどうかは lib/approve.js が決める（リンク・QRから来た初めての相手は、招いた側が一度押して承認する。
// 2026-12-21 から。名前を付けて渡したパッケージの合言葉は自動）。もうつながっている相手は黙って片付ける。
// 受信箱の取り込み（lib/intake.js）からも呼ばれる＝画面を開いていなくても届く。
export async function handleConnectRequests(items, { myDeviceId, now }) {
  const saved = [];
  if (items.length) await mkdir(pendingDir(), { recursive: true }); // writeJsonは親を作らない
  const blocked = await readBlocked();
  for (const item of items) {
    const b = item && item.bundle ? item.bundle : item;
    const postedAt = item && item.bundle ? item.at : null;
    const chk = verifyBundle(b, now());
    if (!chk.ok) continue;                       // 署名切れ・改ざんは黙って捨てる
    if (b.device_id === myDeviceId) continue;    // 自分自身は無視
    if (blocked.some((x) => x.device_id === b.device_id)) continue; // ブロック済み＝届いた瞬間に捨てる
    // 合言葉の突き合わせ（自分が配ったパッケージのどれから来たか）。人の手間はここでゼロになる。
    // 名乗った鍵を控えて、同じ合言葉が別の鍵からも来ていないかを見る（＝転送・漏れの検知）。
    let iv = await matchInvite(b.invite_proof, b.device_id);
    if (iv) iv = await claimInvite(iv.token, b.device_id);
    const rec = {
      device_id: b.device_id, name: String(b.name || '').trim().slice(0, 40), note: String(b.note || '').trim().slice(0, 200),
      suite: b.suite, ed25519_pub: b.ed25519_pub, x25519_pub: b.x25519_pub,
      relays: cleanRelays(b.relays),             // 相手が受け取っている中継。縁を結んだら送り先にする
      at: now(),
      // 合言葉そのものは pending に写さない（画面まで持ち回る必要がない）。証明値だけ残し、
      // 承認時にもう一度突き合わせて「使用済み」の印をつける。
      invite_proof: b.invite_proof || null,
      invite: iv ? { label: iv.label, sent_at: iv.created_at } : null,
      // 申し込みごとのID。画面・常駐は判断した申し込みをこれで指し、承認の時に同じものか確かめる
      req_id: randomUUID(),
    };
    const link = await claimLinkInvite(b.invite_proof, b.device_id, postedAt);
    if (link) rec.via_link = { fresh: link.fresh, conflict: link.conflict, link_at: link.created_at, ...(link.mine ? { mine: true } : {}) };
    await withBondLock(() => writeJson(pendingPath(b.device_id), rec));   // 古い申し込みへのID付けと同時に書かないように
    saved.push(rec);
  }
  return saved;
}


// 承認待ちの一覧（新しい順）。
// 合言葉の衝突（同じ合言葉を別の鍵も名乗っている）は、保存時ではなく読む時に判定する。
// 後から2件目が来たら1件目も警告に変わる必要があるため（先に届いた方だけ素通しになるのを防ぐ）。
// 既にある縁との突き合わせも読む時に（端末IDで引く。名前は変えられるため）:
//  - known: 同じ端末・同じ鍵2本＝もうつながっている相手。承認には出さない（approve.js が黙って片付ける）。
//    all=true の時だけ一覧に含める（片付ける側が使う）
//  - key_conflict: 同じ端末IDで鍵が違う。既にある縁には触れない（承認しても上書きされない）。警告として出す
export async function listPending({ all = false } = {}) {
  let files = [];
  try { files = (await readdir(pendingDir())).filter((f) => f.endsWith('.json')); } catch { return []; }
  const out = [];
  for (const f of files) {
    let rec; try { rec = await readJson(join(pendingDir(), f)); } catch { continue; }
    // 以前の版が保存した申し込みには ID が無い。一覧に出す前に一度だけ付けて保存する（承認は ID 必須）。
    // ロックの中で読み直し、まだ ID が無い時だけ書く（その間に届いた新しい申し込みを古い方で上書きしない）
    if (!rec.req_id) {
      rec = await withBondLock(async () => {
        let cur; try { cur = await readJson(join(pendingDir(), f)); } catch { return null; }
        if (!cur.req_id) { cur.req_id = randomUUID(); await writeJson(join(pendingDir(), f), cur); }
        return cur;
      }).catch(() => null);
      if (!rec) continue;
    }
    if (rec.invite && rec.invite_proof) {
      const iv = await matchInvite(rec.invite_proof, rec.device_id);
      rec.invite = iv ? { ...rec.invite, reused: !!iv.used_at, conflict: inviteConflict(iv, rec.device_id) } : null;
    }
    if (rec.via_link) {                          // 招待リンクも同じく、後から別の鍵が来たら先の分も警告にする
      const claims = await linkClaims(rec.via_link.link_at);
      rec.via_link = { ...rec.via_link, conflict: claims.some((d) => d !== rec.device_id) };
    }
    const k = await findPeerByDevice(rec.device_id);
    rec.known = k && !pubkeysChanged(k.peer, rec) ? k.id : null;
    rec.key_conflict = k && pubkeysChanged(k.peer, rec) ? k.id : null;
    if (rec.known && !all) continue;
    out.push(rec);
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function readPending(deviceId) { try { return await readJson(pendingPath(deviceId)); } catch { return null; } }
export async function dropPending(deviceId) { await unlink(pendingPath(deviceId)).catch(() => {}); }

// 承認/拒否のどちらでも、列から消す。承認時のengage自体はweb.js（既存のengage経路）が行う。
