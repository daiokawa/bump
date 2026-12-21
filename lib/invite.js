// 専用パッケージの合言葉。誰に何を渡したかを配る側が覚えておき、届いた申請と機械が突き合わせる。
//
// なぜこれで本人と言えるのか：合言葉は「K.K.に渡したパッケージ」の中にしか無い。
// それを載せた申請が届いたなら、その申請は渡した先から出ている。名乗りは真似できるが、
// 渡していない相手は合言葉を作れない。人が電話で番号を読み合わせる代わりを機械がやる。
//
// 流れる形は sha256(合言葉 + 申請者のdevice_id)。合言葉そのものは経路に出さず、
// 別の鍵に貼り替えても通らない（＝拾って使い回せない）。

import { join } from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { root } from './paths.js';
import { readJson, writeJson } from './store.js';

const invitesPath = () => join(root(), 'invites.json');

export async function listInvites() {
  try { const j = await readJson(invitesPath()); return Array.isArray(j) ? j : []; } catch { return []; }
}

// 合言葉の証明値。device_id に結びつけるので、別の鍵の申請に貼り替えても一致しない。
export function inviteProof(token, deviceId) {
  return createHash('sha256').update(String(token)).update('\n').update(String(deviceId)).digest('hex');
}

// 配る側：宛先ラベルつきの合言葉を1つ発行して覚える（パッケージ作成時に呼ぶ）。
export async function newInvite(label) {
  const token = randomBytes(16).toString('base64url');   // 22文字前後・URL安全
  const list = await listInvites();
  list.push({ token, label: String(label || '').slice(0, 40), created_at: new Date().toISOString(), used_at: null, used_by: null });
  await writeJson(invitesPath(), list.slice(-300));
  return token;
}

// 受ける側：申請の proof が、自分が配ったどれかの合言葉と一致するか。
// 一致すれば「どのパッケージから来たか」が分かる＝系統（誰から誰へ渡ったか）の記録にもなる。
export async function matchInvite(proof, deviceId) {
  if (!proof) return null;
  const want = Buffer.from(String(proof), 'utf8');
  for (const iv of await listInvites()) {
    const got = Buffer.from(inviteProof(iv.token, deviceId), 'utf8');
    if (got.length === want.length && timingSafeEqual(got, want)) return iv;
  }
  return null;
}

// 合言葉を名乗った鍵を控える（申請が届いた時点で。承認の前）。
// 合言葉はパッケージの中にある共有の秘密なので、パッケージが転送されれば別人も使える。
// そこで「同じ合言葉を、別の鍵が使った」ことを検知する ── 一方は本人ではない。
// 「オンラインに同じ人が2名いたら、行動の前に気づける」の実装。
export async function claimInvite(token, deviceId) {
  const list = await listInvites();
  const iv = list.find((x) => x.token === token);
  if (!iv) return null;
  iv.claims = Array.isArray(iv.claims) ? iv.claims : [];
  if (!iv.claims.includes(deviceId)) { iv.claims.push(deviceId); await writeJson(invitesPath(), list); }
  return iv;
}

// 同じ合言葉を名乗った鍵が2つ以上あるか（＝どちらかは渡した相手ではない）。
export function inviteConflict(iv, deviceId) {
  const others = (iv.claims || []).filter((d) => d !== deviceId);
  if (iv.used_by && iv.used_by !== deviceId) others.push(iv.used_by);
  return others.length > 0;
}

// 使われた合言葉に印をつける（承認時）。消さずに残すのは、同じ人が入れ直す場合に
// 「一致した。ただし2回目」と正直に言えるようにするため。
export async function markInviteUsed(token, deviceId, at) {
  const list = await listInvites();
  const iv = list.find((x) => x.token === token);
  if (!iv) return null;
  if (!iv.used_at) { iv.used_at = at; iv.used_by = deviceId; }
  await writeJson(invitesPath(), list);
  return iv;
}

