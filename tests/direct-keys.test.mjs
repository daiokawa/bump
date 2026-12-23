// 直接渡す時の鍵：知らない鍵は断る。手紙で覚えた相手とだけつながり、縁を解いたら切る。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { realRelay, start, until, tool, readJ, sleep } from './helper.mjs';
import { net, couple, daemon, using, finish } from './direct-helper.mjs';
import { openDirect } from '../lib/direct-send.js';
after(finish);

test('知らない鍵は断る。手紙で鍵を覚え、縁を解いたら切る', async () => {
  const live = await realRelay(), { a, b, ka, kb } = await couple([live.url]);
  const forget = async (h, n) => { const f = join(h.home, 'pairs', n, 'peer.json'), p = await readJ(f); delete p.direct; delete p.direct_at; await writeFile(f, JSON.stringify(p)); };
  await forget(a, 'bob'); await forget(b, 'ann');
  const da = daemon(a); start(['bin/bump.js', 'daemon', '--every', '1000'], b.env);
  await until(() => /watching/.test(da.out), 10_000); await sleep(1500);
  const stranger = net.createNode(); const s = stranger.connect(Buffer.from(ka, 'hex')); let opened = false; s.on('open', () => { opened = true; });
  await new Promise((r) => { s.on('error', () => {}); s.on('close', r); }); assert.equal(opened, false);
  await tool(a, 'bump_send', { pair: 'bob', body: '鍵を添えた手紙' });
  await until(async () => (await readJ(join(b.home, 'pairs/ann/peer.json'))).direct === ka, 10_000, 'learned key');
  await tool(b, 'bump_send', { pair: 'ann', body: 'こちらの鍵' });
  await tool(a, 'bump_engaged', {});
  assert.equal((await readJ(join(a.home, 'pairs/bob/peer.json'))).direct, kb);
  await until(() => /connected/.test(da.out), 30_000, 'link after exchange');
  await using(a, async () => { const { rename } = await import('node:fs/promises'); const f = join(a.home, 'pairs/bob/peer.json'); await rename(f, f + '.off');
    await until(async () => { const d = await openDirect('bob'); d?.close(); return !d; }, 25_000, 'link dropped'); });
});
