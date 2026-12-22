// プロセスをまたぐ排他。画面のサーバー・常駐・MCP の道具は別々のプロセスなので、ファイルで取る。
// 持ち主（プロセス番号と合言葉）を書き終えた一時ファイルを link で置く：link は置き先があれば失敗するので、
// 先に置けた側だけが進み、置かれたロックには必ず持ち主が書いてある。
// 外す時は自分の合言葉の時だけ外す。持ち主のプロセスが居ない・中身が読めないロックは、残りとみなして外す。
// 同じプロセスの中で同じロックを入れ子に取らないこと（待ち続けて止まる）。
import { link, unlink, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function owner(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { return e.code === 'ENOENT' ? null : {}; } }
// staleMs: これより古いロックも残りとみなす（番号が別のプロセスに使い回されて、いつまでも外れないのを防ぐ）。0なら見ない
const isStale = (o, staleMs) => !o.pid || !alive(o.pid) || (staleMs > 0 && Date.now() - (o.at || 0) > staleMs);

// 残りのロックを外す。外す処理は一度に1つだけ（<ロック>.recover を同じく link で取る）。外す直前に
// 今のロックをもう一度読み、まだ残りである時だけ消す。残りのロックがある間は誰も新しく取れないので、
// 読んでから消すまでの間に他の処理のロックへ入れ替わることはない。
async function clearStale(path, me, staleMs) {
  const rl = `${path}.recover`, tmp = `${rl}.${me.token}`;
  await writeFile(tmp, JSON.stringify(me));
  try {
    try { await link(tmp, rl); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let o = {}; try { o = JSON.parse(await readFile(rl, 'utf8')); } catch {}
      if (!o.pid || !alive(o.pid)) await unlink(rl).catch(() => {});   // 外す途中で落ちた処理の残り
      return;
    }
    try {
      const cur = await owner(path);
      if (cur && isStale(cur, staleMs)) await unlink(path).catch(() => {});
    } finally { await unlink(rl).catch(() => {}); }
  } finally { await unlink(tmp).catch(() => {}); }
}

export async function withFileLock(path, fn, { waitMs = 15_000, staleMs = 120_000, pollMs = 15, busy = 'lock busy' } = {}) {
  const me = { pid: process.pid, token: randomBytes(8).toString('hex'), at: Date.now() };
  const tmp = `${path}.${me.token}`;
  await writeFile(tmp, JSON.stringify(me));
  const until = Date.now() + waitMs;
  try {
    for (;;) {
      try { await link(tmp, path); break; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const o = await owner(path);
        if (o && isStale(o, staleMs)) { await clearStale(path, me, staleMs); continue; }
        if (Date.now() > until) throw new Error(busy);
        await new Promise((r) => setTimeout(r, pollMs + Math.random() * pollMs));
      }
    }
  } finally { await unlink(tmp).catch(() => {}); }
  try { return await fn(); } finally {
    const o = await owner(path);
    if (o && o.token === me.token) await unlink(path).catch(() => {});
  }
}