// --- 招待リンク・QR の合言葉 ------------------------------------------------
// 招待リンクを開いた側は、招待した側を自分の連絡先に入れたうえで、この合言葉を添えて接続を申し込む。
// 招待した側は「自分が出したリンクから来た」と機械で分かるので、承認は一度押すだけで済む
// （2026-12-21 から自動では結ばない。lib/approve.js）。パッケージの台帳(invites.json)とは分ける。
//
// 2026-12-17 から、リンクは「自分のリンク」1本になった（期限なし・何度でも使える）。
// 開いた側には縁ができ、招いた側は申し込みを一度承認する。新しい縁は確認なし（confirmed_by:none）から始まる。
// それより前の使い切りリンク（10分）は、出回っている分だけ従来どおり照合する。
const linksPath = () => join(root(), 'link-invites.json');
const LINK_CLAIM_DAYS = 7;   // 使い切りリンクの照合期限（申し込みの処理は相手のMacが寝ている間待たされうる）
// 使い切りリンクは、作ってから10分（時計のずれに2分の余裕）以内に中継が預かった申し込みだけを通す。
const LINK_FRESH_MS = 12 * 60_000, LINK_SKEW_MS = 2 * 60_000;

async function listLinks() { try { const j = await readJson(linksPath()); return Array.isArray(j) ? j : []; } catch { return []; } }

// 自分のリンクの合言葉。無ければ作る。台帳の先頭に置き、使い切りリンクの整理で押し出さない。
export async function myLinkToken() {
  const list = await listLinks();
  const mine = list.find((x) => x.mine);
  if (mine) return mine.token;
  const token = randomBytes(16).toString('base64url');
  list.unshift({ token, created_at: new Date().toISOString(), claims: [], mine: true });
  await writeJson(linksPath(), list);
  return token;
}

// 招待リンク（作った時刻で引く）を名乗った鍵の一覧。承認待ちを表示する時に衝突を判定し直す用。
// 自分のリンクは多くの人が使うので、衝突は判定しない（空を返す）。
export async function linkClaims(createdAt) {
  const iv = (await listLinks()).find((x) => x.created_at === createdAt);
  return iv && !iv.mine && Array.isArray(iv.claims) ? iv.claims : [];
}

// 申請の proof が自分の出したリンクの合言葉と合えば、その記録を返す。
// 自分のリンクは常に fresh・衝突なし。使い切りリンクは従来どおり（7日で照合打ち切り・10分の枠・別の鍵で衝突）。
export async function claimLinkInvite(proof, deviceId, postedAt) {
  if (!proof) return null;
  const want = Buffer.from(String(proof), 'utf8');
  const list = await listLinks();
  for (const iv of list) {
    if (iv.retired) continue;   // 作り直して使えなくしたリンク
    if (!iv.mine && Date.now() - Date.parse(iv.created_at) > LINK_CLAIM_DAYS * 86400_000) continue;
    const got = Buffer.from(inviteProof(iv.token, deviceId), 'utf8');
    if (got.length !== want.length || !timingSafeEqual(got, want)) continue;
    iv.claims = Array.isArray(iv.claims) ? iv.claims : [];
    if (!iv.claims.includes(deviceId)) { iv.claims.push(deviceId); await writeJson(linksPath(), list); }
    if (iv.mine) return { conflict: false, fresh: true, mine: true, created_at: iv.created_at };
    const t = Date.parse(postedAt || ''), c = Date.parse(iv.created_at);
    const fresh = Number.isFinite(t) && t >= c - LINK_SKEW_MS && t <= c + LINK_FRESH_MS;
    return { conflict: iv.claims.some((d) => d !== deviceId), fresh, created_at: iv.created_at };
  }
  return null;
}

// 自分のリンクを作り直す。古いリンクの合言葉は照合しなくなる（＝古いリンクから来た申し込みは自動でつながらず、
// 承認待ちに並ぶ）。これまでにつながった縁はそのまま。リンクが知られて困る時のため。
export async function resetMyLink() {
  const list = await listLinks();
  for (const x of list) if (x.mine) { x.mine = false; x.retired = new Date().toISOString(); }
  await writeJson(linksPath(), list);
  return myLinkToken();
}

// 自分のリンクからつながった鍵（招待した側の画面に「このリンクからつながった方」を出すため）。
export async function myLinkClaims() {
  const mine = (await listLinks()).find((x) => x.mine);
  return mine && Array.isArray(mine.claims) ? mine.claims : [];
}
