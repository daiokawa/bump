// 1行1つの JSON でやり取りする（直接の接続と、常駐の受け口で使う）。長すぎる行・壊れた行が来たら onBad。
export function readLines(stream, maxBytes, onLine, onBad) {
  let parts = [], size = 0, dead = false;
  const bad = () => { dead = true; parts = []; onBad(); };
  stream.on('data', (chunk) => {
    let rest = Buffer.from(chunk);
    while (!dead && rest.length) {
      const nl = rest.indexOf(10), piece = nl < 0 ? rest : rest.subarray(0, nl);
      size += piece.length; if (size > maxBytes) return bad();
      parts.push(piece);
      if (nl < 0) return;
      const text = Buffer.concat(parts).toString('utf8'); parts = []; size = 0; rest = rest.subarray(nl + 1);
      let v; try { v = JSON.parse(text); } catch { return bad(); }
      if (!v || typeof v !== 'object') return bad();
      onLine(v);
    }
  });
}
export const line = (v) => Buffer.from(JSON.stringify(v) + '\n');
