import {body,check,digest,equal,limit,passwordHash,token} from './security.js';

const invalid='链接已失效或已使用，请重新申请。';
const ttl=604800;
const cookie=(value,age)=>({'Set-Cookie':'__Host-atlas='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+age});
export const sessionKey=req=>digest(req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-atlas=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1]||'');

export async function current(req,db){
  return db.prepare(`SELECT u.id,u.email,EXISTS(SELECT 1 FROM administrators WHERE owner=u.id) AS admin
    FROM sessions s JOIN users u ON u.id=s.owner JOIN account_state a ON a.owner=u.id AND a.disabled=0
    WHERE s.digest=? AND s.expires>?`).bind(await sessionKey(req),Date.now()).first();
}

async function sendLink(env,origin,email,purpose){
  const db=env.DB;
  const found=await db.prepare('SELECT 1 FROM users WHERE email=?').bind(email).first();
  if(Boolean(found)===(purpose==='register'))return;
  const secret=token(),key=await digest(secret);
  await db.prepare('INSERT INTO links VALUES(?,?,?,?)').bind(key,email,purpose,Date.now()+1200000).run();
  const subject='几何手札 · '+(purpose==='register'?'验证邮箱':'重置密码');
  const text='请在 20 分钟内打开以下一次性链接，设置密码。请勿转发此链接。\n\n'+
    origin+'/account#'+purpose+'='+secret+'\n\n若非本人操作，请忽略本邮件。';
  try{
    const result=await fetch('https://api.resend.com/emails',{
      method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({from:env.MAIL_FROM,to:[email],subject,text}),signal:AbortSignal.timeout(12000)
    });
    if(!result.ok) throw Error('Mail failed');
  }catch{
    await db.prepare('DELETE FROM links WHERE digest=?').bind(key).run();
    console.error(JSON.stringify({event:'mail_failed'}));
  }
}

async function complete(env,{purpose,secret,password}){
  check(['register','reset'].includes(purpose)&&typeof secret==='string'&&secret.length===43,400,invalid);
  const key=await digest(secret),db=env.DB;
  const lookup='SELECT email FROM links WHERE digest=? AND purpose=? AND expires>?';
  check(await db.prepare(lookup).bind(key,purpose,Date.now()).first(),400,invalid);
  const hash=await passwordHash(env.AUTH_SECRET,password);
  // The trigger consumes all links for this email in the same transaction.
  const change=purpose==='register'?
    db.prepare(`INSERT OR IGNORE INTO users(id,password,email) SELECT ?,?,email FROM (${lookup}) RETURNING email`)
      .bind(crypto.randomUUID(),hash,key,purpose,Date.now()):
    db.prepare(`UPDATE users SET password=? WHERE email=(${lookup}) RETURNING email`)
      .bind(hash,key,purpose,Date.now());
  const row=await change.first();
  check(row,400,invalid);
  return Response.json({ok:true,email:row.email});
}

// A username never contains @, so it cannot claim an unverified email address.
const username=/^[a-z0-9_][a-z0-9_-]{2,31}$/;
async function localAccount(env,ip,name,data,signup){
  const db=env.DB;
  check(username.test(name),400,'用户名请用 3 至 32 位英文字母、数字、下划线或短横线，不能以短横线开头。');
  await limit(db,'local:'+ip,10,3600000);
  const invalid='用户名或恢复码不正确。';
  const lookup="SELECT 1 FROM links WHERE email=? AND purpose='recover' AND digest=?";
  let prior;
  if(!signup){
    check(typeof data.code==='string'&&data.code.length===43,400,invalid);
    prior=await digest(data.code);
    check(await db.prepare(lookup).bind(name,prior).first(),400,invalid);
  }
  const hash=await passwordHash(env.AUTH_SECRET,data.password);
  const code=token();
  // Existing triggers remove all prior recovery codes and revoke sessions on
  // password change. Only the transaction that wrote this salted hash may issue a code.
  const change=signup?
    db.prepare('INSERT OR IGNORE INTO users VALUES(?,?,?)').bind(crypto.randomUUID(),name,hash):
    db.prepare('UPDATE users SET password=? WHERE email=? AND EXISTS ('+lookup+')').bind(hash,name,name,prior);
  const [,issued]=await db.batch([change,
    db.prepare("INSERT INTO links SELECT ?,email,'recover',? FROM users WHERE email=? AND password=?")
      .bind(await digest(code),Number.MAX_SAFE_INTEGER,name,hash)
  ]);
  check(issued.meta.changes===1,signup?409:400,signup?'该用户名已被使用。':invalid);
  return Response.json({ok:true,code});
}

export async function auth(req,env,ctx,action){
  const db=env.DB;
  const ip=req.headers.get('CF-Connecting-IP')||'local';
  const data=await body(req,4096);
  if(action==='logout'){
    await db.prepare('DELETE FROM sessions WHERE digest=?').bind(await sessionKey(req)).run();
    return Response.json({ok:true},{headers:cookie('',0)});
  }
  check(env.AUTH_SECRET?.length>=32,503,'管理员尚未配置账号服务。');
  await limit(db,'auth:'+ip,70);
  if(action==='complete')return complete(env,data);
  const email=typeof data.email==='string'?data.email.trim().toLowerCase():'';
  if(action==='signup'||action==='recover')return localAccount(env,ip,email,data,action==='signup');
  if(action!=='login'||!username.test(email))
    check(email.length<=254 && /^[a-z0-9_+.%'-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)
    && !email.includes('..')&&!email.startsWith('.')&&!email.includes('.@'),400,action==='login'?'请输入有效的用户名或邮箱。':'请输入有效邮箱。');
  if(action==='register'||action==='reset'){
    check(env.RESEND_API_KEY&&env.MAIL_FROM,503,'管理员尚未配置邮件服务。');
    await limit(db,'mail-ip:'+ip,20);
    await limit(db,'mail:'+email,4);
    await limit(db,'mail-total',100,3600000);
    ctx.waitUntil(sendLink(env,new URL(req.url).origin,email,action));
    return Response.json({ok:true,message:'如该邮箱符合条件，请在 20 分钟内打开邮件中的验证链接。'});
  }
  check(action==='login',404,'接口不存在。');
  await limit(db,'login:'+email,12);
  const user=await db.prepare('SELECT id,password FROM users WHERE email=?').bind(email).first();
  const hash=await passwordHash(env.AUTH_SECRET,data.password,user?.password.split('.')[0]);
  const fail='用户名、邮箱或密码不正确。';
  check(user&&equal(hash,user.password),401,fail);
  const value=token();
  const [,result]=await db.batch([
    db.prepare('DELETE FROM sessions WHERE digest=?').bind(await sessionKey(req)),
    db.prepare(`INSERT INTO sessions SELECT ?,id,? FROM users JOIN account_state a ON a.owner=users.id
      WHERE id=? AND password=? AND a.disabled=0 RETURNING owner`)
      .bind(await digest(value),Date.now()+ttl*1000,user.id,hash)
  ]);
  check(result.results[0]?.owner===user.id,403,'账号已停用或登录信息已变更，请联系管理员。');
  return Response.json({ok:true},{headers:cookie(value,ttl)});
}
