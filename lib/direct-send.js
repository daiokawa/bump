// 直接渡す（送る側）。接続を持っているのは常駐だけなので、画面・MCP・常駐のどれも、常駐の受け口
// （<BUMP_HOME>/direct/sock）に「この封筒を渡して」と頼む。常駐がいない・相手とつながっていない時は
// すぐ戻り、呼び出し側が今までどおり中継に置く。
import { connect } from 'node:net';
import { join } from 'node:path';
import { directDir, directEnabled } from './direct-key.js';
import { readLines, line } from './lines.js';

export const DIRECT = 'direct';        // 封筒の控え（.relays.json／.maybe.json）で、中継の住所の代わりに書く名前
export const sockPath = () => join(directDir(), 'sock');
const QUICK_MS = 1_500, SLOW_MS = 15_000, LIVE_MS = 500;

// 返り値：つながっていれば { give(id) → 'ok'｜'no'（渡していない）｜'maybe'（渡せたか分からない）, close() }。だめなら null。
export function openDirect(pairId, { quick = false } = {}) {
  if (!directEnabled()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const s = connect(sockPath()), waiting = new Map();
    let settled = false;
    const end = () => { clearTimeout(t); s.destroy(); if (!settled) { settled = true; resolve(null); } for (const f of waiting.values()) f('maybe'); waiting.clear(); };
    const t = setTimeout(end, LIVE_MS);
    s.on('error', end); s.on('close', end);
    s.on('connect', () => s.write(line({ pair: pairId })));
    readLines(s, 4096, (m) => {
      if (!settled) {
        if (m.live !== true) return end();
        clearTimeout(t); settled = true;
        const until = Date.now() + (quick ? QUICK_MS : SLOW_MS);
        return resolve({ close: end, give: (id) => new Promise((r) => {
          if (s.destroyed || Date.now() >= until) return r('no');
          const done = (v) => { clearTimeout(w); waiting.delete(id); r(v); };
          const w = setTimeout(done, until - Date.now(), 'maybe');
          waiting.set(id, done); s.write(line({ give: id }));
        }) });
      }
      const f = waiting.get(m.id); if (f) f(['ok', 'no'].includes(m.result) ? m.result : 'maybe');
    }, end);
  });
}
