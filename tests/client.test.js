import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
const source=fs.readFileSync('public/db.js','utf8');
function client({pending=[],cache=[],status=200,quota=false}={}) {
  const store={'wd-outbox':JSON.stringify(pending),'wd-cache':JSON.stringify(cache)},handlers={},requests=[];
  const window={addEventListener:(k,f)=>handlers[k]=f,dispatchEvent:()=>{}};
  const ctx={window,navigator:{onLine:true},CustomEvent:class{},setInterval:()=>{},localStorage:{getItem:k=>store[k],setItem:(k,v)=>{if(quota)throw new Error('Storage full');store[k]=v;}},fetch:async(url,options)=>{requests.push({url,...options});return {ok:status===200,status,json:async()=>({error:'Unavailable'})};}};
  vm.runInNewContext(source,ctx);
  return {window,ctx,store,requests,online:()=>handlers.online()};
}
const op={method:'PUT',id:'one',body:{status:'sent',rounds:[{text:'Offline writing',marks:[]}]}};
test('HTTP failures retain queued writing and expose recovery data',async()=>{
  for(const status of [400,401,403,409,429,500,503]){
    const c=client({pending:[op],status});c.online();await new Promise(r=>setImmediate(r));
    assert.equal(c.window.deskPending(),1);assert.equal(c.window.deskExportPending()[0].body.rounds[0].text,'Offline writing');assert.ok(c.window.deskSyncError);
  }
});
test('successful retries remove only acknowledged writing',async()=>{
  const c=client({pending:[op]});c.online();await new Promise(r=>setImmediate(r));assert.equal(c.window.deskPending(),0);
});
test('direct edits include original field values for conflict detection',async()=>{
  const c=client({cache:[{id:'one',draft:'original',status:'sent',rounds:[]}]});
  const db=await c.window.claude.use('db');await db.collection().doc('one').update({draft:'new'});
  assert.equal(JSON.parse(c.requests[0].body)._base.draft,'original');
  await db.collection().doc('one').update({draft:'newer'});
  assert.equal(JSON.parse(c.requests[1].body)._base.draft,'new');
});
test('rejected direct edits reject; transient failures queue',async()=>{
  const c=client({status:400});const db=await c.window.claude.use('db');await assert.rejects(db.collection().doc('one').set(op.body));
  const transient=client({status:503});const db2=await transient.window.claude.use('db');await db2.collection().doc('one').set(op.body);assert.equal(transient.window.deskPending(),1);
});
test('storage failures do not acknowledge offline saves',async()=>{
  const c=client({quota:true});c.ctx.navigator.onLine=false;const db=await c.window.claude.use('db');assert.throws(()=>db.collection().doc('one').set(op.body),/Storage full/);
});

test('delayed writes retain the version from when editing began',async()=>{
  const c=client({cache:[{id:'one',status:'sent',rounds:[],draft:'old'}]});
  const db=await c.window.claude.use('db');const first=db.collection().doc('one'),second=db.collection().doc('one');
  await first.update({draft:'first'});await second.update({draft:'second'});
  assert.equal(JSON.parse(c.requests[1].body)._base.draft,'old');
});
