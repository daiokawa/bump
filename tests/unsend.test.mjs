// 取り消し：消せた時だけ「消せた」と言う。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { realRelay, flakyRelay, refusingUrl, makeHome, sleep, timed, until, now, forgetHealth, outboxOf, cleanup } from './helper.mjs';
import { sendMessage, unsendMessage, readSentStatus } from '../lib/exchange.js';
import { pushToRelay, uncertainRelays } from '../lib/relay.js';
import { readPeer } from '../lib/store.js';
after(cleanup);
const setup = async (urls) => {
  const h = await makeHome(urls), [a] = h.them; process.env.BUMP_HOME = h.home;
  const args = { pairId: 'peer0', peerDeviceId: a.id.device_id };
  const s = await sendMessage({ identity: h.me, peer: await readPeer('peer0'), pairId: 'peer0', body: 'x', now });
  return { h, a, args, env: s.envelope.envelope_id, unsend: () => unsendMessage({ identity: h.me, messageId: s.msg.id, now, ...args }), id: s.msg.id };
};

test('置けた中継から消える。つながらない中継は邪魔をしない', async () => {
  const live = await realRelay(), t = await setup([live.url, await refusingUrl()]);
  await pushToRelay(t.args); assert.equal((await live.held(t.a.id.device_id)).length, 1);
  assert.equal((await t.unsend()).removed, true);
  assert.equal((await live.held(t.a.id.device_id)).length, 0);
  assert.deepEqual((await readSentStatus('peer0'))[t.id], { status: 'unsent' });
  await pushToRelay(t.args); assert.equal((await live.held(t.a.id.device_id)).length, 0);   // 送り直されない
});

test('相手が受け取った後は消せない', async () => {
  const live = await realRelay(), t = await setup([live.url]);
  await pushToRelay(t.args); await fetch(`${live.url}/get?routing_id=${t.a.id.device_id}&after=0`);
  assert.equal((await t.unsend()).removed, false);
});

test('投函する前なら、中継に頼まずに止まる', async () => {
  const t = await setup([await refusingUrl()]);
  assert.equal((await t.unsend()).removed, true); assert.equal((await outboxOf(t.a)).length, 0);
});

test('受け取ったのに返事をしなかった中継にも取り消しが届き、後から頼めば消える', async () => {
  const odd = await flakyRelay('swallow'), t = await setup([odd.url]);
  const p = pushToRelay(t.args).catch((e) => e);
  await until(async () => (await odd.held(t.a.id.device_id)).length === 1, 3000, 'swallowed put');
  assert.deepEqual(await uncertainRelays('peer0', t.env), [odd.url]);      // 送っている最中も「分からない」
  assert.match((await p).message, /relay put failed/);
  assert.deepEqual(await uncertainRelays('peer0', t.env), [odd.url]);
  odd.mode = 'hang';
  // 返事のない間は「消せた」と言わない。長くは待たせない
  const w = await timed(t.unsend); assert.equal(w.value.removed, false); assert.ok(w.ms < 7000, `${w.ms}`);
  odd.mode = 'ok'; await forgetHealth(t.h); await sleep(10);
  assert.equal((await t.unsend()).removed, true); assert.equal((await odd.held(t.a.id.device_id)).length, 0);
});
