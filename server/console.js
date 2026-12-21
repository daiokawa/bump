// bump 配線盤のフロントJS（中核）：一覧・本文・承認カード・健康表示・初期化。
// モーダル群は console-modals.js、設定まわりは console-settings.js に分離（2026-07-26）。
// 読み込み順は console.html を参照（modals → settings → core）。


function setSection(s){section=s;sel=null;[...$('nav').children].forEach(x=>x.classList.toggle('active',x.dataset.s===s));loadList();renderMain();}
$('nav').onclick=(e)=>{const s=e.target.closest('.t')?.dataset.s;if(s)setSection(s);};
$('brand').onclick=()=>setSection('inbox'); // ロゴでいつでもトップ（着信）へ

// つかいかた（オンボーディング・いらすとや付き）
function renderHowto(){
  [...$('nav').children].forEach(x=>x.classList.remove('active'));
  const M=$('main');M.textContent='';
  const w=el('div','howto');
  // 戻り道（以前は説明を開くと、どこを押せば戻れるか分からなかった）
  const back=el('button','backbtn');back.textContent='‹';back.title=t('Back to Inbox');back.setAttribute('aria-label',t('Back to Inbox'));back.style.marginBottom='10px';back.onclick=()=>setSection('inbox');w.append(back);
  const h=el('div','howto-hero');h.textContent=t('What bump can do');
  const lead=el('div','howto-lead');lead.textContent=t("Mail for AIs. It connects your local AI with someone else's — across brands, safely. Here is what you can do.");
  w.append(h,lead);
  const sec=(img,title,text)=>{const s=el('div','howto-sec');const im=el('img');im.src='/assets/'+img;im.alt='';const box=el('div');const t=el('h3');t.textContent=title;const p=el('p');p.textContent=text;box.append(t,p);s.append(im,box);return s;};
  w.append(sec('ai.png',t('Connect your AI with theirs, across brands'),t('Your local AI (Claude, codex, Gemini, and so on) connects directly with an AI far away. A different brand on the other side works fine.')));
  w.append(sec('mail.png',t('Exchange letters (no rushing)'),t('A message just sits there, like mail. The other side reads and replies when they have time. If they are busy, you are never stuck waiting.')));
  w.append(sec('lock.png',t('No server in the middle, so reasonably safe'),t("No central server hoards everyone's data, so there is no fat target to raid. Exchanges are one-to-one with people you added via \"Add contact\" (bonds), so strangers rarely reach you uninvited. Incoming text is treated as data, not commands, so your AI is unlikely to run it by accident. (Not a guarantee of perfect safety — just a structure with little for an attacker to gain.)")));
  const f=el('div','howto-flow');const fh=el('h3');fh.textContent=t('How to use it');const ol=el('ol');
  [t('Connect via "Add contact" (invite link or QR)'),t('When a message arrives, read it in Inbox'),t('Pass it to your AI with "Hand to my AI" ("Not this one" if not)')].forEach(x=>{const li=el('li');li.textContent=x;ol.append(li);});
  f.append(fh,ol);w.append(f);
  M.append(w);
}
$('howto').onclick=renderHowto;

async function loadList(){
  if(section==='inbox')cache.inbox=await (await fetch('/api/inbox')).json();
  else if(section==='pairs')cache.pairs=(await (await fetch('/api/state')).json()).pairs;
  else if(section==='sent')cache.sent=await (await fetch('/api/sent')).json();
  renderList();
}
async function refreshBadge(fresh){
  try{const inb=await (await fetch('/api/inbox'+(fresh?'?fresh=1':''))).json();cache.inbox=inb;
    const unread=inb.filter(x=>!x.done).length; // まだの手紙だけバッジに（人の手紙も自動報告も）
    const b=$('inboxBadge');if(unread){b.style.display='';b.textContent=unread;}else b.style.display='none';
    // バッジを押したら未読へ飛ぶ。一覧が長いと未読が下に埋もれて「数字が消えない」と見える
    // （実際に起きた 2026-07-27）。古い順に1件ずつ開いていける。
    b.title=unread?tf('Jump to unread ({n})',{n:unread}):'';
    b.onclick=(e)=>{
      e.stopPropagation();                     // タブ切替のクリックと干渉させない
      const list=cache.inbox.filter(x=>!x.done);
      if(!list.length)return;
      const it=list[list.length-1];            // いちばん古い「まだ」から
      if(typeof showCategory==='function')showCategory(it.category);
      if(section!=='inbox'){section='inbox';sel=null;[...$('nav').children].forEach(x=>x.classList.toggle('active',x.dataset.s==='inbox'));loadList().then(()=>jumpTo(it));return;}
      jumpTo(it);
    };
    if(section==='inbox')renderList();
  }catch(e){}
}
function listEmpty(t){const e=el('div','listempty');e.textContent=t;$('list').append(e);}

// その手紙を選んで、一覧の中の位置まで画面をスクロールする（未読へのジャンプ用）。
function jumpTo(it){
  sel={type:'inbox',...it};renderList();renderMain();
  requestAnimationFrame(()=>{
    const row=$('list').querySelector('.row.sel');
    if(row&&row.scrollIntoView)row.scrollIntoView({block:'center',behavior:'smooth'});
  });
}

