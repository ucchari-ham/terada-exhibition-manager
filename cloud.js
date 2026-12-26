'use strict';
const firebaseConfig={apiKey:"AIzaSyDd5S1D7jwZLhOKjQNVY0JsBKN-NwMmDns",authDomain:"terada-exhibition-manager.firebaseapp.com",projectId:"terada-exhibition-manager",storageBucket:"terada-exhibition-manager.firebasestorage.app",messagingSenderId:"910726542375",appId:"1:910726542375:web:46868b43b100794a8a4a02"};
function validSharedPeriod(p){return !!p&&[p.startDate,p.endDate].every(v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v)&&p.startDate<=p.endDate}
const blank=()=>({events:[],eventPeriods:[],customers:[],engagements:[],scans:[],batchCards:[],batchImports:[]});
const copy=x=>JSON.parse(JSON.stringify(x));
const localDrafts=x=>({scans:x.scans||[],batchCards:x.batchCards||[],batchImports:x.batchImports||[]});
const recordKey=(kind,id)=>kind+':'+encodeURIComponent(String(id));
function projectRecords(state){
 const m=new Map();
 for(const kind of ['events','customers','engagements']){
  for(const item of state[kind]||[]){
   const data=kind==='events'?{name:item}:copy(item);if(kind==='events'&&Array.isArray(state.eventPeriods)){const p=state.eventPeriods.find(x=>x&&x.name===item);if(p&&validSharedPeriod(p)){data.startDate=p.startDate;data.endDate=p.endDate}}
   delete data.photo;
   const id=kind==='events'?item:data.id;
   if(typeof id!=='string'||!id||recordKey(kind,id).length>1400)throw Error('登録IDが不正または長すぎます。');
   const key=recordKey(kind,id);if(m.has(key))throw Error('重複IDがあります。');
   m.set(key,{kind,data});
  }
 }
 return m;
}
function ordered(x){if(Array.isArray(x))return x.map(ordered);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,ordered(x[k])]));return x}
const equal=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
function changesBetween(before,after){
 const a=projectRecords(before),b=projectRecords(after),result=[];
 for(const [key,v] of b)if(!equal(a.get(key),v))result.push({key,...v,deleted:false});
 for(const [key,v] of a)if(!b.has(key))result.push({key,kind:v.kind,data:{},deleted:true});
 return result;
}
let auth,fire,uid='',memberLabel='',stopMember,stopRecords,session=0,viewMap=new Map(),remoteMap=new Map(),blockedModal=false,online=false;
window.cloudSaving=false;
function requireEvent(){if(!cloudReady)return false;if(db.events.length)return true;closeD();show('展示会');alert('先に展示会を追加してください。');return false}
function gate(message,user=null){
 cloudReady=false;online=false;uid='';memberLabel='';viewMap=new Map();remoteMap=new Map();db=blank();blockedModal=false;
 $('appMain').hidden=true;$('appMain').inert=true;$('view').replaceChildren();$('appNotice').textContent='';$('syncStatus').textContent='';
 if($('dlg').open)$('dlg').close();$('dlg').replaceChildren();unlockModal();
 $('authGate').hidden=false;$('loginForm').hidden=!!user;$('gateLogout').hidden=!user;$('authStatus').textContent=message;
}
function draftKey(){return 'tem-cloud-drafts-v1:'+uid}
function readDrafts(){try{return localDrafts(JSON.parse(localStorage.getItem(draftKey()))||{})}catch{return localDrafts({})}}
function writeDrafts(){localStorage.setItem(draftKey(),JSON.stringify(localDrafts(db)))}
function status(text){$('syncStatus').textContent=memberLabel+' ｜ '+text}
function refresh(){
 if(!cloudReady||window.cloudSaving||$('dlg').open)return;
 const drafts=localDrafts(db),fresh={...blank(),...drafts};
 for(const r of remoteMap.values())if(!r.deleted){
  if(r.kind==='events'){fresh.events.push(r.data.name);if(validSharedPeriod(r.data))fresh.eventPeriods.push({name:r.data.name,startDate:r.data.startDate,endDate:r.data.endDate})}
  else if(r.kind==='customers'||r.kind==='engagements')fresh[r.kind].push(copy(r.data));
 }
 fresh.events.sort((a,b)=>a.localeCompare(b,'ja'));db=fresh;viewMap=new Map(remoteMap);
 const q=$('q')?.value,ev=$('ev')?.value;
 show(page);if($('q')&&q!==undefined){$('q').value=q;if(ev!==undefined&&[...$('ev').options].some(o=>o.value===ev))$('ev').value=ev;rows()}
}
window.cloudAfterClose=()=>{blockedModal=false;refresh()};
$('dlg').addEventListener('cancel',e=>{if(window.cloudSaving)e.preventDefault()});
function mergeRemote(key,r){if(!remoteMap.has(key)||remoteMap.get(key).rev<=r.rev)remoteMap.set(key,r)}
async function change(fn){
 if(!cloudReady||window.cloudSaving||blockedModal){alert('保存できません。編集画面を閉じて再度開いてください。');return false}
 const old=copy(db),userId=uid,seq=session;let pending,remoteCommitted=false;
 window.cloudSaving=true;$('appMain').inert=true;$('dlg').classList.add('sync-busy');status('保存中…');
 try{
  fn();pending=changesBetween(old,db);
  if(pending.length>200)throw Error('一度に変更できるのは200件までです。');
  if(pending.length){
   if(!online)throw Error('通信が切れています。オンラインにして再度お試しください。');
   const audit=fire.collection('audit').doc(),ts=firebase.firestore.FieldValue.serverTimestamp();
   const results=await fire.runTransaction(async tx=>{
    const refs=pending.map(p=>fire.collection('records').doc(p.key));
    const snaps=await Promise.all(refs.map(r=>tx.get(r)));
    const writes=pending.map((p,i)=>{
     const previous=snaps[i].exists?snaps[i].data():null,expected=viewMap.get(p.key);
     if((previous?.rev||0)!==(expected?.rev||0)||(!expected&&previous))throw Error('他の社員が先に更新しました。入力を控え、閉じて最新情報から編集してください。');
     if(previous?.deleted&&!expected?.deleted)throw Error('削除済みの情報です。');
     if(previous?.deleted&&!p.deleted)throw Error('削除済みIDは再利用できません。');
     return {kind:p.kind,data:p.data,deleted:p.deleted,rev:(previous?.rev||0)+1,createdBy:previous?.createdBy||userId,createdAt:previous?.createdAt||ts,updatedBy:userId,updatedAt:ts,auditId:audit.id};
    });
    const revisions=Object.fromEntries(pending.map((p,i)=>[p.key,writes[i].rev]));
    tx.set(audit,{actor:userId,at:ts,changes:revisions});
    writes.forEach((v,i)=>tx.set(refs[i],v));return writes;
   });
   remoteCommitted=true;
   if(seq!==session||uid!==userId)return false;
   pending.forEach((p,i)=>{viewMap.set(p.key,results[i]);mergeRemote(p.key,results[i])});
  }
  if(!equal(localDrafts(old),localDrafts(db))){
   try{writeDrafts()}catch(err){if(!remoteCommitted)throw Error('端末の保存容量が不足しています。');Object.assign(db,localDrafts(old));alert('クラウド保存は完了しましたが、端末の未登録一覧を更新できませんでした。重複登録に注意してください。')}
  }
  show(page);status(online?'同期中・保存済み':'オフライン');return true;
 }catch(err){
  if(seq===session){db=old;blockedModal=$('dlg').open;status('保存失敗（未保存）');alert('保存できませんでした。'+(err?.message||'通信・権限を確認してください。')+' 入力内容を控え、画面を閉じてから再度お試しください。')}
  return false;
 }finally{window.cloudSaving=false;$('dlg').classList.remove('sync-busy');if(cloudReady)$('appMain').inert=false;if(!$('dlg').open && cloudReady)refresh()}
}
function legacyBackup(){try{const raw=localStorage.getItem('tem-demo');if(!raw)return alert('このブラウザに旧端末データはありません。');download(raw,'terada-legacy-backup.json')}catch{alert('旧データを読み込めませんでした。')}}
function cloudBackup(){if(cloudReady)download(JSON.stringify({events:db.events,eventPeriods:db.eventPeriods||[],customers:db.customers,engagements:db.engagements}), 'terada-cloud-backup.json')}
function importBackup(){
 if(!cloudReady||window.cloudSaving)return;
 const picker=document.createElement('input');picker.type='file';picker.accept='.json,application/json';
 picker.onchange=async()=>{
  try{
   const file=picker.files[0];if(!file)return;if(file.size>20000000)throw Error('ファイルが大きすぎます');
   const incoming=JSON.parse(await file.text());
   if(!Array.isArray(incoming.events)||!Array.isArray(incoming.customers)||incoming.events.some(x=>typeof x!=='string'||!x.trim()||x.length>150)||incoming.customers.some(x=>!x||typeof x.id!=='string'||typeof x.company!=='string'))throw Error('バックアップ形式が不正です。');
   if(incoming.engagements!==undefined&&!Array.isArray(incoming.engagements))throw Error('商談形式が不正です。');
   incoming.customers=incoming.customers.filter(x=>x.id!=='demo');
   incoming.events=incoming.events.filter(x=>!x.includes('（デモ）'));if(incoming.engagements)incoming.engagements=incoming.engagements.filter(x=>x.id!=='legacy:demo');
   migrateCompanies(incoming);projectRecords(incoming);
   const p=projectRecords(incoming),known=projectRecords(db);
   const additions=[...p].filter(([key])=>!known.has(key)&&!viewMap.has(key));
   if(!additions.length)return alert('追加できる新しいデータはありません。');
   if(additions.length>200)throw Error('200件以下に分けて取り込んでください。');
   if(!confirm(additions.length+'件を追加します。既存IDは上書きしません。名刺画像・未登録名刺は移行対象外です。実データは同期検証完了後に取り込んでください。続行しますか？'))return;
   if(await change(()=>{for(const [,v] of additions){if(v.kind==='events'){db.events.push(v.data.name);if(validSharedPeriod(v.data))(db.eventPeriods||=[]).push({name:v.data.name,startDate:v.data.startDate,endDate:v.data.endDate})}else db[v.kind].push(v.data)}}))alert('追加移行が完了しました。');
  }catch(e){alert('移行できません：'+e.message)}
 };
 picker.click()
}
function initCloud(){
 if(!window.firebase){$('authStatus').textContent='Firebase SDKを読み込めません。通信環境を確認してください。';return}
 firebase.initializeApp(firebaseConfig);auth=firebase.auth();fire=firebase.firestore();
 $('loginForm').onsubmit=async e=>{e.preventDefault();const f=e.currentTarget,b=$('loginButton');b.disabled=true;$('authStatus').textContent='ログイン中…';try{await auth.signInWithEmailAndPassword(f.elements.email.value.trim(),f.elements.password.value);f.reset()}catch{$('authStatus').textContent='ログインできません。メールアドレス、パスワードをご確認ください。'}finally{b.disabled=false}};
 const logout=async()=>{if(window.cloudSaving)return;if($('dlg').open&&!confirm('未保存の入力を破棄してログアウトしますか？'))return;await auth.signOut()};
 $('logoutButton').onclick=logout;$('gateLogout').onclick=logout;
 let waitTimer=null, retrying=false;
 // Works with older cached index.html as well.
 let retryButton=$('gateRetry');
 if(!retryButton){retryButton=document.createElement('button');retryButton.id='gateRetry';retryButton.type='button';retryButton.className='muted-action';retryButton.textContent='接続を再試行';retryButton.hidden=true;$('gateLogout').before(retryButton)}
 const clearWait=()=>{if(waitTimer!==null)clearTimeout(waitTimer);waitTimer=null};
 function begin(user){
  clearWait();const seq=++session;stopMember?.();stopRecords?.();stopMember=stopRecords=null;
  gate(user?'社員権限を確認中…':'登録済みの社員アカウントでログインしてください。',user);retryButton.hidden=!user;
  if(!user)return;
  let phase='社員権限';
  function fail(message){if(seq!==session)return;clearWait();stopRecords?.();stopRecords=null;gate(message,user);retryButton.hidden=false}
  waitTimer=setTimeout(()=>{if(seq===session&&!cloudReady){$('authStatus').textContent=phase+'の接続確認に時間がかかっています。通信環境を確認して「接続を再試行」を押してください。';retryButton.hidden=false}},12000);
  stopMember=fire.collection('members').doc(user.uid).onSnapshot({includeMetadataChanges:true},snap=>{
   if(seq!==session||snap.metadata.fromCache)return;
   if(!snap.exists||snap.data().active!==true){fail('社員権限が未登録です。管理者へ連絡してください。');return}
   if(stopRecords)return;
   phase='共有データ';$('authStatus').textContent='社員権限を確認しました。共有データを取得中…';
   uid=user.uid;memberLabel=snap.data().name||user.email||'社員';
   stopRecords=fire.collection('records').onSnapshot({includeMetadataChanges:true},snapshot=>{
    if(seq!==session)return;
    if(snapshot.metadata.fromCache||snapshot.metadata.hasPendingWrites){online=false;if(cloudReady)status('接続確認中／未同期');return}
    try{
     online=true;snapshot.forEach(doc=>mergeRemote(doc.id,doc.data()));
     if(!cloudReady){db={...blank(),...readDrafts()};cloudReady=true;page='ホーム';refresh();$('authGate').hidden=true;$('appMain').hidden=false;$('appMain').inert=false;clearWait();retryButton.hidden=true;status('同期済み');handleScanRoute()}
     else{refresh();status($('dlg').open?'同期済み（編集中の更新は閉じた後に反映）':'同期済み')}
    }catch(err){console.error('Application initialization/update failed',err);fail('共有データを表示できませんでした。接続を再試行してください。')}
   },()=>fail('共有データにアクセスできません。通信環境・権限を確認してください。'));
  },()=>fail('社員権限を確認できません。通信環境を確認し、再試行してください。'));
 }
 retryButton.onclick=async()=>{
  if(retrying||cloudReady||window.cloudSaving||!auth.currentUser)return;
  retrying=true;retryButton.disabled=true;clearWait();
  const user=auth.currentUser,seq=++session;stopMember?.();stopRecords?.();stopMember=stopRecords=null;
  $('authStatus').textContent='通信を再接続しています…';
  try{await fire.disableNetwork();await fire.enableNetwork()}catch(err){console.warn('Reconnect failed',err)}
  finally{retrying=false;retryButton.disabled=false;if(seq===session&&auth.currentUser?.uid===user.uid)begin(auth.currentUser)}
 };
 auth.onAuthStateChanged(begin,()=>{clearWait();gate('ログイン状態を確認できません。画面を再読み込みしてください。');retryButton.hidden=true});
}
initCloud();
