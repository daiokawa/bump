// 縁を結ぶ・作り直す処理の排他。画面のサーバーと常駐は別のプロセスなので、ファイルで取る。
// mkdir は「無ければ作る」を1回で行うので、先に作れた側だけが進む。中継への通信はこの外で行う。
// 30秒より古いロックは、落ちたプロセスの残りとみなして外す。
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './paths.js';

const lockDir = () => join(root(), 'bond.lock');
const STALE_MS = 30_000, WAIT_MS = 15_000;

export async function withBondLock(fn) {
  await mkdir(root(), { recursive: true });
  const until = Date.now() + WAIT_MS;
  for (;;) {
    try { await mkdir(lockDir()); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { const s = await stat(lockDir()); if (Date.now() - s.mtimeMs > STALE_MS) { await rm(lockDir(), { recursive: true, force: true }); continue; } } catch {}
      if (Date.now() > until) throw new Error('bond lock busy');
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 40));
    }
  }
  try { return await fn(); } finally { await rm(lockDir(), { recursive: true, force: true }); }
}