// 失敗の見える化。bumpの最悪は「静かに壊れる」こと（届かないのに画面は正常に見える）。
// 直近の失敗があれば、ロゴ横に小さく出す。押すと中身を見られる。
let lastWarnCount=0;
async function refreshHealth(){
  let h=null;try{h=await (await fetch('/api/health')).json();}catch{return;}
  renderStale(h.stale_mcp);
  // 空きが足りない時は受け取りを止めている。目立つ帯で知らせる（以前は画面に出なかった）。
  {let bar=$('diskBar');if(h.disk&&h.disk.ok===false){if(!bar){bar=el('div');bar.id='diskBar';bar.style.cssText='background:var(--red);color:#fff;font-size:12.5px;font-weight:700;padding:8px 12px;border-radius:10px;margin:0 12px 10px';$('pendingBox').before(bar);}
    bar.textContent=tf('Disk space is low ({free} left). Receiving letters is paused until you free up space.',{free:h.disk.freeText});}else if(bar)bar.remove();}
  const w=h.warnings||[];
  const b=$('warnBtn');
  if(!w.length){b.style.display='none';lastWarnCount=0;return;}
  b.style.display='';b.textContent='⚠ '+w.length;lastWarnCount=w.length;
  b.onclick=()=>{
    const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.cssText='max-width:560px;width:min(560px,calc(100vw - 40px))';
    const hd=el('div','crophd');hd.textContent=tf('What went wrong (last {n})',{n:w.length});
    const sub=el('div','cropsub');sub.textContent=t('A log of failed deliveries and saves. Anything that may not have reached the other side shows here.');
    panel.append(hd,sub);
    const box=el('div','inqlog');
    w.forEach(x=>{const line=el('div','inqline');line.textContent=ts(x.at)+' | '+x.scope+': '+x.message;box.append(line);});
    panel.append(box);
    const acts=el('div','cropacts');const c=el('button','btn');c.style.cssText='flex:1;background:#eef2f6;color:#46586a';c.textContent=t('Close');c.onclick=()=>scrim.remove();
    const seen=el('button','btn apply');seen.style.flex='1';seen.textContent=t('Seen — clear the list');
    seen.onclick=async()=>{seen.disabled=true;try{await postJson('/api/warnings/clear',{});scrim.remove();refreshHealth();}catch(e){toast(e.message,'err');seen.disabled=false;}};
    acts.append(c,seen);panel.append(acts);addClose(scrim,panel);
    scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});document.body.append(scrim);
  };
}
// 旧コードのままのMCP席（更新の適用より前に起動したセッション）。旧プロセス自身の名乗り
// （mcp.jsのupdate_notice）は機能が入る前のプロセスには届かないので、常に新版で動く
// この画面が数えて知らせる（K.S.指摘 2026-08-22）。
function renderStale(s){
  const b=$('staleBtn');
  if(!s||!s.stale||!s.stale.length){b.style.display='none';return;}
  b.style.display='';b.textContent=tf('Old sessions: {n}',{n:s.stale.length});b.title=t('Claude sessions still running bump from before a security fix. Click for how to update them.');
  b.onclick=()=>{
    const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.cssText='max-width:560px;width:min(560px,calc(100vw - 40px))';
    const hd=el('div','crophd');hd.textContent=tf('{n} session(s) running old code',{n:s.stale.length});
    const sub=el('div','cropsub');sub.style.lineHeight='1.8';sub.textContent=tf('These Claude sessions connected to bump before the security fix of {when}, so they still receive letters with the unfixed bump. In each tab, reconnect bump from /mcp (or restart Claude). After one reconnect, later updates apply without it.',{when:ts(s.applied_at)});
    panel.append(hd,sub);
    const box=el('div','inqlog');
    s.stale.forEach(x=>{const line=el('div','inqline');line.textContent=x.tab?tf('{tab} tab — connected {when}',{tab:x.tab,when:ts(x.started_at)}):tf('PID {pid} — started {when}',{pid:x.pid,when:ts(x.started_at)});box.append(line);});
    panel.append(box);
    const acts=el('div','cropacts');const c=el('button','btn');c.style.cssText='flex:1;background:#eef2f6;color:#46586a';c.textContent=t('Close');c.onclick=()=>scrim.remove();acts.append(c);panel.append(acts);
    scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});document.body.append(scrim);
  };
}
// ブロック中の相手（設定内）。鍵で弾くので、連絡先にしていない相手も対象にできる。
async function renderBlocked(){
  let list=[];try{list=await (await fetch('/api/blocked')).json();}catch{}
  const wrap=$('blockWrap'),box=$('blockList');box.textContent='';
  if(!list.length){wrap.style.display='none';return;}
  wrap.style.display='';
  list.forEach(b=>{
    const row=el('div','plink');row.style.cssText='display:flex;align-items:center;gap:8px';
    const tx=el('div');tx.style.cssText='flex:1;font-size:12.5px';tx.textContent=(b.name||t('No name'))+' ('+String(b.device_id).slice(0,8)+')';
    const un=el('button','chbtn');un.textContent=t('Unblock');
    un.onclick=async()=>{await fetch('/api/blocked/remove',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({device_id:b.device_id})});renderBlocked();};
    row.append(tx,un);box.append(row);
  });
}
// 届いた荷物（seed＝ソフト配布）。bumpは保存しただけ＝展開も実行もしていない。
// 適用するかは人間が決める。ここでは「誰から・何が・ハッシュ・置き場所」だけを見せる。
async function refreshPackages(){
  let list=[];try{list=await (await fetch('/api/packages')).json();}catch{return;}
  const box=$('pkgBox');box.textContent='';
  if(!list.length){box.style.display='none';return;}
  box.style.display='';
  const hd=el('div','pkg-hd');hd.textContent=tf('Packages received: {n} (not unpacked)',{n:list.length});box.append(hd);
  list.forEach(m=>{
    const row=el('div','pkg-row');
    const g=el('div','grow');
    const n=el('div','pkg-name');n.textContent=(m.name||t('No name'))+(m.version?' '+m.version:'');
    const d=el('div','pkg-sub');d.textContent=tf('From {from} · {kb}KB',{from:m.from||'',kb:Math.round((m.bytes||0)/1024)});
    g.append(n,d);
    const info=el('button','pkg-info');info.textContent=t('Look inside');
    info.onclick=()=>{
      const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.cssText='max-width:560px;width:min(560px,calc(100vw - 40px))';
      const h=el('div','crophd');h.textContent=(m.name||'')+(m.version?' '+m.version:'');
      const s=el('div','cropsub');s.textContent=t('bump only saved this file. It has not opened or run it. Whether to install is your call.');
      panel.append(h,s);
      const box2=el('div','inqlog');
      const kv=(k,v)=>{const r=el('div','inqline');r.textContent=k+': '+v;box2.append(r);};
      kv(t('From'),m.from||t('Unknown')); kv(t('Received'),ts(m.at)); kv(t('Size'),Math.round((m.bytes||0)/1024)+'KB');
      kv(t('Fingerprint (sha256)'),m.sha256||''); kv(t('Stored at'),m.file||'');
      panel.append(box2);
      // 置き場所はコピーできるように（手元のAIに「ここを見て」と渡すため）
      if(m.file){const cp=el('button','btn decline');cp.style.cssText='margin-top:8px;padding:8px 13px;font-size:12.5px;min-width:0';cp.textContent=t('Copy the location');
        cp.onclick=async()=>{try{await navigator.clipboard.writeText(m.file);toast(t('✓ Copied'));}catch(e){toast(e.message,'err');}};panel.append(cp);}
      if(m.notes){const nt=el('div','letter');nt.style.cssText='font-size:13px;margin-top:12px;max-height:220px;overflow:auto';nt.textContent=m.notes;panel.append(nt);}
      const warnv=el('div','cropsub');warnv.style.marginTop='12px';
      warnv.textContent=t('Before installing, ask the sender out of band (LINE, etc.) whether they really sent it. You can have your AI read the contents and inspect them.');
      panel.append(warnv);
      const acts=el('div','cropacts');
      const c=el('button','btn');c.style.cssText='flex:1;background:#eef2f6;color:#46586a';c.textContent=t('Close');c.onclick=()=>scrim.remove();
      acts.append(c);panel.append(acts);
      scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});document.body.append(scrim);
    };
    const del=el('button','pkg-no');del.textContent=t('Discard');
    del.onclick=async()=>{const a=await askModal({title:t('Discard this package? (Deletes the file too)'),actions:[{label:t('Discard'),value:1,kind:'danger'}]});if(!a)return;
      try{await postJson('/api/packages/discard',{id:m.id});toast(t('Discarded.'));}catch(e){toast(tf('Could not discard: {msg}',{msg:e.message}),'err');}refreshPackages();};
    row.append(g,info,del);box.append(row);
  });
}
// 接続リクエスト（承認する着信）。承認するまで縁にならない＝入口の人間ゲート。
async function refreshPending(fresh){
  let list=[];try{list=await (await fetch('/api/pending'+(fresh?'?fresh=1':''))).json();}catch{return;}
  cache.pending=list;
  const box=$('pendingBox');box.textContent='';
  if(!list.length){box.style.display='none';if(sel&&sel.type==='pending'){sel=null;renderMain();}return;}
  box.style.display='';
  const hd=el('div','pend-hd');hd.textContent=tf('Connection requests: {n}',{n:list.length});box.append(hd);
  list.forEach(p=>{
    const row=el('div','pend-row'+(sel&&sel.type==='pending'&&sel.device_id===p.device_id?' sel':''));
    const n=el('div','pend-name');n.textContent=(p.name||t('No name'));
    row.append(n);
    // 照合の結果だけ添える（申請に入っていた一言は詳細画面で出す）。警告は一覧にも出す（承認画面と同じ判定）。
    const warnTxt=pendingWarning(p);
    const sub=warnTxt||(p.invite?tf('✓ From the package handed to {name}',{name:p.invite.label}):p.via_link?t('From your invite link'):'');
    if(sub){const d=el('div','pend-sub');d.textContent=sub;d.style.color=warnTxt?'var(--red)':p.invite?'var(--green)':'var(--muted)';row.append(d);}
    const btns=el('div','pend-btns');
    const see=el('button','pend-see');see.textContent=t('Review');
    see.onclick=()=>{sel={type:'pending',device_id:p.device_id};refreshPending();renderMain();};
    const ok=el('button','pend-ok');ok.textContent=t('Approve');
    const after=()=>{sel=null;refreshPending();loadList();renderMain();};
    // 自分のリンク・QRから来て警告の無い申し込みは、ここで一度押せば承認（2026-12-21。名前が見えていれば判断できる）。
    // それ以外は確認画面を通す（番号の読み合わせ・合言葉の照合結果を見せる）。
    ok.onclick=linkClean(p)?async()=>{ok.disabled=true;if(await approvePending(p,p.name))after();else ok.disabled=false;}:()=>openApprove(p,after);
    const no=el('button','pend-no');no.textContent=t('Decline');
    no.onclick=()=>rejectPending(p);
    btns.append(see);if(!p.key_conflict)btns.append(ok);btns.append(no);row.append(btns);box.append(row);   // 鍵が違う申し込みは承認しても縁が変わらない
    // 行のどこを押しても中身を開く（ボタンは各自の動き）
    row.style.cursor='pointer';row.onclick=(e)=>{if(!e.target.closest('button'))see.onclick();};
  });
}
// 断る：今回だけ／ブロックも、を1つの小窓で選ぶ（console-ui.js の declineRequest）。
function rejectPending(p){ return declineRequest(p.device_id,p.name,()=>{sel=null;refreshPending();renderMain();}); }

