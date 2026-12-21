// bump 配線盤：つながり方の見える化（2026-11-28）。console.js の後に読む。
// - 合言葉が合って自動でつながった相手を、左上のカードで知らせる（心当たりがなければその場で解ける）
// - こちらから送ったつながりが、まだ相手の bump に届いていない（＝片側だけの縁）ことを連絡先に出し、もう一度送れる
// - 「つながる」の小窓に、自分のリンクからつながった方を出す
// - 貼り付けでつなぐ時も、自分の名前が空なら先に決めてもらう（名無しで相手に届かないように）

Object.assign(I18N_JA, {
  "This request came through your invite link. A link can be forwarded, so approve if you know the name.": "あなたの招待リンクから届いた申し込みです。リンクは転送されることもあるので、名前に心当たりがあれば承認してください。",
  "⚠ The key differs from {name}, who you are already connected with": "⚠ つながっている {name} さんと鍵が違います",
  "This request cannot change your current bond with {name}. If {name} set up bump again, ask them directly. If you do not know it, decline.": "この申し込みを承認しても、{name} さんとの今の縁は変わりません。{name} さんが bump を入れ直した場合は、本人に直接確かめてください。心当たりがなければ断ってください。",
  "⚠ Another device also used the same link": "⚠ 同じリンクを別の端末も使っています",
  "Already connected.": "もうつながっています。",
  "Request sent. You are connected once they approve.": "申し込みを送りました。相手が承認すると、つながります。",
  'Connected automatically: {n}': '自動でつながりました：{n}件',
  '{name} used your invite ({at})': '{name} さんがあなたの招待からつながりました（{at}）',
  'Through your invite link': '招待リンクの合言葉が合いました',
  'Through the package you handed over': '渡したパッケージの合言葉が合いました',
  '⚠ Another device also used the same link. If you do not know this person, release the bond.': '⚠ 同じリンクを別の端末も使っています。心当たりがなければ、縁を解いてください。',
  'Got it': '確認しました',
  'I do not know them': '心当たりがない',
  'Release the bond with {name} and block them? Their letters so far stay in your history.': '{name} さんとの縁を解いて、ブロックしますか？これまでの手紙は履歴に残ります。',
  'Release and block': '解いてブロックする',
  'Released and blocked.': '縁を解いて、ブロックしました。',
  'Requested': '申請中',
  'Waiting for a reply from {name}': '{name} さんからの応答を待っています',
  'You connected at {at}. Until their bump receives it, only your side has this bond, and your letters wait on the relay. If this stays for a long time, send it again.': '{at} につながりを送りました。相手の bump が受け取るまでは、この縁はこちら側にしかなく、送った手紙は中継で待っています。長くこのままなら、もう一度送ってください。',
  'The request could not be sent. Send it again.': '申し込みを送れませんでした。もう一度送ってください。',
  'Send the request again': 'もう一度送る',
  'Sent the request again.': 'もう一度送りました。',
  'Connected through your link': 'あなたのリンクからつながった方',
  '{name} (connected)': '{name}（つながりました）',
  '{name} (waiting for your approval)': '{name}（あなたの承認待ち）',
  '{name} (released)': '{name}（解いた縁）',
  'Your name (shown to them)': 'あなたの名前（相手の画面に出ます）',
  'Enter your name first. It is shown to them.': '先にあなたの名前を入れてください。相手の画面に出ます。',
});

// --- 自動でつながった相手 ---
async function refreshAuto() {
  let list = []; try { list = await (await fetch('/api/auto')).json(); } catch { return; }
  const box = $('autoBox'); box.textContent = '';
  if (!list.length) { box.style.display = 'none'; return; }
  box.style.display = '';
  const hd = el('div', 'pend-hd'); hd.style.background = 'var(--green)'; hd.textContent = tf('Connected automatically: {n}', { n: list.length }); box.append(hd);
  list.forEach((a) => {
    const row = el('div', 'pend-row');
    const n = el('div', 'pend-name'); n.style.whiteSpace = 'normal'; n.textContent = tf('{name} used your invite ({at})', { name: a.name || a.pair, at: ts(a.at) }); row.append(n);
    const d = el('div', 'pend-sub');
    if (a.conflict) { d.textContent = t('⚠ Another device also used the same link. If you do not know this person, release the bond.'); d.style.color = 'var(--red)'; }
    else { d.textContent = t(a.via === 'invite' ? 'Through the package you handed over' : 'Through your invite link'); d.style.color = 'var(--green)'; }
    row.append(d);
    const btns = el('div', 'pend-btns');
    const no = el('button', 'pend-no'); no.textContent = t('I do not know them');
    no.onclick = async () => {
      const r = await askModal({ title: tf('Release the bond with {name} and block them? Their letters so far stay in your history.', { name: a.name || a.pair }),
        actions: [{ label: t('Release and block'), value: 1, kind: 'danger' }] });
      if (!r) return;
      try { await postJson('/api/auto/undo', { pair: a.pair, at: a.at }); toast(t('Released and blocked.')); } catch (e) { toast(e.message, 'err'); }
      refreshAuto(); loadList(); renderMain();
    };
    const ok = el('button', 'pend-ok'); ok.style.background = 'var(--green)'; ok.textContent = t('Got it');
    ok.onclick = async () => { ok.disabled = true; try { await postJson('/api/auto/ok', { pair: a.pair, at: a.at }); } catch {} refreshAuto(); };
    if (a.undoable) btns.append(no); btns.append(ok); row.append(btns); box.append(row);   // 対応が確かめられない知らせは「確認しました」だけ
  });
}
// 申し込みの欄を描き直すたびに、自動でつながった欄も描き直す（同じ周期で十分）。
{ const orig = refreshPending; refreshPending = async (...a) => { await orig(...a); refreshAuto(); }; }
refreshAuto();

