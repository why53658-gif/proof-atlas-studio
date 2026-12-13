const $=id=>document.getElementById(id);
const me=document.documentElement.dataset.account;
const labels={disable:'停用',enable:'恢复',revoke:'强制退出'};
const details={
  disable:'该账号的所有设备将立即退出，恢复前无法登录。题目与原件会保留。',
  enable:'该账号可以重新登录，之前的会话不会恢复。',
  revoke:'该账号的所有设备都需重新登录，密码和题库保持不变。'
};
const date=value=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'暂无记录';
function size(bytes){
  const unit=bytes>=1048576?2:bytes>=1024?1:0;
  return Number((bytes/1024**unit).toFixed(2))+' '+['B','KB','MB'][unit];
}
function element(tag,text,cls=''){
  const el=document.createElement(tag);
  el.className=cls;
  el.textContent=text;
  return el;
}
function row(id,values){
  const tr=document.createElement('tr');
  const headings=$(id).closest('table').querySelectorAll('th');
  values.forEach((value,i)=>{
    const td=document.createElement('td');
    td.dataset.label=headings[i].textContent;
    td.append(value);
    tr.append(td);
  });
  $(id).append(tr);
}
function notice(message,error=false){
  $('status').classList.toggle('error',error);
  $('status').textContent=message;
}
async function request(route,data){
  const response=await fetch('/api/admin/'+route,{method:'POST',body:JSON.stringify(data),
    headers:{'Content-Type':'application/json','X-Atlas-Account':me}});
  if([401,403].includes(response.status)){
    location.replace('/studio');
    throw Error('权限已改变。');
  }
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'请求失败，请重试。');
  return result;
}
let current=1,query='',filter='all',busy=false;
function render(data){
  const {page,pageSize,matches,summary,users,history}=data;
  for(const field of ['total','admins','disabled'])$(field).textContent=summary[field];
  $('bytes').textContent=size(summary.bytes);
  $('users').replaceChildren();
  for(const u of users){
    const name=element('div','');
    name.append(element('strong',u.email+(u.id===me?'（我）':'')),
      element('small',(u.admin?'管理员':'普通用户')+(u.created?' · 注册于 '+date(u.created):'')));
    const actions=element('div','','actions');
    if(u.admin)actions.append(element('small','受保护'));
    else for(const action of u.disabled?['enable']:['revoke','disable']){
      const btn=element('button',labels[action],action==='disable'?'danger':'');
      btn.disabled=action==='revoke'&&!u.sessions;
      btn.onclick=()=>confirmChange(u,action);
      actions.append(btn);
    }
    row('users',[name,element('span',u.disabled?'已停用':'正常',u.disabled?'pill off':'pill'),
      date(u.last_login),u.sessions,u.questions,size(u.bytes),actions]);
  }
  $('history').replaceChildren();
  for(const h of history)row('history',[date(h.at),h.actor,h.target,labels[h.action]]);
  $('historyPanel').querySelector('p').textContent=history.length?'最近 20 次管理操作':'暂无管理操作';
  $('count').textContent=matches?'共 '+matches+' 个账号 · 第 '+page+' / '+Math.ceil(matches/pageSize)+' 页':'没有符合条件的账号';
  $('prev').disabled=page<=1;
  $('next').disabled=page*pageSize>=matches;
  current=page;
}
async function load(page,change){
  if(busy)return;
  busy=true;
  $('refresh').disabled=true;
  notice('正在更新…');
  let done=false;
  try{
    if(change){await request('change',change);done=true;}
    render(await request('users',{query,filter,page}));
    notice(change?'操作成功。':'');
  }catch(err){notice((done?'操作已生效，请刷新列表。':'')+err.message,true);}
  finally{busy=false;$('refresh').disabled=false;}
}
function confirmChange(u,action){
  if(busy)return;
  const dialog=$('confirmBox');
  $('prompt').textContent=labels[action]+'「'+u.email+'」？';
  $('detail').textContent=details[action];
  $('confirm').textContent='确认'+labels[action];
  dialog.returnValue='';
  dialog.onclose=()=>{if(dialog.returnValue==='confirm')load(current,{target:u.id,action});};
  dialog.showModal();
}
function search(){
  if(busy)return;
  query=$('query').value.trim();
  filter=$('filter').value;
  load(1);
}
$('search').onsubmit=e=>{e.preventDefault();search();};
$('filter').onchange=search;
$('prev').onclick=()=>load(current-1);
$('next').onclick=()=>load(current+1);
$('refresh').onclick=()=>load(current);
for(const name of ['history','users'])$(name+'Tab').onclick=()=>{
  for(const key of ['history','users']){
    $(key+'Panel').hidden=key!==name;
    $(key+'Tab').setAttribute('aria-pressed',String(key===name));
  }
};
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
load(1);
