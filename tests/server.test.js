import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import net from 'node:net';

const seed = () => ({status:'sent',rounds:[{text:'Original passage',marks:[]}],draft:'old'});
async function launch(t, initial) {
  const dir = await mkdtemp(path.join(tmpdir(), 'desk-test-'));
  if (initial !== undefined) await writeFile(path.join(dir,'entries.json'),initial);
  const probe = net.createServer();
  await new Promise(r=>probe.listen(0,'127.0.0.1',r));
  const port=probe.address().port;await new Promise(r=>probe.close(r));
  const child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',b=>errors+=b);
  t.after(async()=>{if(child.exitCode===null){child.kill();await new Promise(r=>child.once('exit',r));}await rm(dir,{recursive:true,force:true});});
  await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('exit',()=>reject(new Error(errors)));});
  const request=async(id,method='GET',body)=>{
    const r=await fetch(`http://127.0.0.1:${port}/api/entries${id?'/'+id:''}`,{method,headers:{'content-type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  };
  return {request,port,dir,child};
}

test('valid edits persist; invalid entries leave existing writing intact',async t=>{
  const {request}=await launch(t);
  assert.equal((await request('one','PUT',seed())).status,200);
  for (const bad of [{status:'wat'}, {rounds:[]},{rounds:[{text:42,marks:[]}]},{rounds:[{text:' ',marks:[]}]},{rounds:[{text:'abc',marks:[{id:'bad"',start:0,end:1}]}]},{id:'other'}]) {
    assert.equal((await request('one','PATCH',bad)).status,400);
    assert.equal((await request()).body[0].rounds[0].text,'Original passage');
  }
  assert.equal((await request('one','PATCH',{status:'passed'})).status,200);
});

test('overlapping PATCH bodies preserve independent fields',async t=>{
  const {request,port}=await launch(t);await request('one','PUT',seed());
  const socket=net.createConnection(port,'127.0.0.1');await new Promise(r=>socket.once('connect',r));
  const body=JSON.stringify({draft:'new'});
  socket.write(`PATCH /api/entries/one HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n`+body[0]);
  await request('one','PATCH',{title:'Concurrent title'});
  const done=new Promise(r=>socket.once('end',r));socket.resume();socket.end(body.slice(1));await done;
  const entry=(await request()).body[0];assert.equal(entry.title,'Concurrent title');assert.equal(entry.draft,'new');
});

test('stale field changes are rejected rather than overwriting work',async t=>{
  const {request}=await launch(t);await request('one','PUT',seed());
  assert.equal((await request('one','PATCH',{draft:'first',_base:{draft:'old'}})).status,200);
  assert.equal((await request('one','PATCH',{draft:'second',_base:{draft:'old'}})).status,409);
  assert.equal((await request()).body[0].draft,'first');
});

test('corrupt storage prevents startup and preserves the file',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'desk-corrupt-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'entries.json');await writeFile(file,'{broken');
  const child=spawn(process.execPath,['server.js'],{env:{...process.env,DATA_DIR:dir,PORT:'0'},stdio:'ignore'});
  const code=await new Promise(r=>child.once('exit',r));assert.notEqual(code,0);assert.equal(await readFile(file,'utf8'),'{broken');
});