// --- こちらから申し込んで、相手の承認待ちの縁 ---
// 連絡先の詳細（console.js の pair の画面）から呼ばれる。普段は名前の横の「申請中」だけを出し、
// 送れなかった時と、送ってから1日たっても相手が受け取らない時だけ、この案内と「もう一度送る」を出す。
const AWAIT_NUDGE_MS = 24 * 3600 * 1000;
function awaitingCard(P, pairId) {
  if (!P.awaiting) return null;
  const last = Date.parse(P.awaiting.resent_at || P.awaiting.since) || 0;
  if (P.awaiting.sent && Date.now() - last < AWAIT_NUDGE_MS) return null;
  const c = el('div', 'card2'); c.style.borderColor = '#f2c38b'; c.style.background = '#fff8ef';
  const h = el('h4'); h.textContent = tf('Waiting for a reply from {name}', { name: P.label || pairId }); c.append(h);
  const d = el('div'); d.style.cssText = 'font-size:12.5px;line-height:1.85;color:var(--muted)';
  d.textContent = P.awaiting.sent ? tf('You connected at {at}. Until their bump receives it, only your side has this bond, and your letters wait on the relay. If this stays for a long time, send it again.', { at: ts(P.awaiting.resent_at || P.awaiting.since) })
    : t('The request could not be sent. Send it again.');
  if (!P.awaiting.sent) d.style.color = 'var(--red)';
  const b = el('button', 'btn apply'); b.style.cssText = 'margin-top:10px;padding:9px 15px;font-size:13px;min-width:0'; b.textContent = t('Send the request again');
  b.onclick = async () => { b.disabled = true; try { await postJson('/api/connect/resend', { id: pairId }); toast(t('Sent the request again.')); renderMain(); } catch (e) { toast(e.message, 'err'); b.disabled = false; } };
  c.append(d, b); return c;
}

// --- 「つながる」の小窓：自分のリンクからつながった方 ---
async function renderRecentInvites() {
  const box = $('recentInv'); if (!box) return; box.textContent = '';
  let d = {}; try { d = await (await fetch('/api/invites/recent')).json(); } catch { return; }
  const used = Array.isArray(d.used) ? d.used : [];
  if (!used.length) return;
  const h = el('div', 'ilabel'); h.style.marginTop = '14px'; h.textContent = t('Connected through your link'); box.append(h);
  const r = el('div', 'exp'); r.style.margin = '2px 0';
  r.textContent = used.map((u) => tf(u.state === 'connected' ? '{name} (connected)' : u.state === 'pending' ? '{name} (waiting for your approval)' : '{name} (released)', { name: u.name })).join('、');
  box.append(r);
}
{ const orig = makeInvite; makeInvite = async (...a) => { await orig(...a); renderRecentInvites(); }; }

// --- 貼り付けでつなぐ時の名前 ---
{
  const orig = showPaste;
  showPaste = async (on) => {
    orig(on); if (!on) return;
    const me = await fetch('/api/profile').then((r) => r.json()).catch(() => ({}));
    $('pasteNameRow').style.display = String(me.name || '').trim() ? 'none' : '';
  };
  const go = $('pasteGo'), origGo = go.onclick;
  go.onclick = async () => {
    const row = $('pasteNameRow');
    if (row.style.display !== 'none') {
      const name = $('pasteName').value.trim();
      if (!name) { toast(t('Enter your name first. It is shown to them.'), 'err'); return; }
      try { await postJson('/api/profile', { name }); row.style.display = 'none'; } catch (e) { toast(e.message, 'err'); return; }
    }
    return origGo();
  };
}
