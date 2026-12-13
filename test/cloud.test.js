import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/database.js';
import {makeServer} from '../server/http.js';
import {createMailer} from '../server/mail.js';
import {examples} from '../public/atlas/examples.js';

const origin='https://atlas.example.test';
const password=randomUUID();
const alice='alice@example.test',bob='bob@example.test';
const mails=[];
let db,server,url;
async function request(path,{method='GET',session,data,originHeader=origin}={}) {
  const headers={origin:originHeader,'Content-Type':'application/json'};
  if(session) Object.assign(headers,{Cookie:session.cookie,'X-Atlas-Account':session.id});
  return fetch(url+'/api/'+path,{method,headers,redirect:'manual',
    body:Buffer.isBuffer(data)?data:JSON.stringify(data)});
}
const auth=(path,data,session)=>request('auth/'+path,{method:'POST',data,session});
const put=(path,data,session)=>request('atlas/'+path,{method:'PUT',data,session});
const get=(path,session)=>request('atlas/'+path,{session});
async function start(path) {
  db=openDatabase(path);
  server=makeServer({db,origin,deliver:async msg=>mails.push(msg)});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port;
}
async function stop(){
  await new Promise(resolve=>server.close(resolve));
  db.close();
}
async function issue(email,purpose='register'){
  const r=await auth(purpose,{email});
  assert.equal(r.status,200);
  const mail=mails.at(-1);
  assert.equal(mail.email,email);
  assert(mail.link.startsWith(origin+'/account#'+purpose+'='));
  return {purpose,secret:mail.link.split('=')[1],password};
}
async function login(email,pw=password){
  const result=await auth('login',{email,password:pw});
  assert.equal(result.status,200);
  const header=result.headers.get('set-cookie');
  for(const field of ['__Host-atlas=','Secure','HttpOnly','SameSite=Lax','Path=/']) assert(header.includes(field));
  const cookie=header.split(';')[0];
  const status=await (await get('status',{cookie,id:''})).json();
  assert.equal(status.account.email,email.toLowerCase());
  return {cookie,id:status.account.id};
}

test('independent accounts and persistent storage',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'atlas-test-'));
  const path=join(dir,'test.sqlite');
  await start(path);
  t.after(async()=>{await stop();rmSync(dir,{recursive:true,force:true})});
  let first,second,other;
  const fileId=randomUUID(),file='files/'+fileId,bytes=Buffer.from('example document');
  const record={...examples[0],fileId,review:true,nextReview:123,practice:'再练习'};
  await t.test('registration, purpose, single use and normalized email',async()=>{
    assert.throws(()=>createMailer({local:false}));
    assert.equal((await get('records')).status,401);
    assert.equal((await fetch(url+'/studio',{redirect:'manual'})).status,303);
    assert.equal((await fetch(url+'/data/atlas.sqlite')).status,404);
    assert.equal((await request('auth/register',{method:'POST',data:{email:alice},originHeader:'https://other.invalid'})).status,403);
    const signup=await issue(alice);
    assert.equal((await auth('login',{email:alice,password})).status,401);
    assert.equal((await auth('complete',{...signup,purpose:'reset'})).status,400);
    assert.equal((await auth('complete',{...signup,password:'bad'})).status,400);
    assert.equal((await auth('complete',signup)).status,200);
    assert.equal((await auth('complete',signup)).status,400);
    assert(!db.prepare('SELECT password FROM users').get().password.includes(password));
    assert.equal((await auth('complete',await issue(bob))).status,200);
    first=await login(alice.toUpperCase());
    second=await login(alice);
    other=await login(bob);
    assert.notEqual(first.cookie,second.cookie);
    assert.equal(first.id,second.id);
    assert.notEqual(first.id,other.id);
  });
  await t.test('attachment ownership, stale tabs and independent records',async()=>{
    assert.equal((await put(file,bytes,first)).status,200);
    assert.equal((await put(file,bytes,first)).status,200);
    assert.equal((await put(file,Buffer.from('different'),first)).status,409);
    assert.equal((await put('records',{...record,owner:other.id},first)).status,200);
    assert.equal((await get(file,other)).status,404);
    assert.equal((await put('records',record,other)).status,400);
    assert.equal((await put('records',record,{...other,id:first.id})).status,401);
    assert.deepEqual(await (await get('records',other)).json(),[]);
    assert.equal((await put(file,Buffer.from('another copy'),other)).status,200);
    assert.equal((await put('records',{...record,title:'private'},other)).status,200);
    assert.equal((await get(file,second)).status,200);
    const [item]=await (await get('records',second)).json();
    assert.deepEqual(item,{...record,revision:1});
    assert.equal((await put('records',{...item,practice:'已掌握'},second)).status,200);
    assert.equal((await put('records',item,first)).status,409);
    assert.deepEqual(await (await get('version',first)).json(),{version:2});
    assert.equal((await request('atlas/model',{method:'POST',session:first,data:{}})).status,403);
  });
  await t.test('data and session survive restart',async()=>{
    await stop();
    await start(path);
    assert.equal((await get(file,first)).status,200);
    assert.deepEqual(Buffer.from(await (await get(file,second)).arrayBuffer()),bytes);
    assert.equal((await (await get('records',first)).json())[0].practice,'已掌握');
    assert.equal((await (await get('records',other)).json())[0].title,'private');
  });
  await t.test('expired links, password reset, session revocation, logout',async()=>{
    const expired=await issue(alice,'reset');
    db.exec('UPDATE links SET expires=0');
    assert.equal((await auth('complete',expired)).status,400);
    const data=await issue(alice,'reset');
    const updated=randomUUID();
    assert.equal((await auth('complete',{...data,password:updated})).status,200);
    assert.equal((await auth('complete',data)).status,400);
    for (const s of [first,second]) assert.equal((await get('records',s)).status,401);
    assert.equal((await auth('login',{email:alice,password})).status,401);
    const fresh=await login(alice,updated);
    assert.equal((await get('records',fresh)).status,200);
    assert.equal((await auth('logout',{},fresh)).status,200);
    assert.equal((await get('records',fresh)).status,401);
    assert.equal((await get('records',other)).status,200);
    assert.equal((await get(file,other)).status,200);
    await auth('reset',{email:alice});
    assert.equal((await auth('reset',{email:alice})).status,429);
  });
});
