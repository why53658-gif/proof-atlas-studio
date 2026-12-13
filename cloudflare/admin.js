import {body,check,limit} from './security.js';
import {sessionKey} from './auth.js';
import page from './admin.html?raw';
import style from './admin.css?raw';
import script from './admin-client.js?raw';

const pageSize=20;
const views=new Map([['/admin',[page,'text/html']],['/admin/style.css',[style,'text/css']],
  ['/admin/app.js',[script,'text/javascript']]]);
const fromUsers=' FROM users u JOIN account_state a ON a.owner=u.id LEFT JOIN administrators m ON m.owner=u.id';
async function list(db,{query='',filter='all',page=1}){
  check(typeof query==='string'&&query.length<=254&&['all','active','disabled','admins'].includes(filter)
    &&Number.isSafeInteger(page)&&page>0&&page<=1000000,400,'查询条件无效。');
  const condition={all:'1',active:'a.disabled=0',disabled:'a.disabled=1',admins:'m.owner IS NOT NULL'}[filter];
  const where=fromUsers+' WHERE '+condition+' AND instr(u.email,?)>0';
  const term=query.toLowerCase().trim();
  const [summary,count,users,history]=await db.batch([
    db.prepare(`SELECT count(*) total,coalesce(sum(a.disabled),0) disabled,count(m.owner) admins,
      (SELECT coalesce(sum(size),0) FROM files) bytes`+fromUsers),
    db.prepare('SELECT count(*) matches'+where).bind(term),
    db.prepare(`SELECT u.id,u.email,a.created,a.last_login,a.disabled,m.owner IS NOT NULL AS admin,
      (SELECT count(*) FROM records WHERE owner=u.id) questions,
      (SELECT coalesce(sum(size),0) FROM files WHERE owner=u.id) bytes,
      (SELECT count(*) FROM sessions WHERE owner=u.id AND expires>?) sessions`
      +where+' ORDER BY a.created DESC,u.id LIMIT ? OFFSET ?').bind(Date.now(),term,pageSize,(page-1)*pageSize),
    db.prepare(`SELECT actor.email actor,target.email target,e.action,e.at FROM admin_events e
      JOIN users actor ON actor.id=e.actor JOIN users target ON target.id=e.target ORDER BY e.id DESC LIMIT 20`)
  ]);
  return Response.json({summary:summary.results[0],matches:count.results[0].matches,page,pageSize,
    users:users.results,history:history.results});
}

export async function admin(req,db,path,user){
  if(!user&&path==='/admin')return Response.redirect(new URL('/account',req.url),303);
  check(user,401,'请重新登录。');
  check(user.admin,403,'仅管理员可以访问。');
  if(views.has(path)&&req.method==='GET'){
    const [value,type]=views.get(path);
    return new Response(path==='/admin'?value.replace('__ACCOUNT_ID__',user.id):value,
      {headers:{'Content-Type':type+'; charset=utf-8'}});
  }
  check(req.method==='POST',405,'请求方法无效。');
  check(req.headers.get('X-Atlas-Account')===user.id,403,'账号已切换，请刷新。');
  const input=await body(req,2048);
  if(path==='/api/admin/users')return list(db,input);
  check(path==='/api/admin/change',404,'接口不存在。');
  const {target,action}=input;
  check(['disable','enable','revoke'].includes(action)&&typeof target==='string'&&target.length===36,400,'操作无效。');
  check(target!==user.id,403,'不能操作自己的账号。');
  await limit(db,'admin:'+user.id,60,60000);
  // Check the acting session, current permissions and target state again inside the write.
  const change=await db.prepare(`INSERT INTO admin_events(actor,target,action,at)
    SELECT s.owner,a.owner,?,? FROM sessions s JOIN administrators m ON m.owner=s.owner
    JOIN account_state a ON a.owner=? LEFT JOIN administrators protected ON protected.owner=a.owner
    WHERE s.digest=? AND s.owner=? AND s.expires>? AND protected.owner IS NULL AND a.disabled=?
    RETURNING id`).bind(action,Date.now(),target,await sessionKey(req),user.id,Date.now(),action==='enable'?1:0).first();
  check(change,409,'账号状态已改变或该账号受保护，请刷新列表。');
  return Response.json({ok:true});
}
