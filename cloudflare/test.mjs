import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const dir='.cloudflare/output/v1/workers/default';
const origin='https://atlas.example.test';
for(const r2 of [true,false])test('Worker accounts and private files in '+(r2?'R2':'D1'),async t=>{
  const mailbox=[];
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:dir+'/bundle/index.js',compatibilityDate:'2026-12-08',cf:false,
    assets:{directory:dir+'/assets',binding:'ASSETS',run_worker_first:['/studio.html'],routerConfig:{has_user_worker:true},assetConfig:{html_handling:'none'}},
    d1Databases:['DB'],r2Buckets:r2?['BUCKET']:[],
    bindings:{RESEND_API_KEY:'test',MAIL_FROM:'dev@example.test',AUTH_SECRET:crypto.randomUUID()},
    outboundService:async req=>{
      assert.equal(req.url,'https://api.resend.com/emails');
      mailbox.push(await req.json());
      return Response.json({ok:true});
    }
  }));
  t.after(()=>mf.dispose());
  const call=(path,session,data,method=data?'PUT':'GET')=>mf.dispatchFetch(origin+path,{
    method,redirect:'manual',headers:{Origin:origin,'Content-Type':'application/json',Cookie:session?.cookie||'',
      'X-Atlas-Account':session?.id||''},body:Buffer.isBuffer(data)?data:JSON.stringify(data)
  });
  const auth=(name,input,session)=>call('/api/auth/'+name,session,input,'POST');
  const api=(path,...args)=>call('/api/atlas/'+path,...args);
  const pw=crypto.randomUUID();
  async function setPassword(email,purpose='register',password=pw){
    const result=await auth(purpose,{email});
    assert.equal(result.status,200,await result.text());
    for(let i=0;!mailbox.length&&i<100;i++)await delay(20);
    const mail=mailbox.shift();
    assert.equal(mail.to[0],email);
    const secret=mail.text.split('#'+purpose+'=')[1].slice(0,43);
    const data={purpose,password,secret};
    const completed=await auth('complete',data);
    assert.equal(completed.status,200,await completed.text());
    assert.equal((await auth('complete',data)).status,400);
  }
  async function login(email,password=pw){
    const res=await auth('login',{email,password});
    assert.equal(res.status,200,await res.text());
    const cookie=res.headers.get('set-cookie').split(';')[0];
    const status=await (await api('status',{cookie})).json();
    assert.equal(status.account.email,email);
    return {cookie,id:status.account.id};
  }
  assert.equal((await call('/studio')).status,303);
  assert.equal((await call('/studio.html')).status,303);
  assert.match(await (await call('/account')).text(),/登录题库/);
  assert.match(await (await call('/atlas/app.js')).text(),/选择图片或文档/);
  assert.equal((await api('records')).status,401);
  const alice='a@example.test',bob='b@example.test';
  const name='atlas_123';
  const signup=await auth('signup',{email:name,password:pw});
  assert.equal(signup.status,200);
  const {code}=await signup.json();
  assert.equal(code.length,43);
  assert.equal((await auth('signup',{email:name,password:pw})).status,409);
  assert.equal((await auth('signup',{email:alice,password:pw})).status,400);
  const old=await login(name);
  const changed=crypto.randomUUID();
  const recovery={email:name,code,password:changed};
  const next=await auth('recover',recovery);
  assert.equal(next.status,200);
  assert.notEqual((await next.json()).code,code);
  assert.equal((await auth('recover',recovery)).status,400);
  assert.equal((await api('records',old)).status,401);
  await login(name,changed);
  await setPassword(alice);
  await setPassword(bob);
  const first=await login(alice),second=await login(alice),other=await login(bob);
  assert.match(await (await call('/studio',first)).text(),/atlas\/app.js/);
  const fileId=crypto.randomUUID(),path='files/'+fileId;
  const image=readFileSync('../docs/login.png');
  const bytes=r2?image:Buffer.concat([image,Buffer.alloc(1800000,56)]);
  assert.equal((await api(path,first,bytes)).status,200);
  assert.equal((await api(path,first,Buffer.from('changed'))).status,409);
  assert.equal((await api(path,first,bytes)).status,200);
  assert.equal((await api(path,other)).status,404);
  assert.deepEqual(Buffer.from(await (await api(path,second)).arrayBuffer()),bytes);
  const record={id:'sample',statement:'题目见下图。',steps:[],picture:true,fileId,refs:[0]};
  assert.equal((await api('records',first,record)).status,200);
  assert.equal((await api('records',other,record)).status,400);
  assert.deepEqual(await (await api('records',other)).json(),[]);
  assert.deepEqual(await (await api('records',second)).json(),[{...record,revision:1}]);
  assert.equal((await api('records',second,{...record,revision:1,review:true})).status,200);
  assert.equal((await api('records',first,{...record,revision:1})).status,409);
  assert.deepEqual(await (await api('version',first)).json(),{version:2});
  const updated=crypto.randomUUID();
  await setPassword(alice,'reset',updated);
  for(const session of [first,second])assert.equal((await api('records',session)).status,401);
  assert.equal((await auth('login',{email:alice,password:pw})).status,401);
  const fresh=await login(alice,updated);
  const db=await mf.getD1Database('DB');
  const admin=(session,data={},route='users')=>call('/api/admin/'+route,session,data,'POST');
  assert.equal((await call('/admin')).status,303);
  assert.equal((await admin()).status,401);
  assert.equal((await call('/admin',fresh)).status,403);
  assert.equal((await admin(other)).status,403);
  await db.prepare('INSERT INTO administrators VALUES(?)').bind(fresh.id).run();
  assert.equal((await call('/admin',fresh)).status,200);
  assert.equal((await call('/admin/app.js',other)).status,403);
  assert.equal((await admin({...fresh,id:other.id})).status,403);
  const info=await (await admin(fresh)).json();
  assert.equal(info.summary.total,3);
  assert.equal(info.summary.admins,1);
  assert.equal(info.summary.bytes,bytes.length);
  assert.ok(!JSON.stringify(info).includes('题目见下图'));
  assert.ok(info.users.every(u=>!('password' in u)&&u.created&&u.last_login));
  assert.equal((await (await admin(fresh,{query:'B@EXAMPLE'})).json()).matches,1);
  const change=(action,target=other.id,actor=fresh)=>admin(actor,{target,action},'change');
  assert.equal((await change('disable',fresh.id)).status,403);
  assert.equal((await change('disable',fresh.id,other)).status,403);
  assert.equal((await change('delete')).status,400);
  assert.equal((await change('revoke')).status,200);
  assert.equal((await api('records',other)).status,401);
  const bob2=await login(bob);
  assert.equal((await change('disable')).status,200);
  assert.equal((await change('disable')).status,409);
  assert.equal((await api('records',bob2)).status,401);
  assert.equal((await auth('login',{email:bob,password:pw})).status,403);
  assert.equal((await (await admin(fresh,{filter:'disabled'})).json()).matches,1);
  assert.equal((await change('enable')).status,200);
  assert.equal((await api('records',bob2)).status,401);
  await login(bob);
  const log=await (await admin(fresh)).json();
  assert.deepEqual(log.history.map(e=>e.action),['enable','disable','revoke']);
  await db.prepare('INSERT INTO administrators VALUES(?)').bind(other.id).run();
  assert.equal((await change('disable')).status,409);
  await db.prepare('DELETE FROM administrators WHERE owner=?').bind(fresh.id).run();
  assert.equal((await admin(fresh)).status,403);
  assert.equal((await api(path,fresh)).status,200);
  assert.equal((await auth('logout',{},fresh)).status,200);
  assert.equal((await api(path,fresh)).status,401);
});

