// 常駐：起動前に届いていた手紙も知らせる。中継が復活したら、残っていた手紙が流れる。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { realRelay, flakyRelay, makeHome, start, until, now, outboxOf, forgetHealth, cleanup } from './helper.mjs';
import { sendMessage } from '../lib/exchange.js';
import { readPeer } from '../lib/store.js';
after(cleanup);

test('通知と再送', async () => {
  const live = await realRelay(), bad = await flakyRelay('hang');
  const h = await makeHome([bad.url, live.url], 4), [a, b] = h.them; process.env.BUMP_HOME = h.home;
  await a.post(live.url, '起動前'); 
  for (const t of [a, b]) await sendMessage({ identity: h.me, peer: await readPeer(t.pair), pairId: t.pair, body: 'x', now });
  const d = start(['bin/bump.js', 'daemon', '--every', '1000'], h.env);
  await until(() => /peer0/.test(d.out) && /📬/.test(d.out), 25_000, 'notice for the letter that arrived before start');
  await until(async () => (await live.held(b.id.device_id)).length === 1, 25_000, 'push to live');
  assert.equal(d.out.match(/📬/g).length, 1);
  bad.mode = 'ok'; await forgetHealth(h);
  await until(async () => (await outboxOf(a)).length + (await outboxOf(b)).length === 0, 40_000, 'resend after recovery');
  assert.equal((await bad.held(a.id.device_id)).length, 1); assert.equal((await bad.held(b.id.device_id)).length, 1);
});
