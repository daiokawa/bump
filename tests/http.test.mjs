// 中継との HTTP：失敗した時に、つながる前だったかを正しく言うこと。
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createServer as tcp } from 'node:net';
import { createServer } from 'node:http';
import { relayRequest } from '../lib/relay-http.js';
import { refusingUrl, timed, cleanup } from './helper.mjs';
after(cleanup);
const listen = (s) => new Promise((r) => s.listen(0, '127.0.0.1', () => r(s.address().port)));
const failure = (u, o) => relayRequest(u, o).then(() => assert.fail('should fail'), (e) => e);

test('つながらない・答えない・途中で切れる・ふつう', async () => {
  const mute = tcp(() => {}), cut = createServer((q, r) => { r.writeHead(200, { 'content-length': 100 }); r.write('abc'); setTimeout(() => r.destroy(), 50); });
  const ok = createServer((q, r) => { let n = 0; q.on('data', (c) => { n += c.length; }); q.on('end', () => { r.writeHead(201); r.end(`${q.method} ${n} 日本`); }); });
  const [m, c, o] = await Promise.all([mute, cut, ok].map(listen));
  const [refused, noTls, noAnswer, half, good] = await Promise.all([refusingUrl().then(failure), timed(() => failure(`https://127.0.0.1:${m}/`)),
    timed(() => failure(`http://127.0.0.1:${m}/`, { method: 'POST', body: 'x' })), failure(`http://127.0.0.1:${c}/`), relayRequest(`http://127.0.0.1:${o}/`, { method: 'POST', body: 'あ' })]);
  assert.equal(refused.reached, false); assert.ok(refused.tookMs < 1000);
  assert.equal(noTls.value.reached, false); assert.ok(noTls.ms > 4500 && noTls.ms < 7000, `${noTls.ms}`);
  assert.equal(noAnswer.value.reached, true); assert.ok(noAnswer.ms > 14_000 && noAnswer.ms < 18_000);
  assert.equal(half.reached, true);
  assert.deepEqual(good, { status: 201, text: 'POST 3 日本' });
  for (const s of [mute, cut, ok]) s.close(); process.exitCode ||= 0; setTimeout(() => process.exit(), 200).unref();
});
