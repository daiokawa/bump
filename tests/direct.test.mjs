// 直接渡す：中継が1つも動いていなくても、起きた側から声がかかって届く。渡せない時は中継に置く。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { realRelay, refusingUrl, until, timed, tool, now } from './helper.mjs';
import { couple, daemon, bodies, using, finish } from './direct-helper.mjs';
import { sendMessage, unsendMessage } from '../lib/exchange.js';
import { openDirect } from '../lib/direct-send.js';
import { readPeer } from '../lib/store.js';
after(finish);

test('中継が全部止まっていても、相手が起きた時に届く', async () => {
  const { a, b } = await couple([await refusingUrl()]);
  const da = daemon(a); await until(() => /watching/.test(da.out), 10_000);
  await tool(a, 'bump_send', { pair: 'bob', body: '寝ている間の手紙' });
  assert.deepEqual(await bodies(b, 'ann'), []);
  const db = daemon(b);
  const { ms } = await timed(() => until(async () => (await bodies(b, 'ann')).includes('寝ている間の手紙'), 20_000, 'letter after wake'));
  console.log(`# 起動から届くまで ${ms}ms`);
  await until(() => /📬/.test(db.out), 5_000, 'notice');
  // 起きている間は、送った時に届く。画面とAIには「置けた」と返る
  const t = await timed(() => tool(a, 'bump_send', { pair: 'bob', body: 'すぐの手紙' }));
  assert.ok(!t.value.queued, JSON.stringify(t.value));
  await until(async () => (await bodies(b, 'ann')).includes('すぐの手紙'), 2_000, 'instant letter');
  await tool(b, 'bump_send', { pair: 'ann', body: '返事' });
  await until(async () => (await bodies(a, 'bob')).includes('返事'), 2_000, 'reply');
  assert.equal((await readdir(join(a.home, 'pairs/bob/outbox'))).filter((f) => f.endsWith('.env.json')).length, 0);
  // 渡した手紙は「取り消せた」と言わない
  await using(a, async () => { const { msg } = await sendMessage({ identity: a.me, peer: await readPeer('bob'), pairId: 'bob', body: '取り消し', now });
    await until(async () => { const d = await openDirect('bob'); d?.close(); return d; }, 5_000);
    const { pushToRelay } = await import('../lib/relay.js'); await pushToRelay({ pairId: 'bob', relayDir: 'x', peerDeviceId: b.me.device_id });
    assert.equal((await unsendMessage({ identity: a.me, pairId: 'bob', messageId: msg.id, peerDeviceId: b.me.device_id, now })).removed, false); });
});

test('直接渡せた手紙は中継に置かない。相手が止まれば中継に置く', async () => {
  const live = await realRelay(), { a, b } = await couple([live.url]);
  const da = daemon(a), db = daemon(b);
  await until(() => /connected/.test(da.out) && /connected/.test(db.out), 20_000, 'link');
  const before = (await live.held(b.me.device_id)).length;
  await tool(a, 'bump_send', { pair: 'bob', body: '直接' });
  await until(async () => (await bodies(b, 'ann')).includes('直接'), 3_000);
  assert.equal((await live.held(b.me.device_id)).length, before);
  db.ch.kill('SIGKILL'); await db.done;                         // 突然落ちた相手。接続はまだ生きて見える
  const t = await timed(() => tool(a, 'bump_send', { pair: 'bob', body: '留守' }));
  assert.equal((await live.held(b.me.device_id)).length, before + 1); assert.ok(t.ms < 5_000, `${t.ms}ms`);
  daemon(b); await until(async () => (await bodies(b, 'ann')).filter((x) => x === '留守').length === 1, 20_000, 'left at relay');
});
