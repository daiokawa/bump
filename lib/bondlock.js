// 縁を結ぶ・作り直す・解く処理、承認待ちの印と申し込みの保存の排他。画面のサーバーと常駐は別のプロセスなので、
// ファイルで取る。持ち主（プロセス番号と合言葉）を書き終えた一時ファイルを link で置く：link は置き先が
// あれば失敗するので、先に置けた側だけが進み、置かれたロックには必ず持ち主が書いてある。
// 外す時は自分の合言葉の時だけ外す。持ち主のプロセスが居ない・中身が読めないロックは、残りとみなして外す。
// 中継への通信はこの外で行う。同じプロセスの中で入れ子に取らないこと（待ち続けて止まる）。
import { link, unlink, readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { root } from './paths.js';

const lockPath = () => join(root(), 'bond.lock.json');
const WAIT_MS = 15_000;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function owner() { try { return JSON.parse(await readFile(lockPath(), 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : {}; } }

// 残りのロックを外す。読んだ中身と同じものだけを横へ移してから消す（その間に取り直された新しいロックは消さない）。
async function clearStale(seen) {
  const aside = `${lockPath()}.stale-${randomBytes(4).toString('hex')}`;
  try { await rename(lockPath(), aside); } catch { return; }
  let got = {}; try { got = JSON.parse(await readFile(aside, 'utf8')); } catch {}
  // 読んだ後に別の処理が取り直していた（持ち主が生きている）なら戻す
  if (got.token !== seen.token && got.pid && alive(got.pid)) { try { await link(aside, lockPath()); } catch {} }
  await unlink(aside).catch(() => {});
}

export async function withBondLock(fn) {
  await mkdir(root(), { recursive: true });
  const me = { pid: process.pid, token: randomBytes(8).toString('hex') };
  const tmp = `${lockPath()}.${me.token}`;
  await writeFile(tmp, JSON.stringify(me));
  const until = Date.now() + WAIT_MS;
  try {
    for (;;) {
      try { await link(tmp, lockPath()); break; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const o = await owner();
        if (o && (!o.pid || !alive(o.pid))) { await clearStale(o); continue; }
        if (Date.now() > until) throw new Error('bond lock busy');
        await new Promise((r) => setTimeout(r, 40 + Math.random() * 40));
      }
    }
  } finally { await unlink(tmp).catch(() => {}); }
  try { return await fn(); } finally {
    const o = await owner();
    if (o && o.token === me.token) await unlink(lockPath()).catch(() => {});
  }
}