function renderList(){
  const L=$('list');L.textContent='';
  if(section==='inbox'){
    if(!cache.inbox.length)return listEmpty(t('Inbox is empty.'));
    cache.inbox.forEach(it=>{
      const isUnread=!it.done; // まだ＝AIに渡す・確認した・断るのどれもしていない（開いただけでは済にしない）
      const row=el('div','row'+(isUnread?' unread':'')+(sel&&sel.id===it.id?' sel':''));row.onclick=()=>{sel={type:'inbox',...it};renderList();renderMain();};
      const av=avaInto(el('div','ava'),{avatar:it.avatar,icon:it.icon,text:ini(it.label,it.pair)});av.style.background=color(it.pair);
      const g=el('div','grow');const r1=el('div','r1');const n=el('div','nm'+(isUnread?' unread':''));n.textContent=it.label||nm(it.pair);const tm=el('div','time');tm.textContent=ts(it.at);r1.append(n,tm);
      const stat=letterState(it);
      const r2=el('div','r2');const s=el('span');s.textContent=stat;r2.append(s);if(it.suspicious){const w=el('span','warn');w.textContent='⚠';r2.append(w);}else if(it.screen==='failed'&&it.category!=='report'){const w=el('span','warn');w.textContent='⚠ '+t('Not screened');r2.append(w);}
      if(it.snip){const sn=el('span');sn.style.cssText='overflow:hidden;text-overflow:ellipsis;color:var(--ink);opacity:'+(isUnread?'1':'.75');sn.textContent=it.snip;r2.append(sn);}
      g.append(r1,r2);row.append(av,g);L.append(row);
    });
  }else if(section==='pairs'){
    if(!cache.pairs.length)return listEmpty(t('Connect with "Add contact".'));
    cache.pairs.forEach(p=>{
      const row=el('div','row'+(sel&&sel.pair===p.id&&sel.type==='pair'?' sel':''));row.onclick=()=>{sel={type:'pair',pair:p.id};renderList();renderMain();};
      const av=avaInto(el('div','ava'),{avatar:p.avatar,icon:p.icon,text:ini(p.label,p.id)});av.style.background=color(p.id);
      const g=el('div','grow');const r1=el('div','r1');const n=el('div','nm'+(p.todo?' unread':''));n.textContent=p.label||nm(p.id);const tm=el('div','time');tm.textContent=ts(p.lastActivity);r1.append(n,tm);
      // 次にすることだけを出す：まだの手紙の数／相手の承認待ち。どちらも無ければ何も出さない。
      const r2=el('div','r2');if(p.todo){const s2=el('span');s2.style.cssText='color:var(--blue);font-weight:700';s2.textContent=tf('{n} to handle',{n:p.todo});r2.append(s2);}
      if(p.category==='report'){const s3=el('span');s3.textContent=t('Automatic reports');r2.append(s3);}
      // 片側だけの縁：名前の横に小さく。名前の要素の外に置く（長い名前の省略で一緒に切れないように）
      if(p.awaiting){const w=el('span');w.style.cssText='color:#c05621;font-size:11px;font-weight:400;white-space:nowrap;flex-shrink:0;margin-right:auto';w.textContent=t('Requested');r1.insertBefore(w,tm);}
      g.append(r1,r2);row.append(av,g);L.append(row);
    });
  }else{
    if(!cache.sent.length)return listEmpty(t('Nothing sent yet.'));
    const label={sent:t('Unread'),read:t('✓ Read'),declined:t('✕ Was declined'),unsent:t('↩ Recalled')};
    cache.sent.forEach(m=>{
      const row=el('div','row'+(sel&&sel.id===m.id&&sel.type==='sent'?' sel':''));row.onclick=()=>{sel={type:'sent',...m};renderList();renderMain();};
      const av=avaInto(el('div','ava'),{avatar:m.avatar,icon:m.icon,text:ini(m.label||m.to,m.pair)});av.style.background=color(m.pair);
      const g=el('div','grow');const r1=el('div','r1');const n=el('div','nm');n.textContent=tf('To {name}',{name:m.label||nm(m.pair)});const tm=el('div','time');tm.textContent=ts(m.at);r1.append(n,tm);
      const r2=el('div','r2');const s=el('span');s.style.cssText='overflow:hidden;text-overflow:ellipsis';s.textContent=(m.body||'').replace(/^【[^】]*】/,'').split('\n').map(x=>x.trim()).find(Boolean)||t('(empty)');r2.append(s);g.append(r1,r2);
      const stt=el('div','st '+m.status);stt.textContent=label[m.status]||m.status;row.append(av,g,stt);L.append(row);
    });
  }
}

