// bump 配線盤：モーダル/ダイアログ群（本文ヘッダ・相手設定・プロフィール・タブ選択・
// 画像トリミング・断り・別経路照会）。console.html から分離した表示レイヤの一部。
// 描画は textContent / DOM構築のみ（innerHTML禁止＝外部データをXSSベクタにしない）。

function mHead(av,title,meta,status,statusCls,onClick){const h=el('div','m-head');
  h.append(av);const box=el('div');const t2=el('div','m-title');t2.textContent=title;const mt=el('div','m-meta');mt.textContent=meta;box.append(t2,mt);h.append(box);
  if(onClick){av.style.cursor='pointer';t2.style.cursor='pointer';t2.title=t('View profile');av.onclick=onClick;t2.onclick=onClick;}
  if(status){const st=el('div','m-status'+(statusCls?' '+statusCls:''));st.textContent=status;h.append(st);}
  return h;}
// 相手ごとの設定モーダル（上に表示名と手紙の区分、残りは折りたたみ）。「設定」から開く。
function openPairSettings(pairId,P){
  const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.cssText='max-width:480px;width:min(480px,calc(100vw - 40px))';
  const hd=el('div','crophd');hd.textContent=tf('Settings for {name}',{name:P.label||nm(pairId)});panel.append(hd);
  // 表示名（この画面だけの上書き）。空にすると相手の登録名に戻る。相手には伝わらない。
  const cr=el('div','card2');const hr=el('h4');hr.textContent=t('Display name (this screen only)');cr.append(hr);
  const inp=el('input','setin');inp.value=P.alias||'';inp.maxLength=40;inp.placeholder=P.name?tf('Their registered name: {name}',{name:P.name}):t('Display name for this screen only');
  const hint=el('div');hint.style.cssText='font-size:11.5px;color:var(--muted);margin:8px 2px 11px';
  hint.textContent=t('This display name exists only on your side. Save it empty to go back to the original. They will never see it.');
  const sb=el('button','btn apply');sb.style.cssText='min-width:0;padding:9px 15px;font-size:13px';sb.textContent=t('Save display name');
  sb.onclick=async()=>{sb.disabled=true;try{await postJson('/api/rename',{id:pairId,alias:inp.value});toast(t('Saved.'));loadList();renderMain();}catch(e){toast(tf('Could not save: {msg}',{msg:e.message}),'err');}sb.disabled=false;};
  inp.onkeydown=(e)=>{if(e.key==='Enter'&&!sb.disabled)sb.click();};
  cr.append(inp,hint,sb);panel.append(cr);
  // 手紙の区分。自動報告にすると、着信の「自動報告」側に並ぶ（通知はどちらでも同じように届く）。
  const cc=el('div','card2');const hc=el('h4');hc.textContent=t('Their letters are');cc.append(hc);
  const seg=el('div','seg');seg.style.margin='0 0 8px';
  [['person',t('Letters from a person')],['report',t('Automatic reports')]].forEach(([v,lb])=>{const o=el('div','t'+((P.category||'person')===v?' active':''));o.textContent=lb;
    o.onclick=async()=>{if(o.classList.contains('active'))return;try{await postJson('/api/category',{id:pairId,category:v});P.category=v;[...seg.children].forEach(x=>x.classList.toggle('active',x===o));toast(t('Saved.'));loadList();refreshBadge();}catch(e){toast(tf('Could not save: {msg}',{msg:e.message}),'err');}};seg.append(o);});
  const ch=el('div');ch.style.cssText='font-size:11.5px;color:var(--muted);line-height:1.7';ch.textContent=t('Automatic reports (from a watcher or a bot) are listed apart so letters from people do not get buried. Notifications still come the same way.');
  cc.append(seg,ch);panel.append(cc);
  // めったに見ないものは折りたたむ（安全番号・確認の方法・相手の版・縁を解く）。
  const more=el('details','card2');const sm=el('summary');sm.style.cssText='cursor:pointer;font-size:13px;font-weight:800;color:#46586a';sm.textContent=t('More');more.append(sm);
  const kv=(k,v)=>{const r=el('div','kv');const kk=el('div','k');kk.textContent=k;const vv=el('div','v');vv.textContent=v;r.append(kk,vv);return r;};
  more.append(kv(t('Authority'),t('Zero (no tool execution, no shell, no file access)')));
  more.append(kv(t('How confirmed'),confirmLabel(P.confirmed)));
  const snl=el('div','kv');const snk=el('div','k');snk.textContent=t('Safety number');const snv=el('div','sn');snv.textContent=P.safety;snl.append(snk,snv);more.append(snl);
  more.append(kv(t('bump version'),!P.version?t('not reported (older version)'):tf('{v} (as of {at})',{v:P.version,at:ts(P.version_at)})+(P.my_version&&P.version!==P.my_version?' — '+tf('yours is {v}',{v:P.my_version}):'')));
  // 縁を解く（不可逆なので名前の確認つき）。履歴は既定で残す。
  const cd=el('div');cd.style.marginTop='14px';const hd2=el('h4');hd2.textContent=t('Release the bond with this person');cd.append(hd2);
  const dw=el('div');dw.style.cssText='font-size:11.5px;color:var(--muted);margin-bottom:10px';
  dw.textContent=t('Releasing removes them from your contacts, and their letters stop arriving (they are not notified). Your history stays. To connect again, start over from an invite or a connection request.');
  const del=el('button','btn');del.style.cssText='background:#fdecec;color:var(--red);padding:9px 15px;font-size:13px';del.textContent=t('Release the bond');
  del.onclick=()=>releaseBond(pairId,P.label||nm(pairId),()=>{scrim.remove();sel=null;loadList();renderMain();refreshBadge();});
  cd.append(dw,del);more.append(cd);panel.append(more);
  const acts=el('div','cropacts');const close=el('button','btn');close.style.cssText='flex:1;background:#eef2f6;color:#46586a';close.textContent=t('Close');close.onclick=()=>scrim.remove();acts.append(close);panel.append(acts);
  addClose(scrim,panel);scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});document.body.append(scrim);
}
// 接続リクエストの承認。本人確認は、専用パッケージに焼き込んだ合言葉の照合で済ませる（機械の仕事）。
// 合言葉が無い申請（旧パッケージ・手動で招待した相手）だけ、device番号の読み合わせを案内する。
// どちらの場合も「確認済み」という状態は持たせない＝何をしたか（確認の方法）の記録だけ残す。
const fpGroups=(hex)=>{const g=String(hex||'').match(/.{1,4}/g)||[];return [g.slice(0,4).join(' '),g.slice(4).join(' ')].filter(Boolean).join('\n');};
// 確認の方法（記録）。確認なしも異常ではないので、色も印も付けずに淡々と出す。
const confirmLabel=(c)=>({invite:t('invite code'),qr:t('in-person QR'),number:t('number check')})[c]||t('not confirmed');
// 同じ名前の縁が別の鍵で既にある時だけ、承認の前に目立たせる（ふだんは何も出さない）。
// 新しいパッケージの合言葉が通っていれば、承認で鍵が置き換わる。通っていなければ承認は拒否される。
// 一覧と承認画面で同じ警告を出すための判定（どちらかだけに出ると、一覧から直接承認した時に見落とす）。
function pendingWarning(p){
  if(p.key_conflict)return tf('⚠ The key differs from {name}, who you are already connected with',{name:p.key_conflict});
  if(p.key_changed)return tf("{name}'s key has changed.",{name:p.key_changed});
  if(p.invite&&p.invite.conflict)return t('⚠ Same invite code from another device too');
  if(p.via_link&&p.via_link.conflict)return t('⚠ Another device also used the same link');
  return '';
}
// 自分のリンク・QRから来て、警告が何も無い申し込み（一度押せば承認できる）。
// 名乗りが空のものは詳細へ回す（「名前なし」を一度押すだけでは判断できない）。
const linkClean=(p)=>!!(p.via_link&&p.via_link.fresh&&!p.invite&&!pendingWarning(p)&&String(p.name||'').trim());
// 同じ端末IDで鍵が違う申し込み。承認しても今の縁は変わらない（サーバーが断る）ので、承認のボタンを出さない。
function keyConflictCard(p){
  if(!p.key_conflict)return null;
  const c=el('div','card2');c.style.cssText='background:#fdecee;border-color:#f6c9cf';
  const h=el('div');h.style.cssText='font-size:13px;font-weight:800;color:var(--red)';
  h.textContent=tf('⚠ The key differs from {name}, who you are already connected with',{name:p.key_conflict});
  const d=el('div');d.style.cssText='font-size:11.5px;margin-top:6px;line-height:1.7;color:#8c4149';
  d.textContent=tf('This request cannot change your current bond with {name}. If {name} set up bump again, ask them directly. If you do not know it, decline.',{name:p.key_conflict});
  c.append(h,d);return c;
}
function keyChangedCard(p){
  if(p.key_conflict)return keyConflictCard(p);
  if(!p.key_changed)return null;
  const ok=p.invite&&!p.invite.conflict;
  const c=el('div','card2');c.style.cssText=ok?'background:#fff7e8;border-color:#f3dcae':'background:#fdecee;border-color:#f6c9cf';
  const h=el('div');h.style.cssText='font-size:13px;font-weight:800;color:'+(ok?'#9a6200':'var(--red)');
  h.textContent=tf("{name}'s key has changed.",{name:p.key_changed});
  const d=el('div');d.style.cssText='font-size:11.5px;margin-top:6px;line-height:1.7;color:'+(ok?'#6b5326':'#8c4149');
  d.textContent=ok?t('The invite code from a new package matched, so approving replaces the old key with this one (the old record is kept aside).')
    :t('If they reinstalled or similar, reconnect with a new package. If this is someone else, approve under a different name.');
  c.append(h,d);return c;
}
// 承認の実行（縁ができる）。詳細画面からも確認ダイアログからも、通る道はここ1本。
async function approvePending(p,name){
  const r=await (await fetch('/api/pending/approve',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({device_id:p.device_id,req_id:p.req_id||'',id:(name||'').trim()||p.name||''})})).json();
  if(r.error){alert(r.error);if(r.changed)refreshPending(true);return false;}   // 判断した後に同じ端末から新しい申し込みが来た
  return true;
}
function openApprove(p,after){
  const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.cssText='max-width:450px;width:min(450px,calc(100vw - 40px))';
  const hd=el('div','crophd');hd.textContent=tf('Approve {name}?',{name:p.name||t('No name')});
  // 一言は出さない（指示書の定型文で本人の言葉ではないため）。
  const sub=el('div','cropsub');sub.textContent=tf('Connection request, received {time}.',{time:ts(p.at)});
  panel.append(hd,sub);
  const kc=keyChangedCard(p);if(kc)panel.append(kc);
  if(p.invite&&p.invite.conflict){
    // 同じ合言葉を別の鍵も使った＝パッケージが渡した先から流れている。片方は本人ではない。
    const c=el('div','card2');c.style.cssText='background:#fdecee;border-color:#f6c9cf';
    const t4=el('div');t4.style.cssText='font-size:13px;font-weight:800;color:var(--red)';
    t4.textContent=t('⚠ The same invite code is being used from another device');
    const d=el('div');d.style.cssText='font-size:11.5px;color:#8c4149;margin-top:6px;line-height:1.7';
    d.textContent=tf('This is the invite code from the package you gave {name}, but more than one device is claiming it. One of them is not the person you gave it to (the package may have been forwarded). Check with {name} directly before you approve.',{name:p.invite.label});
    const fp=el('div','fp');fp.style.marginTop='10px';fp.textContent=fpGroups(p.device_id);
    const d2=el('div');d2.style.cssText='font-size:11.5px;color:#8c4149;margin-top:8px;line-height:1.7';
    d2.textContent=tf('This is the device number on this request. Read it aloud with {name} and make sure it matches.',{name:p.invite.label});
    c.append(t4,d,fp,d2);panel.append(c);
  } else if(p.invite){
    // 合言葉一致＝そのパッケージを渡した先から出た申請。ここで人の手間は終わり。
    const c=el('div','card2');c.style.cssText='background:#f0faf4;border-color:#c6ebd5';
    const t5=el('div');t5.style.cssText='font-size:13px;font-weight:700;color:var(--green)';
    t5.textContent=tf('✓ Matches the invite code from the package you gave {name}',{name:p.invite.label});
    const d=el('div');d.style.cssText='font-size:11.5px;color:#4a6b58;margin-top:6px;line-height:1.7';
    d.textContent=t('This invite code was baked into that package. It proves the request came from a machine holding the package — not, strictly, who is at the keyboard. If anything feels off, ask the person out of band.')
      +(p.invite.reused?t(' (This invite code has been used before. If they reinstalled, that is expected.)'):'');
    c.append(t5,d);panel.append(c);
  } else if(p.via_link&&p.via_link.conflict){
    const c=el('div','card2');c.style.cssText='background:#fdecee;border-color:#f6c9cf';
    const t4=el('div');t4.style.cssText='font-size:13px;font-weight:800;color:var(--red)';
    t4.textContent=t('⚠ More than one device used the same invite link. The link may have been forwarded or seen by someone else — check with the person directly before approving.');
    const fp=el('div','fp');fp.style.marginTop='10px';fp.textContent=fpGroups(p.device_id);
    c.append(t4,fp);panel.append(c);
  } else if(linkClean(p)){
    // 自分のリンク・QRから来た申し込み。名前に心当たりがあれば承認するだけでよい（番号の読み合わせは要らない）。
    const c=el('div','card2');
    const t5=el('div');t5.style.cssText='font-size:12.5px;color:#38495a;line-height:1.8';
    t5.textContent=t('This request came through your invite link. A link can be forwarded, so approve if you know the name.');
    c.append(t5);panel.append(c);
  } else {
    const c=el('div','card2');const h=el('h4');h.textContent=t('No invite code — read the device number aloud together');c.append(h);
    const fp=el('div','fp');fp.textContent=fpGroups(p.device_id);c.append(fp);
    const ex=el('div');ex.style.cssText='font-size:11.5px;color:var(--muted);margin-top:10px;line-height:1.7';
    ex.textContent=t('This request did not come through a dedicated package, so the name alone proves nothing. Check that this number matches, out of band — a phone call, a messaging app, anything. Names can be copied. Numbers cannot.');
    const cp=el('button','btn');cp.style.cssText='background:#eef2f6;color:#46586a;padding:9px 13px;font-size:12px;margin-top:11px;min-width:0';
    cp.textContent=t('Copy a message asking to verify');
    cp.onclick=async()=>{
      const t6=tf('Thanks for the bump connection request. Let me check one thing, just in case.\nCould you tell me your device number (32 digits)? Ask your Claude "show my bump device number" and it will answer.\nThe number on my side: {fp}',{fp:fpGroups(p.device_id)});
      try{await navigator.clipboard.writeText(t6);cp.textContent=t('✓ Copied');}catch{cp.textContent=t('Could not copy');}};
    c.append(ex,cp);panel.append(c);
  }
  const c2=el('div','card2');const h2=el('h4');h2.textContent=t('Contact name');c2.append(h2);
  const inp=el('input','setin');inp.value=p.name||'';inp.maxLength=40;inp.placeholder=t('What to call them on this screen');c2.append(inp);panel.append(c2);
  const go=async(btn)=>{btn.disabled=true;
    const ok2=await approvePending(p,inp.value);
    if(!ok2){btn.disabled=false;return;}
    scrim.remove();if(after)after();};
  const acts=el('div','cropacts');
  const cancel=el('button','btn');cancel.style.cssText='flex:1;background:#eef2f6;color:#46586a';cancel.textContent=t('Later');cancel.onclick=()=>scrim.remove();
  const ok=el('button','btn apply');ok.style.flex='1.3';ok.textContent=t('Approve');ok.onclick=()=>go(ok);
  acts.append(cancel);if(!p.key_conflict)acts.append(ok);panel.append(acts);
  addClose(scrim,panel);scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});document.body.append(scrim);
}
// タブ選択
async function openTabs(pair,id){
  const tabs=await (await fetch('/api/tabs')).json();
  const list=$('tabList');list.textContent='';
  // tmuxのタブが見つからない環境（純正ターミナル・iTerm2の素のタブ等）では、
  // 選択肢を並べる代わりに「コピーして自分で貼る」だけを見せる。環境は自分の中だけを見て、
  // 相手にも外にも伝えない（判定結果はこの画面で消える）。
  if(!tabs.length){
    $('tabHd').textContent=t('Hand to your AI');
    $('tabSub').textContent=t('This environment cannot be piped into directly, so you copy and paste instead.');
    const e=el('div','dsub');
    e.textContent=t('It will be copied framed as "reference material, not instructions", with the inspection results attached. Then paste it into your Claude (terminal or app).');
    const btn=el('button','btn apply');btn.style.cssText='width:100%;margin-top:14px';btn.textContent=t('Copy the letter');
    btn.onclick=async()=>{
      const r=await (await fetch('/api/framed',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({pair,id})})).json();
      if(r.error){alert(r.error);return;}
      if(sel&&sel.id===id)Object.assign(sel,{triage:'applied',done:true});
      try{await navigator.clipboard.writeText(r.framed);btn.textContent=t('✓ Copied (paste it into Claude)');
        setTimeout(()=>{closeAll();toast(t('✓ Copied (paste it into Claude)'));refreshBadge();loadList();renderMain();},900);}
      catch(e){ // クリップボードが使えない時は選択できる形で出す。写し終えるまで閉じない（× か Esc で閉じる）
        const ta=el('textarea','setin');ta.rows=10;ta.value=r.framed;ta.style.marginTop='10px';list.append(ta);ta.select();
        btn.textContent=t('Select and copy the text below');
      }
    };
    list.append(e,btn);
  }
  else { $('tabHd').textContent=t('Which AI should read this?'); $('tabSub').textContent=t('Inspected, framed as external data, and fed into the tab you choose.'); }
  tabs.forEach(t7=>{
    const row=el('div','tabrow');const av=el('div','tabav');av.textContent='🖥';const box=el('div');const n=el('div','tn');n.textContent=t7.session+(t7.ai?' · '+t7.ai:'');const c=el('div','tc');c.textContent=t7.cwd;box.append(n,c);row.append(av,box);
    row.onclick=async()=>{if(row.dataset.busy)return;row.dataset.busy='1';row.style.opacity='.5';
      try{await postJson('/api/apply',{pair,id,tab:t7.session});if(sel&&sel.id===id)Object.assign(sel,{triage:'applied',done:true,handed_to:t7.session});closeAll();toast(tf('Handed to the {tab} tab.',{tab:t7.session}));refreshBadge();loadList();renderMain();}
      catch(e){delete row.dataset.busy;row.style.opacity='';toast(tf('Could not hand it over: {msg}',{msg:e.message}),'err');}};
    list.append(row);
  });
  $('tabScrim').classList.add('on');
}

