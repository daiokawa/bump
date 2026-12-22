// 中継との HTTP。fetch を使わないのは、失敗した時に「つながる前だったか」を知るため。
//  - つながる前に失敗した → 封筒は中継に届いていない（取り消しで、その中継を気にしなくてよい）
//  - つながった後に失敗した → 届いたかもしれない（err.reached = true）
// 待つ時間も分ける。止まっている中継は数秒で見切り、遅い回線で大きな封筒を送る時は待つ。
import http from 'node:http';
import https from 'node:https';

export const CONNECT_MS = 5_000;      // つながるまで（名前引き・TCP・TLS）
const IDLE_MS = 15_000;               // つながった後、何も流れない時間
const TOTAL_MS = 60_000;              // 1回の全体
const MAX_RESPONSE = 32 * 1024 * 1024;

export function relayRequest(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let reached = false, over = false, connectT, totalT;
    const end = (fn, v) => { if (over) return; over = true; clearTimeout(connectT); clearTimeout(totalT); fn(v); };
    const fail = (e) => end(reject, Object.assign(e instanceof Error ? e : new Error(String(e)), { network: true, reached, tookMs: Date.now() - started }));
    let req;
    try {
      const u = new URL(url), tls = u.protocol === 'https:';
      const data = body === undefined ? null : Buffer.from(body, 'utf8');
      req = (tls ? https : http).request(u, { method, agent: false, headers: { ...headers, ...(data ? { 'content-length': data.length } : {}) } });
      const drop = (why) => { fail(new Error(why)); req.destroy(); };
      connectT = setTimeout(() => drop('relay connect timeout'), CONNECT_MS);
      totalT = setTimeout(() => drop('relay timeout'), TOTAL_MS);
      req.on('socket', (s) => s.once(tls ? 'secureConnect' : 'connect', () => {
        reached = true; clearTimeout(connectT);
        s.setTimeout(IDLE_MS, () => drop('relay timeout'));
      }));
      req.on('response', (res) => {
        const chunks = []; let n = 0;
        res.on('data', (c) => { n += c.length; if (n > MAX_RESPONSE) return drop('relay response too large'); chunks.push(c); });
        res.on('end', () => (res.complete ? end(resolve, { status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }) : fail(new Error('relay response cut off'))));
        res.on('error', fail);
        res.on('aborted', () => fail(new Error('relay response cut off')));
      });
      req.on('error', fail);
      req.end(data || undefined);
    } catch (e) { fail(e); }
  });
}
