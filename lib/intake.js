// 自分宛の取り込み（中継 → 受信箱 → 復号・検証）。画面・常駐・MCP の道具が同じ処理を通る。
// 中継の受信箱は自分宛の1つなので、縁の数だけ読まずに1回で取り、差出人ごとに振り分ける。
// 中継1つ分が届くたびに開けるので、止まっている別の中継を待たずに手紙が出る。
import { listPairs, readPeer } from './store.js';
import { pullAllFromRelay } from './relay.js';
import { receiveInbox } from './exchange.js';
import { handleConnectRequests } from './connect.js';

// 返り値の requests＝新しく保存した接続リクエストの件数。自動承認は通信を伴うので呼ぶ側が行う。
// どの中継にも届かなければ投げる（それまでに届いた分は保存済み）。
export async function pullInbox({ identity, relayDir, now, quick = false, onError = () => {} }) {
  const peersOf = {}, peers = {};
  for (const id of await listPairs()) { try { const p = await readPeer(id); peersOf[p.device_id] = id; peers[id] = p; } catch {} }
  let requests = 0;
  await pullAllFromRelay({ relayDir, myDeviceId: identity.device_id, peersOf, quick, onBatch: async (b) => {
    if (b.requests.length) {
      try { requests += (await handleConnectRequests(b.requests, { myDeviceId: identity.device_id, now })).length; }
      catch (e) { onError(null, e); }
    }
    for (const id of Object.keys(b.placed)) {
      try { await receiveInbox({ identity, peer: peers[id], pairId: id, now }); } catch (e) { onError(id, e); }
    }
  } });
  return { requests };
}
