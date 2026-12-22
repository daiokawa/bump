// 画面と MCP が同時に印を付けても、片方の印が消えないこと。残ったロックで止まらないこと。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile, readdir, stat, chmod } from 'node:fs/promises';
import { makeHome, start, readJ, timed, cleanup } from './helper.mjs';
import { writeJson } from '../lib/store.js';
import { withFileLock } from '../lib/filelock.js';
import { markOpened } from '../lib/marks.js';
after(cleanup);

test('4つのプロセスが100件ずつ書いても全部残る', async () => {
  const h = await makeHome([]), base = h.them[0].base;
  const ps = [0, 1, 2, 3].map((k) => start(['tests/marks-worker.mjs', String(k)], h.env)); await Promise.all(ps.map((p) => p.done));
  assert.deepEqual(ps.map((p) => p.err), ['', '', '', '']);
  assert.equal(new Set(await readJ(join(base, 'opened.json'))).size, 101);
  assert.equal(Object.keys(await readJ(join(base, 'triage.json'))).length, 100);
  assert.equal(ps.map((p) => p.out).join(''), 'S');                       // 「初めて開いた」は1人だけ
  assert.deepEqual((await readdir(base)).filter((f) => /lock|tmp/.test(f)), []);
});

test('落ちたプロセス・古すぎるロックは外れる', async () => {
  const h = await makeHome([]); process.env.BUMP_HOME = h.home;
  const f = join(h.them[0].base, 'opened.json.lock');
  for (const o of ['{"pid":999999,"token":"x"}', '', JSON.stringify({ pid: process.pid, token: 'x', at: Date.now() - 200_000 })]) {
    await writeFile(f, o); const r = await timed(() => markOpened('peer0', [`${Math.random()}`])); assert.ok(r.ms < 1000);
  }
  await writeFile(f, JSON.stringify({ pid: process.pid, token: 'x', at: Date.now() }));
  await assert.rejects(withFileLock(f, () => {}, { waitMs: 200 }), /lock busy/);
});

test('置き換えても権限は変わらない', async () => {
  const h = await makeHome([]), f = join(h.home, 's.json'); await writeJson(f, { a: 1 }); await chmod(f, 0o600); await writeJson(f, { a: 2 });
  assert.equal((await stat(f)).mode & 0o777, 0o600); assert.deepEqual(await readJ(f), { a: 2 });
});
