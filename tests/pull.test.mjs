// 取り込み：止まった中継のカーソルは進まず、復活したら、そこにだけあった手紙も届く。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { realRelay, flakyRelay, makeHome, timed, forgetHealth, now, readJ, cleanup } from './helper.mjs';
import { pullInbox } from '../lib/intake.js';
import { readdir, writeFile } from 'node:fs/promises';
import { signedBundle, generateIdentity } from '../lib/crypto.js';
import { postConnectRequest } from '../lib/relay.js';
import { listPending } from '../lib/connect.js';
after(cleanup);

test('届く分は届き、止まった中継の分は復活後に届く。両方にある手紙は1通', async () => {
  const live = await realRelay(), bad = await flakyRelay('hang');
  const h = await makeHome([bad.url, live.url], 2), [a, b] = h.them; process.env.BUMP_HOME = h.home;
  const run = (quick) => pullInbox({ identity: h.me, now, quick });
  const count = async (t) => (await readdir(join(t.base, 'messages'))).length;
  const both = await a.post(live.url, '両方');
  bad.mode = 'ok'; const { put } = await import('./helper.mjs');
  await put(bad.url, h.me.device_id, both.env); await b.post(bad.url, '止まった方だけ'); bad.mode = 'hang';
  // 縁のない相手からの接続リクエスト
  const x = generateIdentity(); const bundle = signedBundle(x, now(), 600, { name: 'X', kind: 'connect-request' });
  process.env.MM_RELAY_URL = live.url;
  await postConnectRequest({ toDeviceId: h.me.device_id, envelopeId: 'req-1', payload: bundle }); delete process.env.MM_RELAY_URL;

  const q = await timed(() => run(true)); assert.ok(q.ms < 3000, `quick ${q.ms}`);
  assert.equal(await count(a), 1); assert.equal(await count(b), 0);
  assert.equal((await listPending()).length, 1);
  const cur = await readJ(join(h.home, 'relay-cursors.inbox.json')); assert.equal(cur[live.url], 2); assert.equal(bad.url in cur, false);
  const f = await timed(() => run(false)); assert.ok(f.ms < 20_000);
  const s = await timed(() => run(false)); assert.ok(s.ms < 1000, 'resting relay is skipped');
  bad.mode = 'ok'; await forgetHealth(h); await run(false);
  assert.equal(await count(a), 1); assert.equal(await count(b), 1);
  assert.equal((await listPending()).length, 1);
  assert.equal((await readJ(join(h.home, 'relay-cursors.inbox.json')))[bad.url], 2);
});

test('カーソルが中継より先にいる時は取り直す（巻き戻り）', async () => {
  const live = await realRelay(), h = await makeHome([live.url]), [a] = h.them; process.env.BUMP_HOME = h.home;
  await writeFile(join(h.home, 'relay-cursors.inbox.json'), JSON.stringify({ [live.url]: 500 }));
  await a.post(live.url, 'x'); await pullInbox({ identity: h.me, now });
  assert.equal((await readdir(join(a.base, 'messages'))).length, 1);
  assert.equal((await readJ(join(h.home, 'relay-cursors.inbox.json')))[live.url], 1);
});
