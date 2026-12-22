// 縁を結ぶ・作り直す・解く処理、承認待ちの印と申し込みの保存の排他（取り方は filelock.js）。
// 中継への通信はこの外で行う。同じプロセスの中で入れ子に取らないこと（待ち続けて止まる）。
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { root } from './paths.js';
import { withFileLock } from './filelock.js';

export async function withBondLock(fn) {
  await mkdir(root(), { recursive: true });
  return withFileLock(join(root(), 'bond.lock.json'), fn, { staleMs: 0, pollMs: 40, busy: 'bond lock busy' });
}