test('existing D1 accounts migrate without modifying credentials or granting admin',async t=>{
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:dir+'/bundle/index.js',compatibilityDate:'2026-12-08',cf:false,
    d1Databases:['DB'],bindings:{AUTH_SECRET:crypto.randomUUID()}
  }));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  const id=crypto.randomUUID();
  const session=Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const digest=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(session))).toString('hex');
  await db.batch([
    db.prepare('CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL)'),
    db.prepare('CREATE TABLE sessions(digest TEXT PRIMARY KEY,owner TEXT NOT NULL,expires INTEGER NOT NULL)'),
    db.prepare("INSERT INTO users VALUES(?,'admin','unchanged')").bind(id),
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').bind(digest,id,Date.now()+60000)
  ]);
  const headers={Cookie:'__Host-atlas='+session,Origin:origin,'X-Atlas-Account':id,'Content-Type':'application/json'};
  const status=await (await mf.dispatchFetch(origin+'/api/atlas/status',{headers})).json();
  assert.equal(status.account.id,id);
  assert.equal(status.account.admin,0);
  assert.equal((await db.prepare('SELECT password FROM users').first()).password,'unchanged');
  assert.equal((await mf.dispatchFetch(origin+'/admin',{headers})).status,403);
  await db.prepare('INSERT INTO administrators VALUES(?)').bind(id).run();
  const data=await (await mf.dispatchFetch(origin+'/api/admin/users',{method:'POST',headers,body:'{}'})).json();
  assert.equal(data.users[0].created,null);
  assert.equal(data.users[0].sessions,1);
  const wrongOrigin=await mf.dispatchFetch(origin+'/api/admin/change',{
    method:'POST',headers:{...headers,Origin:'https://another.example.test'},body:'{}'});
  assert.equal(wrongOrigin.status,403);
});
