import {randomUUID} from 'node:crypto';
import {atomic} from './database.js';
import {check, token, digest, limit, normalizeEmail, hashPassword, verifyPassword} from './security.js';

const week = 7*24*3600;
const invalid = '链接已失效或已使用，请重新申请。';

export function accounts({db, origin, deliver, local}) {
  const name = local ? 'atlas_dev' : '__Host-atlas';
  const cookie = (value, seconds) =>
    name+'='+value+'; HttpOnly; Path=/; SameSite=Lax; Max-Age='+seconds+(local?'':'; Secure');

  function sessionHash(req) {
    const pair = (req.headers.cookie || '').split(';').find(s => s.trim().startsWith(name+'='));
    return digest(pair?.split('=')[1] || '');
  }
  function current(req) {
    return db.prepare(`SELECT u.id,u.email FROM sessions s JOIN users u ON s.owner=u.id
      WHERE s.digest=? AND s.expires>?`).get(sessionHash(req), Date.now());
  }
  function lookup(email) {
    return db.prepare('SELECT * FROM users WHERE email=?').get(email);
  }
  function requestLink(purpose, email, ip) {
    limit(db,'mail-ip:'+ip,20);
    limit(db,'mail-email:'+email,4);
    limit(db,'all-mail',100,3600000);
    const register = purpose==='register';
    const secret = token();
    const message = {ok:true, message:'如该邮箱符合条件，验证链接会发送到邮箱，请在 20 分钟内使用。'};
    if (register === Boolean(lookup(email))) return message;
    const key = digest(secret);
    db.prepare('INSERT INTO links VALUES(?,?,?,?)').run(key,email,purpose,Date.now()+1200000);
    // Do not make the public response depend on whether an email was sent.
    deliver({email,purpose,link:origin+'/account#'+purpose+'='+secret}).catch(() => {
      db.prepare('DELETE FROM links WHERE digest=?').run(key);
      console.error('账号邮件发送失败。请检查发信域名、配额及服务配置。');
    });
    return message;
  }
  async function complete({secret,password,purpose}) {
    check(['register','reset'].includes(purpose) && typeof secret==='string' && secret.length===43,400,invalid);
    const key = digest(secret);
    const link = () => db.prepare('SELECT email FROM links WHERE digest=? AND purpose=? AND expires>?')
      .get(key,purpose,Date.now());
    check(link(),400,invalid);
    const encoded = await hashPassword(password);
    return atomic(db,() => {
      const active = link();
      check(active,400,invalid);
      const {email} = active;
      const user = lookup(email);
      if (purpose==='register') {
        check(!user,400,invalid);
        db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(randomUUID(),email,encoded,Date.now());
      } else {
        check(user,400,invalid);
        db.prepare('UPDATE users SET password=? WHERE id=?').run(encoded,user.id);
        db.prepare('DELETE FROM sessions WHERE owner=?').run(user.id);
      }
      db.prepare('DELETE FROM links WHERE email=?').run(email);
      return {ok:true,email};
    });
  }
  async function handle(action, data, req, res, ip) {
    limit(db,'auth:'+ip,70);
    if (action==='logout') {
      db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionHash(req));
      res.setHeader('Set-Cookie',cookie('',0));
      return {ok:true};
    }
    if (action==='complete') return complete(data);
    const email = normalizeEmail(data.email);
    if (action==='register' || action==='reset') return requestLink(action,email,ip);
    check(action==='login',404,'接口不存在。');
    limit(db,'login:'+email,12);
    const user = lookup(email);
    const authenticated = await verifyPassword(data.password,user?.password);
    const value = token();
    atomic(db,() => {
      check(authenticated && lookup(email)?.password===user.password,401,'邮箱或密码不正确。');
      db.prepare('DELETE FROM sessions WHERE digest=?').run(sessionHash(req));
      db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(value),user.id,Date.now()+week*1000);
    });
    res.setHeader('Set-Cookie',cookie(value,week));
    return {ok:true};
  }
  return {current,handle};
}
