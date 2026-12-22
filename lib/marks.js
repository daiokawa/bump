// 手紙ごとの印（開いた・済・渡した先・点検結果）。画面と MCP の道具が別のプロセスから同じファイルを
// 書くので、読んで書き戻すまでを必ずロックの中で行う（片方の印が消えないように）。
import { join } from 'node:path';
import { pairPaths } from './paths.js';
import { readJson, updateJson } from './store.js';

const file = (pairId, name) => join(pairPaths(pairId).base, name);
const readMap = async (pairId, name) => { try { return (await readJson(file(pairId, name))) || {}; } catch { return {}; } };

// 開いた（opened.json）＝相手への「読んだ」を返し済みの記録。初めて開いた id だけを返す。
export async function readOpened(pairId) { try { return new Set(await readJson(file(pairId, 'opened.json'))); } catch { return new Set(); } }
export async function markOpened(pairId, ids) {
  let fresh = [];
  await updateJson(file(pairId, 'opened.json'), [], (a) => {
    const s = new Set(Array.isArray(a) ? a : []);
    fresh = [...new Set(ids)].filter((id) => !s.has(id));
    return fresh.length ? [...s, ...fresh] : undefined;
  });
  return fresh;
}

// 済（triage.json）{ [id]: 'applied'|'declined'|'done' } と、渡した先のタブ名（handed.json）。
export const readTriage = (pairId) => readMap(pairId, 'triage.json');
export const readHanded = (pairId) => readMap(pairId, 'handed.json');
export const markTriage = (pairId, id, verdict) => updateJson(file(pairId, 'triage.json'), {}, (t) => ({ ...t, [id]: verdict }));
export const clearTriage = (pairId, id) => updateJson(file(pairId, 'triage.json'), {}, (t) => { if (!(id in t)) return undefined; delete t[id]; return t; });
export const markHanded = (pairId, id, tab) => updateJson(file(pairId, 'handed.json'), {}, (h) => ({ ...h, [id]: String(tab || '').slice(0, 80) }));
// AI が読んだ手紙を済にする。すでに済のもの（確認した・読ませなかった）は書き換えない。
export async function markReadByAi(pairId, ids, tab) {
  let fresh = [];
  await updateJson(file(pairId, 'triage.json'), {}, (t) => {
    fresh = ids.filter((id) => !t[id]);
    for (const id of fresh) t[id] = 'applied';
    return fresh.length ? t : undefined;
  });
  if (tab && fresh.length) await updateJson(file(pairId, 'handed.json'), {}, (h) => { for (const id of fresh) h[id] = tab; return h; });
}

// 点検結果（screen.json）。entries = { [id]: 判定 または (前の値) => 判定 }
export const readScreen = (pairId) => readMap(pairId, 'screen.json');
export const markScreen = (pairId, entries) => updateJson(file(pairId, 'screen.json'), {}, (s) => {
  for (const [id, v] of Object.entries(entries)) s[id] = typeof v === 'function' ? v(s[id]) : v;
  return s;
});
