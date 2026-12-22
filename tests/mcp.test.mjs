// MCP の道具：縁が16本あっても、止まった中継1つで待たされない。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { realRelay, flakyRelay, makeHome, tool, timed, readJ, outboxOf, cleanup } from './helper.mjs';
after(cleanup);

test('engaged・read・send がすぐ返り、受領は1通', async () => {
  const live = await realRelay(), bad = await flakyRelay('hang');
  const h = await makeHome([bad.url, live.url], 16), a = h.them[3];
  const L = await a.post(live.url, '本文');
  const e = await timed(() => tool(h, 'bump_engaged', {}));
  assert.ok(e.ms < 5000, `engaged ${e.ms}`); assert.equal(e.value.pairs.length, 16); assert.equal(e.value.relay_notice, undefined);
  assert.equal(e.value.pairs.find((p) => p.pair === 'peer3').unread, 1);
  const r = await timed(() => tool(h, 'bump_read', { pair: 'peer3' }));
  assert.ok(r.ms < 6000, `read ${r.ms}`); assert.equal(r.value.messages.at(-1).text, '本文');
  assert.deepEqual(await readJ(join(a.base, 'opened.json')), [L.msg.id]);
  assert.equal((await readJ(join(a.base, 'triage.json')))[L.msg.id], 'applied');
  assert.equal((await live.held(a.id.device_id)).length, 1);
  await tool(h, 'bump_read', { pair: 'peer3' }); assert.equal((await live.held(a.id.device_id)).length, 1);
  const s = await timed(() => tool(h, 'bump_send', { pair: 'peer5', body: 'hi' }));
  assert.ok(s.ms < 5000, `send ${s.ms}`); assert.ok(s.value.placed); assert.equal(s.value.queued, undefined);
  assert.equal((await live.held(h.them[5].id.device_id)).length, 1);
});

test('全部の中継が止まっている時は、預かったことを伝え、手元の分で答える', async () => {
  const bad = await flakyRelay('hang'), h = await makeHome([bad.url], 2);
  const s = await timed(() => tool(h, 'bump_send', { pair: 'peer0', body: 'hi' }));
  assert.ok(s.ms < 9000, `send ${s.ms}`); assert.equal(s.value.queued, true); assert.equal((await outboxOf(h.them[0])).length, 1);
  const e = await timed(() => tool(h, 'bump_engaged', {})); assert.ok(e.ms < 9000); assert.ok(e.value.relay_notice); assert.equal(e.value.pairs.length, 2);
});
