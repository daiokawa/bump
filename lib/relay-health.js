// 応答しない中継を、少しのあいだ飛ばすための控え（<BUMP_HOME>/relay-health.json = { [url]: { until } }）。
// 画面・常駐・MCP の道具（呼ばれるたびに新しいプロセス）で共有するので、ファイルに置く。
// 控えるのは、待たされた末の失敗だけ。すぐ返る失敗（接続拒否・HTTPのエラー）は飛ばす必要がない。
// 飛ばしても手紙は失われない：送る封筒は outbox に残り、受け取りのカーソルは進まない。
import { join } from 'node:path';
import { root } from './paths.js';
import { readJson, updateJson } from './store.js';

const COOLDOWN_MS = 45_000;           // 常駐の間隔（60秒）より短く＝常駐は毎回1度だけ試す
const QUICK_EXTRA_MS = 5 * 60_000;    // 人やAIが返事を待っている処理は、常駐が復活を確かめるまで試さない（常駐が無くてもこの時間で試す）
const SLOW_MS = 1_000;
const path = () => join(root(), 'relay-health.json');
const read = async () => { try { return (await readJson(path())) || {}; } catch { return {}; } };

export async function relayResting(url, { quick = false } = {}) {
  const h = (await read())[url];
  if (!h || typeof h.until !== 'number') return false;
  const left = h.until - Date.now();
  if (left > COOLDOWN_MS) return false;                 // 時計が戻った時などのおかしな値は使わない
  return left + (quick ? QUICK_EXTRA_MS : 0) > 0;
}
export async function noteRelay(url, err) {
  try {
    if (err) { if (err.network && err.tookMs >= SLOW_MS) await updateJson(path(), {}, (m) => ({ ...m, [url]: { until: Date.now() + COOLDOWN_MS } })); return; }
    if ((await read())[url]) await updateJson(path(), {}, (m) => { delete m[url]; return m; });
  } catch {}
}
