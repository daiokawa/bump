// 投函：中継ごとに並列、止まった中継を待つのは1度だけ、復活したら残りが全部届く。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { realRelay, flakyRelay, refusingUrl, makeHome, timed, outboxOf, forgetHealth, now, readJ, cleanup } from './helper.mjs';
import { sendMessage } from '../lib/exchange.js';
import { pushToRelay, placedRelays, uncertainRelays } from '../lib/relay.js';
import { readPeer } from '../lib/store.js';
after(cleanup);

test('封筒が8通あっても、止まった中継を待つのは1度だけ。復活したら重複なく全部届く', async () => {
  const live = await realRelay(), bad = await flakyRelay('hang');
  const h = await makeHome([bad.url, live.url]), [a] = h.them; process.env.BUMP_HOME = h.home;
  const peer = await readPeer('peer0'), args = { pairId: 'peer0', peerDeviceId: a.id.device_id }, ids = [];
  for (let i = 0; i < 8; i++) ids.push((await sendMessage({ identity: h.me, peer, pairId: 'peer0', body: `n${i}`, now })).envelope.envelope_id);
  const q = await timed(() => pushToRelay({ ...args, quick: true }));
  assert.ok(q.ms < 3000, `quick ${q.ms}`); assert.equal(q.value, 8);
  assert.deepEqual((await live.held(a.id.device_id)).sort(), [...ids].sort());
  const full = await timed(() => pushToRelay(args));
  assert.ok(full.ms < 20_000, `full ${full.ms}`);                      // 8通×15秒にならない
  assert.equal((await outboxOf(a)).length, 8); assert.equal(bad.hits, 1);
  const skip = await timed(() => pushToRelay(args)); assert.ok(skip.ms < 1000, 'resting relay is skipped'); assert.equal(bad.hits, 1);
  bad.mode = 'ok'; await forgetHealth(h);
  await Promise.all([pushToRelay(args), pushToRelay(args)]);              // 同時に2つ動いても
  assert.deepEqual((await bad.held(a.id.device_id)).sort(), [...ids].sort());
  assert.equal(bad.hits, 1 + 8);                                          // 同じ封筒を2度置かない
  assert.equal((await outboxOf(a)).length, 0);
  for (const id of ids) { assert.equal((await placedRelays('peer0', id)).length, 2); assert.deepEqual(await uncertainRelays('peer0', id), []); }
});

test('すぐ断られる中継は休ませず、どこにも置けなければ失敗を伝える', async () => {
  const url = await refusingUrl(), h = await makeHome([url]), [a] = h.them; process.env.BUMP_HOME = h.home;
  await sendMessage({ identity: h.me, peer: await readPeer('peer0'), pairId: 'peer0', body: 'x', now });
  await assert.rejects(pushToRelay({ pairId: 'peer0', peerDeviceId: a.id.device_id }), /relay put failed \(1\)/);
  assert.equal((await outboxOf(a)).length, 1); assert.equal(await readJ(join(h.home, 'relay-health.json')), null);
});
