// 中継が1つ止まっていても、画面の口と本文がすぐ返ること。既読は相手に1通だけ届くこと。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import { realRelay, flakyRelay, makeHome, startWeb, timed, until, readJ, outboxOf, sleep, cleanup } from './helper.mjs';
after(cleanup);
const FAST = 1000;

test('止まった中継があっても画面はすぐ返り、本文と既読が届く', async () => {
  const live = await realRelay(), dead = await flakyRelay('hang');
  const h = await makeHome([dead.url, live.url], 3), [a] = h.them;   // 止まった方を先頭に
  const L = await a.post(live.url, 'こんにちは');
  const w = await startWeb(h);
  for (const p of ['/api/state', '/api/inbox', '/api/pair?id=peer0', '/api/pending', '/api/inbox?fresh=1']) {
    const r = await timed(() => w.get(p)); assert.ok(r.ms < FAST, `${p} ${r.ms}ms`);
  }
  // 生きている中継の手紙は、止まった中継の時間切れ（15秒）を待たずに出る
  const row = await until(async () => (await w.get('/api/inbox')).find((x) => x.id === L.msg.id), 4000, 'letter');
  assert.equal(row.unread, true); assert.ok(dead.hits > 0);
  const st0 = (await w.get('/api/state')).pairs.find((x) => x.id === 'peer0');
  assert.deepEqual([st0.unread, st0.todo], [1, 1]);
  const r = await timed(() => w.get(`/api/letter?pair=peer0&id=${L.msg.id}`));
  assert.ok(r.ms < FAST, `letter ${r.ms}ms`); assert.equal(r.value.body, 'こんにちは');
  assert.equal((await w.get('/api/state')).pairs.find((x) => x.id === 'peer0').unread, 0);
  await w.get(`/api/letter?pair=peer0&id=${L.msg.id}`);               // 2度目は受領を出さない
  await until(async () => (await live.held(a.id.device_id)).length === 1, 4000, 'receipt on live relay');
  await sleep(300);
  assert.equal((await live.held(a.id.device_id)).length, 1);
  assert.equal((await outboxOf(a)).length, 1);                          // 止まった中継の分は残る
  // 断り・返事もすぐ返る
  const d = await timed(() => w.post('/api/decline', { pair: 'peer0', id: L.msg.id, reason: 'x' })); assert.ok(d.ms < FAST, `decline ${d.ms}`);
  const s = await timed(() => w.post('/api/send', { id: 'peer1', body: 'hi' }));
  assert.ok(s.ms < 3000, `send ${s.ms}`); assert.equal(s.value.delivered, true);
});

test('全部の中継が止まっていても、手元の手紙は読める', async () => {
  const dead = await flakyRelay('hang'), h = await makeHome([dead.url], 1), [a] = h.them;
  const L = a.letter('手元にある手紙');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(a.base, 'messages', `${L.msg.id}.msg.json`), JSON.stringify(L.msg));
  const w = await startWeb(h);
  const s = await timed(() => w.get('/api/state')); assert.ok(s.ms < FAST); assert.equal(s.value.pairs[0].unread, 1);
  const r = await timed(() => w.get(`/api/letter?pair=peer0&id=${L.msg.id}`)); assert.ok(r.ms < FAST); assert.equal(r.value.body, '手元にある手紙');
  await until(async () => (await outboxOf(a)).length === 1, 3000, 'receipt kept in outbox');
  assert.deepEqual(await readJ(join(a.base, 'opened.json')), [L.msg.id]);
  assert.ok((await readdir(a.base)).every((f) => !f.includes('.tmp-') && !f.endsWith('.lock')), 'no leftovers');
});
