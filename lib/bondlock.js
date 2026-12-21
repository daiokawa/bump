// 縁を結ぶ・作り直す・解く処理と、「相手の承認待ち」の印の書き換えの排他。画面のサーバーと常駐は
// 別のプロセスなので、ファイルで取る。mkdir は「無ければ作る」を1回で行うので、先に作れた側だけが進む。
// 中にプロセス番号と合言葉を書き、外す時は自分の合言葉の時だけ外す（他の処理のロックを消さない）。
// 持ち主のプロセスが居なくなっていれば、残りとみなして外す。中継への通信はこの外で行う。
// 同じプロセスの中で入れ子に取らないこと（待ち続けて止まる）。
import { mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { root } from './paths.js';

const lockDir = () => join(root(), 'bond.lock');
const WAIT_MS = 15_000;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

async function owner() { try { return JSON.parse(await readFile(join(lockDir(), 'owner.json'), 'utf8')); } catch { return null; } }

export async function withBondLock(fn) {
  await mkdir(root(), { recursive: true });
  const me = { pid: process.pid, token: randomBytes(8).toString('hex') };
  const until = Date.now() + WAIT_MS;
  for (;;) {
    try { await mkdir(lockDir()); await writeFile(join(lockDir(), 'owner.json'), JSON.stringify(me)); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const o = await owner();
      // 持ち主が書き終わる前（owner.json が無い）は待つ。持ち主のプロセスが居なければ外して取り直す
      if (o && !alive(o.pid)) { const again = await owner(); if (again && again.token === o.token) await rm(lockDir(), { recursive: true, force: true }); continue; }
      if (Date.now() > until) throw new Error('bond lock busy');
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 40));
    }
  }
  try { return await fn(); } finally {
    const o = await owner();
    if (o && o.token === me.token) await rm(lockDir(), { recursive: true, force: true });
  }
}
