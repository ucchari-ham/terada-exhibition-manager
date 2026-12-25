const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const nodes=new Map();function $(id){if(!nodes.has(id))nodes.set(id,{hidden:false,inert:false,open:false,textContent:'',classList:{add(){},remove(){}},addEventListener(){},replaceChildren(){}});return nodes.get(id)}
const context={console,window:{},$,alert:()=>{},localStorage:{getItem(){return null},setItem(){}},show(){},db:null,cloudReady:false,page:'ホーム',firebase:{firestore:{FieldValue:{serverTimestamp:()=>123}}}};
vm.createContext(context);vm.runInContext(fs.readFileSync(__dirname+'/cloud.js','utf8').replace(/\ninitCloud\(\);\s*$/,''),context);
(async()=>{
 const result=await vm.runInContext("(async()=>{const a=blank();a.events.push('展示会');a.customers.push({id:'c',company:'架空株式会社',companyId:'g',photo:'data:image/jpeg;base64,abc'});let b=copy(a);b.customers[0].name='担当者';b.engagements.push({id:'r',company:'架空株式会社',companyId:'g'});let diff=changesBetween(a,b);let removed=changesBetween(b,blank());return {diff,removed,photo:projectRecords(a).get('customers:c').data.photo}})()",context);
 assert.equal(result.diff.length,2);assert.equal(result.removed.length,3);assert.equal(result.photo,undefined);assert.ok(result.removed.every(x=>x.deleted));
 await vm.runInContext("cloudReady=true;online=true;uid='u';db=blank();viewMap=new Map();remoteMap=new Map();let records=new Map();fire={collection:n=>({doc:id=>({id:id||'aud',kind:n})}),runTransaction:async fn=>{let staged=[];let result=await fn({get:async ref=>({exists:records.has(ref.id),data:()=>records.get(ref.id)}),set:(ref,v)=>staged.push([ref.id,v])});for(const [id,v] of staged)records.set(id,v);return result}};$('dlg').open=true;",context);
 assert.equal(await vm.runInContext("change(()=>db.events.push('TEST'))",context),true);
 assert.equal(await vm.runInContext("records.get('events:TEST').rev",context),1);
 assert.equal(await vm.runInContext("records.get('aud').actor",context),'u');
 await vm.runInContext("records.set('events:TEST',{...records.get('events:TEST'),rev:2});",context);
 assert.equal(await vm.runInContext("change(()=>db.events=[])",context),false);
 assert.equal(await vm.runInContext("db.events.length",context),1);
 assert.equal(await vm.runInContext("records.get('events:TEST').rev",context),2);
 console.log('PASS: record diff, photo exclusion, tombstones, simulated transaction and conflicting revision rejection');
})().catch(e=>{console.error(e);process.exitCode=1});