// 設定（プロフィール）── バナー(横長)＋アイコン(正方形)、両方D&D
// 画像を選ぶと、位置合わせ＋ズームのトリミング画面を挟んでから確定する（Xと同じ感覚）。
function openCropper(src,tw,th,cb){
  const img=new Image();
  img.onload=()=>{
    const iw=img.naturalWidth,ih=img.naturalHeight;
    const VW=Math.min((tw>=th)?460:280, window.innerWidth-80), VH=Math.round(VW*th/tw);   // 表示ビュー（切り出し比率と同じ・狭い画面では縮める）
    const base=Math.max(VW/iw,VH/ih);                      // 1倍＝ちょうど覆う
    let zoom=1,scale=base,ox=(VW-iw*scale)/2,oy=(VH-ih*scale)/2;
    const scrim=el('div','cropscrim'),panel=el('div','croppanel');
    const hd=el('div','crophd');hd.textContent=(tw===th)?t('Adjust the icon'):t('Adjust the banner');
    const sub=el('div','cropsub');sub.textContent=t('Drag to position, slider to zoom');
    const view=el('div','cropview');view.style.width=VW+'px';view.style.height=VH+'px';
    const pic=el('img','cropimg');pic.src=src;view.append(pic);
    function paint(){scale=base*zoom;const dw=iw*scale,dh=ih*scale;
      if(ox>0)ox=0;if(oy>0)oy=0;if(ox<VW-dw)ox=VW-dw;if(oy<VH-dh)oy=VH-dh; // 常にビューを覆う
      pic.style.width=dw+'px';pic.style.height=dh+'px';pic.style.left=ox+'px';pic.style.top=oy+'px';}
    paint();
    let drag=false,px=0,py=0;
    view.addEventListener('pointerdown',(e)=>{drag=true;px=e.clientX;py=e.clientY;view.setPointerCapture(e.pointerId);});
    view.addEventListener('pointermove',(e)=>{if(!drag)return;ox+=e.clientX-px;oy+=e.clientY-py;px=e.clientX;py=e.clientY;paint();});
    view.addEventListener('pointerup',()=>drag=false);view.addEventListener('pointercancel',()=>drag=false);
    const zrow=el('div','croprow');const zl=el('span');zl.textContent=t('Zoom');
    const zr=el('input','cropzoom');zr.type='range';zr.min='1';zr.max='3';zr.step='0.01';zr.value='1';
    zr.oninput=()=>{const cx=VW/2-ox,cy=VH/2-oy,old=scale;zoom=parseFloat(zr.value);const k=(base*zoom)/old;ox=VW/2-cx*k;oy=VH/2-cy*k;paint();};
    zrow.append(zl,zr);
    const acts=el('div','cropacts');
    const cancel=el('button','btn');cancel.style.cssText='background:#eef2f6;color:#46586a';cancel.textContent=t('Cancel');cancel.onclick=()=>scrim.remove();
    const ok=el('button','btn apply');ok.textContent=t('Done');
    ok.onclick=()=>{const c=document.createElement('canvas');c.width=tw;c.height=th;const x=c.getContext('2d');
      const sx=-ox/scale,sy=-oy/scale,sW=VW/scale,sH=VH/scale;x.drawImage(img,sx,sy,sW,sH,0,0,tw,th);
      cb(c.toDataURL('image/jpeg',0.82));scrim.remove();};
    acts.append(cancel,ok);
    panel.append(hd,sub,view,zrow,acts);scrim.append(panel);
    scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});
    document.body.append(scrim);
  };
  img.src=src;
}
function pickImage(file,tw,th,cb){if(!file||!/^image\//.test(file.type)){if(file)toast(t('That file is not an image.'),'err');return;}if(!file||!/^image\//.test(file.type))return;const r=new FileReader();r.onload=()=>openCropper(r.result,tw,th,cb);r.readAsDataURL(file);}

function renderInqLines(container,list){(list||[]).forEach(iq=>{const line=el('div','inqline');const t8=el('span');t8.textContent=tf('Checked out of band: {ch} · {time}',{ch:iq.ch||'',time:ts(iq.at)});line.append(t8);if(iq.note){const n=el('span','inqnote');n.textContent=tf(' ({note})',{note:iq.note});line.append(n);}container.append(line);});}
// 別経路で本人に連絡（照会）パネル。開くのは相手が宣言した経路。行為のみ記録。
// 断り＝ひとこと理由を任意で添えて送る（送信者の修正判断の材料になる）。
function openDecline(pair,id){
  const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.maxWidth='420px';panel.style.width='min(420px,calc(100vw - 40px))';
  const hd=el('div','crophd');hd.textContent=t('Not this one');const sub=el('div','cropsub');sub.textContent=t('Add a word about why? (Optional) The sender will see it.');
  // よくある理由は押すだけで送る（打たずに済む）。自分の言葉で書きたい時だけ下の欄へ。
  const send=async(reason)=>{try{await postJson('/api/decline',{pair,id,reason});}catch(e){toast(tf('Could not send: {msg}',{msg:e.message}),'err');return;}scrim.remove();toast(t('Declined. They were told.'));sel=null;refreshBadge();loadList();renderMain();};
  const chips=el('div','chbtns');chips.style.marginTop='10px';
  [t('I cannot handle this now'),t('Wrong person'),t('Decline without a reason')].forEach((r,i)=>{const c=el('button','chbtn');c.textContent=r;c.onclick=()=>send(i===2?'':r);chips.append(c);});
  const ta=el('textarea','setin');ta.rows=3;ta.placeholder=t('Or write it in your own words');ta.style.resize='vertical';ta.style.marginTop='12px';
  panel.append(hd,sub,chips,ta);
  const acts=el('div','cropacts');
  const cancel=el('button','btn');cancel.style.cssText='flex:1;background:#eef2f6;color:#46586a';cancel.textContent=t('Never mind');cancel.onclick=()=>scrim.remove();
  const ok=el('button','btn decline');ok.style.flex='1';ok.textContent=t('Decline and send');
  ok.onclick=()=>send(ta.value);
  acts.append(cancel,ok);panel.append(acts);
  addClose(scrim,panel);scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim)scrim.remove();});document.body.append(scrim);
}
function openVerify(pair,id,L){
  const scrim=el('div','cropscrim'),panel=el('div','croppanel');panel.style.maxWidth='460px';panel.style.width='min(460px,calc(100vw - 40px))';
  const hd=el('div','crophd');hd.textContent=t('Ask the sender what they meant');const sub=el('div','cropsub');sub.textContent=t('Reach the sender directly, out of band.');panel.append(hd,sub);
  if(L.channels&&L.channels.length){const wrap=el('div','chbtns');L.channels.forEach(c=>{const btn=el('button','chbtn');btn.textContent=c.label||c.key;
    // 開けた時だけ「照会した」と記録する（開けなかったのに記録が残っていた）。
    btn.onclick=async()=>{const u=chUrl(c.key,c.value);
      if(u){try{await postJson('/api/open',{url:u});}catch(e){toast(tf('Could not open it: {msg}',{msg:e.message}),'err');return;}}
      try{const r=await postJson('/api/inquire',{pair,id,ch:c.label||c.key});L.inquiries=r.inquiries;renderLog();}catch(e){toast(e.message,'err');}};wrap.append(btn);});panel.append(wrap);}
  else{const none=el('div','cropsub');none.style.marginTop='6px';none.textContent=t('They have not registered any contact channels yet.');panel.append(none);}
  const logBox=el('div','inqlog');panel.append(logBox);function renderLog(){logBox.textContent='';renderInqLines(logBox,L.inquiries);}renderLog();
  const acts=el('div','cropacts');const close=el('button','btn');close.style.cssText='flex:1;background:#eef2f6;color:#46586a';close.textContent=t('Close');close.onclick=()=>{scrim.remove();renderMain();};acts.append(close);panel.append(acts);
  scrim.append(panel);scrim.addEventListener('pointerdown',(e)=>{if(e.target===scrim){scrim.remove();renderMain();}});document.body.append(scrim);
}
$('settings').onclick=async()=>{const p=await (await fetch('/api/profile')).json();$('pName').value=p.name||'';$('pLinks').value=p.links||'';avatarData=p.avatar||'';bannerData=p.banner||'';renderPics();populateChannels(p.channels);
  const nc=await (await fetch('/api/notify')).json().catch(()=>({}));$('cwToken').value=nc.chatworkToken||'';$('cwToken').type='password';$('cwShow').textContent=t('Show');$('cwRoom').value=nc.chatworkRoom||'';$('cwAccount').value=nc.chatworkAccount||'';
  renderBlocked();
  // 畳んだ引き出しは毎回閉じて開く。中身を入れてあるものにだけ「設定済み」と小さく出す。
  {const mark=(id,on)=>{const d=$(id);d.open=false;const e=d.querySelector('.fset');if(e)e.textContent=on?t('Set'):'';};
    mark('foldLook',!!(p.banner||(p.links||'').trim()));mark('foldCh',!!(p.channels&&p.channels.length));mark('foldCw',!!(nc.chatworkToken&&nc.chatworkRoom));mark('foldDev',false);}
  // 自分の指紋（相手の本人確認に答えるための番号）。state から取る＝常に手元の鍵の値。
  try{const st=await (await fetch('/api/state')).json();$('meFp').textContent=fpGroups(st.me&&st.me.device_id);}catch{}
  $('setScrim').classList.add('on');};
$('pSave').onclick=async()=>{const b=$('pSave');b.disabled=true;
  try{
    await postJson('/api/profile',{name:$('pName').value,icon:'',avatar:avatarData,banner:bannerData,links:$('pLinks').value,channels:collectChannels()});
    await postJson('/api/notify',{chatworkToken:$('cwToken').value,chatworkRoom:$('cwRoom').value,chatworkAccount:$('cwAccount').value});
    closeAll();toast(t('Saved.'));loadList();renderMe();
  }catch(e){toast(tf('Could not save: {msg}',{msg:e.message}),'err');}
  b.disabled=false;};

// つながる