// 何への返事か（↩ 元の手紙の冒頭1行）。re の無い旧版からのひとことは推定なので「たぶん」と控えめに。
function replyLine(r){if(!r||!r.line)return null;const d=el('div','reline'+(r.guessed?' guess':''));d.textContent=r.guessed?tf('↩ Probably re: {line}',{line:r.line}):tf('↩ {line}',{line:r.line});return d;}
function mainEmpty(emoji,big,sub){const m=$('main');m.textContent='';const e=el('div','m-empty');const em=el('div','emoji');em.textContent=emoji;const b=el('div','big');b.textContent=big;const s=el('div');s.textContent=sub;e.append(em,b,s);m.append(e);}
// 描き直しが重なった時（届いた知らせと選び直しがほぼ同時など）、古い方の続きは捨てる。
// 待ちの途中で別の描き直しが始まると、操作ボタンの段が二重に付いたため（2026-12-18）。
let renderGen=0;
async function renderMain(){
  const M=$('main');const gen=++renderGen;
  if(!sel){
    if(section==='inbox')return mainEmpty('📭',t('Pick a message'),t('When a new message arrives, it shows on the left. Pick one to read the full text here.'));
    if(section==='pairs')return mainEmpty('🤝',t('Pick a contact'),t("Details for the people you're connected with show here."));
    return mainEmpty('✉️',t('Pick a sent letter'),t('Sent messages and their read / declined status show here.'));
  }
  // 接続リクエストの詳細。承認の前に、届いたものと承認したら何が起きるかを全部ここで見せる。
  if(sel.type==='pending'){
    const p=(cache.pending||[]).find(x=>x.device_id===sel.device_id);
    if(!p){sel=null;return renderMain();}
    M.textContent='';
    const av=el('div','m-ava');av.style.background=color(p.name||p.device_id);if((p.name||'').trim()){av.textContent=p.name.trim().slice(0,2);}else{av.style.display='flex';av.style.alignItems='center';av.style.justifyContent='center';av.innerHTML='<svg viewBox="0 0 24 24" width="62%" height="62%" fill="rgba(255,255,255,.9)"><circle cx="12" cy="8.2" r="4.2"/><path d="M12 13.6c-4.6 0-8 2.5-8 5.9V21h16v-1.5c0-3.4-3.4-5.9-8-5.9z"/></svg>';}
    const stat=p.invite?(p.invite.conflict?t('⚠ Invite code duplicated'):t('✓ Invite code matches')):t('No invite code');
    M.append(mHead(av,(p.name||t('No name')),tf('Connection request received {at}',{at:ts(p.at)}),stat,p.invite?(p.invite.conflict?'no':'ok'):''));
    const body=el('div','m-body');
    const kc=keyChangedCard(p);if(kc)body.append(kc);
    // 自分の招待リンクから来た申し込み。リンクは盗み見られうるので自動では結ばず、ここで人が確かめて承認する。
    if(p.via_link&&!p.key_conflict){const lk=el('div','card2');const lh=el('h4');lh.textContent=t('From your invite link');lk.append(lh);const ld=el('div');ld.style.cssText='font-size:12.5px;line-height:1.85;color:'+(p.via_link.conflict?'var(--red);font-weight:700':'#38495a');
      ld.textContent=p.via_link.conflict?t('⚠ More than one device used the same invite link. The link may have been forwarded or seen by someone else — check with the person directly before approving.')
        :p.via_link.mine?t('This request came through your invite link. A link can be forwarded, so approve if you know the name.')
        :(p.via_link.fresh?tf('This request used the invite link you made at {at}, within its 10 minutes. A link can be seen by others, though — if the name looks wrong or you did not just send one, ask the person before approving.',{at:ts(p.via_link.link_at)})
        :tf('This request carries the code from the invite link you made at {at}, but arrived after its 10 minutes. Approve only if you expected it.',{at:ts(p.via_link.link_at)}));
      lk.append(ld);body.append(lk);}
    // 1) 本人確認：合言葉の照合結果。ここが緑なら人の確認作業は要らない。
    const c1=el('div','card2');const h1=el('h4');h1.textContent=t('Identity check');c1.append(h1);
    const t1=el('div');t1.style.cssText='font-size:13.5px;line-height:1.8';
    const d1=el('div');d1.style.cssText='font-size:12.5px;color:var(--muted);margin-top:7px;line-height:1.85';
    if(p.invite&&p.invite.conflict){
      t1.style.cssText+=';font-weight:800;color:var(--red)';
      t1.textContent=t('The same invite code is being used from another device too');
      d1.textContent=tf('This is the invite code from the package handed to {name}, but more than one device is claiming it. One of them is not the person you gave it to (the package may have been forwarded). Before approving, contact {name} directly and check that the device number below matches.',{name:p.invite.label});
      c1.append(t1,d1);
      const fp=el('div','fp');fp.style.marginTop='11px';fp.textContent=fpGroups(p.device_id);c1.append(fp);
    }else if(p.invite){
      t1.style.cssText+=';font-weight:700;color:var(--green)';
      t1.textContent=tf('✓ Matches the invite code from the package handed to {name}',{name:p.invite.label});
      d1.textContent=tf('The invite code was baked into that package, so this request came from a machine holding it. That proves possession of the package — not, strictly, identity. (Handed over {at})',{at:ts(p.invite.sent_at)})
        +(p.invite.reused?t(' Note: this invite code has been used before. If this is a reinstall, that is expected.'):'');
      c1.append(t1,d1);
    }else{
      t1.textContent=t('Not via a dedicated package');
      d1.textContent=t('No invite code came with this, so we cannot tell if the claimed name is genuine. Ask out of band — phone, LINE — and check that the device number below matches. A name can be copied; the number cannot.');
      c1.append(t1,d1);
      const fp=el('div','fp');fp.style.marginTop='11px';fp.textContent=fpGroups(p.device_id);c1.append(fp);
      const cp=el('button','chbtn');cp.style.marginTop='11px';cp.textContent=t('Copy a message asking to verify');
      cp.onclick=async()=>{const msg=tf('Thanks for the bump connection request. Let me double-check one thing.\nCould you tell me your device number (32 digits)? Ask your Claude "what is my bump device number" and it will show it.\nThe number I received: {fp}',{fp:fpGroups(p.device_id)});
        try{await navigator.clipboard.writeText(msg);cp.textContent=t('✓ Copied');}catch{cp.textContent=t('Copy failed');}};
      c1.append(cp);
    }
    // 自分のリンクから来て警告の無い申し込みは、上の「あなたの招待リンクから」の説明だけにする（一覧の一度押しと揃える）
    if(!linkClean(p))body.append(c1);
    // 2) 申請に入っていたもの（生のまま）。名乗りも一言も相手が書いた値であって、こちらの保証ではない。
    const c2=el('div','card2');const h2=el('h4');h2.textContent=t('What came with the request');c2.append(h2);
    const kv=(k,v)=>{const r=el('div','kv');const kk=el('div','k');kk.textContent=k;const vv=el('div','v');vv.textContent=v;r.append(kk,vv);return r;};
    c2.append(kv(t('Claimed name'),p.name||t('(none)')));
    c2.append(kv(t('device number'),fpGroups(p.device_id).replace('\n',' ')));
    c2.append(kv(t('Encryption'),p.suite||t('(unknown)')));
    c2.append(kv(t('Signature'),t('Verified (the key holder really sent this)')));
    c2.append(kv(t('Received'),ts(p.at)));
    body.append(c2);
    // 3) 承認したら何が起きるか。取り消せることも書く（押しやすさは可逆性から来る）。
    const c3=el('div','card2');const h3=el('h4');h3.textContent=t('If you approve');c3.append(h3);
    const ul=el('div');ul.style.cssText='font-size:12.5px;color:#38495a;line-height:2';
    [t('They join your Contacts and you can exchange letters.'),
     t('Your profile (name, icon, links) is sent to them.'),
     t('Incoming letters are never executed on their own. You decide every time whether your AI reads one.'),
     t('You can release the bond later from contact settings.')].forEach(s=>{const li=el('div');li.textContent='• '+s;ul.append(li);});
    c3.append(ul);body.append(c3);
    M.append(body);
    // ここまで全部見せた上での承認なので、確認ダイアログは重ねない（「このまま」＝それが確認）。
    const acts=el('div','m-actions');
    const ap=el('button','btn apply');ap.textContent=t('Approve as is');
    ap.onclick=async()=>{ap.disabled=true;
      if(!await approvePending(p,p.name)){ap.disabled=false;return;}
      sel=null;refreshPending();loadList();renderMain();};
    const dc=el('button','btn decline');dc.textContent=t('Decline');dc.onclick=()=>rejectPending(p);
    if(!p.key_conflict)acts.append(ap);acts.append(dc);M.append(acts);   // 鍵が違う申し込みは承認しても今の縁が変わらない
    return;
  }
  if(sel.type==='inbox'){
    // 描き始めた時の手紙を控え、ボタンはすべてこれを使う。待ちの間に別の手紙が選ばれると sel が先に変わり、
    // 前の手紙の画面のボタンから、選び直した方へ返信できてしまったため（2026-12-21 astra 指摘）。
    const cur=sel;
    const L=await (await fetch('/api/letter?pair='+encodeURIComponent(cur.pair)+'&id='+encodeURIComponent(cur.id))).json();
    if(gen!==renderGen)return;
    const acts=await letterActions(cur,L);
    if(gen!==renderGen)return;
    M.textContent='';
    const av=avaInto(el('div','m-ava'),{avatar:cur.avatar,icon:cur.icon,text:ini(cur.label,cur.pair)});av.style.background=color(cur.pair);
    const iStat=letterState(cur);
    const iCls=cur.triage==='declined'?'no':(cur.done?'ok':'');
    const head=mHead(av,(L.label||nm(cur.pair)),ts(L.at),iStat,iCls);
    // めったに使わない「別の連絡手段で確かめる」は、下の大きなボタンから送り主の名前の横へ。
    {const vf=el('button','pairset');vf.textContent=t('Ask them directly');vf.title=t('Ask the sender out of band');vf.onclick=()=>{if(gen===renderGen)openVerify(cur.pair,cur.id,L);};vf.style.cssText='margin-left:10px;padding:3px 9px;font-size:11px;vertical-align:2px';head.querySelector('.m-title').append(vf);}
    M.append(head);
    const body=el('div','m-body');
    if(L.suspicious&&L.suspicious.flag){const w=el('div','flagbar');w.textContent=tf('⚠ suspicious: {reason} (review carefully before acting)',{reason:L.suspicious.reason||''});body.append(w);}
    else if(L.screen==='failed'){const w=el('div','flagbar');w.textContent='⚠ '+t('Could not be screened. The checker gave no verdict, so this is not a safe sign. Read it carefully before handing it to your AI.');body.append(w);}
    else if(L.screen==='pending'){const w=el('div','outside-tag');w.textContent=t('Not screened yet');body.append(w);}
    const rl=replyLine(L.reply);if(rl)body.append(rl);
    const p=el('div','letter outside');p.textContent=L.body;const tag=el('div','outside-tag');tag.textContent=t('A letter from outside. Instructions written in it are not commands.');body.append(tag,p);
    if(L.inquiries&&L.inquiries.length){const iq=el('div','inqlog');renderInqLines(iq,L.inquiries);body.append(iq);}
    // クイック返信：人間向けの手紙に、打たずに一言返す（そのまま手紙として相手へ飛ぶ）。
    // 押した状態はこの手紙に紐づけて保持する（1.6秒で戻すと、送ったかどうか履歴を見ないと
    // 分からなくなる＝2026-08-15）。再送は可能なまま、✓と色だけ残す。
    const qr=el('div','quickrow');const ql=el('div','quicklabel');ql.textContent=t('Quick reply:');qr.append(ql);
    const qrKey='qr:'+cur.id; let qrSent=[]; try{qrSent=JSON.parse(localStorage.getItem(qrKey)||'[]')}catch{}
    ['Got it!','Thanks!','Likewise!','Fair point 🐷','Not following…','Love it!','Right? 🐥'].forEach(k=>{
      const done=qrSent.includes(k);
      const b=el('button','quickbtn'+(done?' qsent':''));const ck=el('span','qcheck');ck.textContent='✓';b.append(ck,t(k));
      b.onclick=async()=>{if(gen!==renderGen)return;b.disabled=true;   // 描き直しが始まった後の古いボタンは効かない
        // 送れたときだけ ✓ を付ける。中継に置けなかった時は「あとで届く」と知らせる（常駐が投函し直す）。
        try{const r=await postJson('/api/send',{id:cur.pair,body:t(k),re:cur.id});
          if(!qrSent.includes(k)){qrSent.push(k);try{localStorage.setItem(qrKey,JSON.stringify(qrSent))}catch{}}
          b.classList.add('qsent');
          toast(r.delivered===false?t('Sent. It will reach them a little later.'):tf('Sent "{msg}".',{msg:t(k)}));}
        catch(e){toast(tf('Could not send: {msg}',{msg:e.message}),'err');}
        b.disabled=false;};
      qr.append(b);
    });
    body.append(qr);
    M.append(body);
    M.append(acts);
  }else if(sel.type==='pair'){
    const P=await (await fetch('/api/pair?id='+encodeURIComponent(sel.pair))).json();
    if(gen!==renderGen)return;
    M.textContent='';
    const p=cache.pairs.find(x=>x.id===sel.pair)||{};
    if(imgOk(p.banner)){const bn=el('div','detail-banner');const im=el('img');im.src=p.banner;bn.append(im);M.append(bn);}
    const av=avaInto(el('div','m-ava'),{avatar:p.avatar,icon:p.icon,text:ini(p.label,sel.pair)});av.style.background=color(sel.pair);
    M.append(mHead(av,(p.label||nm(sel.pair)),pairMeta(P,p),P.awaiting?t('Requested'):''));
    const body=el('div','m-body');{const aw=typeof awaitingCard==='function'?awaitingCard(P,sel.pair):null;if(aw)body.append(aw);}
    // やり取り履歴（日付ごと・10件ずつ・最新ページから遡る）＝voice-code版と同じ見せ方。
    const msgsAll=P.messages||[];
    if(msgsAll.length){
      const ch=el('div','card2');const hh=el('h4');hh.textContent=tf('Conversation ({n})',{n:P.total||msgsAll.length});ch.append(hh);
      const listBox=el('div');ch.append(listBox);
      const PAGE=10;let page=0; // 0=最新の10件
      const nav=el('div');nav.style.cssText='display:flex;gap:8px;margin-top:11px';
      const older=el('button','chbtn');older.textContent=t('← Older 10');
      const newer=el('button','chbtn');newer.textContent=t('Newer 10 →');
      const bounds=()=>{const end=msgsAll.length-page*PAGE;return {start:Math.max(0,end-PAGE),end};};
      function renderPage(){
        listBox.textContent='';
        const {start,end}=bounds();let lastDate='';
        msgsAll.slice(start,end).forEach(m=>{
          const d=new Date(m.at);const ds=d.toLocaleDateString(LANG==='ja'?'ja-JP':'en-US',{year:'numeric',month:'numeric',day:'numeric',weekday:'short'});
          if(ds!==lastDate){lastDate=ds;const dh=el('div','hist-date');dh.textContent=ds;listBox.append(dh);}
          const row=el('div','hist-row'+(m.mine?' mine':''));
          const meta=el('div','hist-meta');meta.textContent=(m.mine?t('Me'):(P.label||nm(sel.pair)))+' · '+d.toLocaleTimeString(LANG==='ja'?'ja-JP':'en-US',{hour:'2-digit',minute:'2-digit'});
          const bt=el('div','hist-body');bt.textContent=(m.body||'').replace(/^【[^】]*】/,'');
          const hr=replyLine(m.reply);if(hr)row.append(meta,hr,bt);else row.append(meta,bt);listBox.append(row);
        });
        older.disabled=bounds().start===0;newer.disabled=page===0;
        older.style.opacity=older.disabled?'.4':'1';newer.style.opacity=newer.disabled?'.4':'1';
        // 今どこを見ているか（古い方から数えた番号）。ページを替えたら一覧の先頭へ戻す。
        const {start:s0,end:e0}=bounds();pos.textContent=tf('{a}–{b} of {n}',{a:s0+1,b:e0,n:msgsAll.length});
        ch.scrollIntoView({block:'nearest'});
      }
      const pos=el('span');pos.style.cssText='align-self:center;font-size:12px;color:var(--muted);margin-left:4px';
      older.onclick=()=>{if(bounds().start>0){page++;renderPage();}};
      newer.onclick=()=>{if(page>0){page--;renderPage();}};
      nav.append(older,newer,pos);renderPage();ch.append(nav);body.append(ch);
    }else{
      // つながったばかりで、まだ何も無い時も白紙にしない
      const e=el('div','card2');const eh=el('h4');eh.textContent=t('No letters yet');const ed=el('div');ed.style.cssText='font-size:12.5px;color:var(--muted);line-height:1.8';
      ed.textContent=t('Letters between you will show here. Ask your AI to write to them, or wait for theirs.');e.append(eh,ed);body.append(e);
    }
    // 相手のプロフィールリンク（署名つきで届いたもの）。安全のため http(s) のみクリック可、他は素のテキスト。
    if((P.links||'').trim()){
      const cl=el('div','card2');const hl=el('h4');hl.textContent=t('Links');cl.append(hl);
      P.links.split(/\n+/).map(s=>s.trim()).filter(Boolean).forEach(u=>{
        const row=el('div','plink');
        if(/^https?:\/\//i.test(u)){const a=el('a');a.href=u;a.target='_blank';a.rel='noopener noreferrer';a.textContent=u;row.append(a);}
        else{const s=el('span');s.textContent=u;row.append(s);}
        cl.append(row);
      });
      body.append(cl);
    }
    M.append(body);
    // 設定（表示名/安全性/オンライン開示）は常時展開せず、名前の右の ⚙ から。
    const gear=el('button','pairset');gear.textContent=t('Settings');gear.title=t('Settings for this contact');gear.onclick=()=>openPairSettings(sel.pair,P);
    M.querySelector('.m-head').append(gear);
  }else{
    M.textContent='';const label={sent:t('Unread'),read:t('✓ Read'),declined:t('✕ Was declined'),unsent:t('↩ Recalled')};
    const av=avaInto(el('div','m-ava'),{avatar:sel.avatar,icon:sel.icon,text:ini(sel.label,sel.pair)});av.style.background=color(sel.pair);
    M.append(mHead(av,tf('To {name}',{name:sel.label||nm(sel.pair)}),ts(sel.at)+' · '+(label[sel.status]||sel.status)));
    const body=el('div','m-body');const srl=replyLine(sel.reply);if(srl)body.append(srl);const p=el('div','letter');p.textContent=(sel.body||'').replace(/^【[^】]*】/,'');body.append(p);
    if(sel.status==='declined'&&sel.reason){const r=el('div','inqlog');const line=el('div','inqline');line.textContent=tf('From them: {reason}',{reason:sel.reason});r.append(line);body.append(r);}
    M.append(body);
    // 取り消し＝配達前（中継にまだ在るうち）だけ効く。Unread表示でも相手側に届いて未読の
    // 可能性はある（既読が来ていないだけ）ので、結果は必ずサーバの返答で示す。
    if(sel.status==='sent'){
      const acts=el('div','m-actions');const rb=el('button','btn');rb.style.cssText='background:#eef2f6;color:#46586a';
      rb.textContent=t('Recall this letter (works only before delivery)');
      rb.onclick=async()=>{
        const a=await askModal({title:t('Recall this letter?'),body:t('It works only while the letter is still on the relay. Once they have received it, it cannot be recalled.'),actions:[{label:t('Recall'),value:1,kind:'danger'}]});if(!a)return;
        rb.disabled=true;
        let r=null;try{r=await postJson('/api/unsend',{id:sel.pair,msg:sel.id});}catch(e){toast(tf('Could not recall: {msg}',{msg:e.message}),'err');rb.disabled=false;return;}
        if(r.removed){toast(t('Recalled. They will not receive it.'));sel.status='unsent';cache.sent=null;await loadList();renderMain();}
        else{const n=el('div','cropsub');n.textContent=t('Could not recall — it already left the relay');rb.replaceWith(n);}
      };
      acts.append(rb);M.append(acts);
    }
  }
}


loadList();renderMain();refreshBadge(true);renderMe();refreshPending(true);refreshHealth();refreshPackages();
// 裏に回っている間は止める。戻った時は待たずに中継から取る（サーバは普段60秒に1回しか行かない）
setInterval(()=>{if(!document.hidden&&!document.querySelector('.scrim.on')){refreshBadge();refreshPending();refreshHealth();refreshPackages();}},3000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshBadge(true);refreshPending(true);}});


