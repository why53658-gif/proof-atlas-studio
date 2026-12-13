const $ = id => document.getElementById(id);
const accounts=document.documentElement.dataset.accounts;
const mail=accounts!=='username';
const fields = {
  create:['注册题库账号','用户名为 3 至 32 位英文字母、数字、下划线或短横线。密码至少 12 个字符。','完成注册'],
  recover:['找回密码','输入用户名和之前保存的恢复码。新密码至少 12 个字符。','重置密码'],
  login:['登录题库','登录后可在不同设备上查看你的题目、原件和复习进度。','登录'],
  signup:['注册账号','先验证邮箱，再设置密码。','发送验证邮件'],
  forgot:['找回密码','输入注册邮箱，我们会向该邮箱发送重置链接。','发送重置邮件'],
  register:['设置密码','请使用至少 12 个字符，避免与其他网站重复。','完成注册'],
  reset:['重置密码','新密码至少 12 个字符。保存后所有设备都需重新登录。','保存新密码']
};
let mode,secret;
function message(text,error=false) {
  $('message').textContent=text;
  $('message').classList.toggle('error',error);
}
function show() {
  $('form').hidden=false;
  const hash=location.hash.slice(1);
  const link=/^(register|reset)=([A-Za-z0-9_-]{43})$/.exec(hash);
  const options=accounts?['create','recover']:[];
  if(mail)options.push('signup','forgot');
  mode=link?.[1] || (options.includes(hash)?hash:'login');
  if(!mail&&hash==='signup')mode='create';
  if(!mail&&hash==='forgot')mode='recover';
  secret=link?.[2];
  if (link) history.replaceState(null,'','/account');
  const local=mode==='create'||mode==='recover';
  const setting=!!secret||local;
  const password=setting || mode==='login';
  const named=local||(accounts&&mode==='login');
  $('identifier').textContent=named?(local||!mail?'用户名':'用户名或邮箱'):'邮箱地址';
  $('email').type=named?'text':'email';
  $('email').autocomplete=named?'username':'email';
  $('email').placeholder=named?'请输入'+$('identifier').textContent:'you@example.com';
  $('codeField').hidden=$('code').disabled=mode!=='recover';
  $('code').required=mode==='recover';
  $('code').value='';
  const [title,hint,label]=fields[mode];
  document.title=title+' · 几何手札';
  $('title').textContent=title;
  $('hint').textContent=hint;
  $('submit').textContent=label;
  $('submit').disabled=false;
  $('emailField').hidden=$('email').disabled=!!secret;
  $('passwordField').hidden=$('password').disabled=!password;
  $('confirmField').hidden=$('confirm').disabled=!setting;
  $('confirm').required=setting;
  $('password').autocomplete=setting?'new-password':'current-password';
  $('password').minLength=setting?12:1;
  $('password').value=$('confirm').value='';
  $('forgot').hidden=mode!=='login';
  $('switch').innerHTML=mode==='login'?'没有账号？ <a href="#signup">注册账号</a>':'<a href="#login">返回登录</a>';
  if(accounts){
    $('forgot').href='#recover';
    if(mode==='login'){
      $('switch').innerHTML='<a href="#create">注册账号</a>'+(mail?' · <a href="#signup">邮箱注册</a>':'');
    }else if(mode==='recover'&&mail){
      $('switch').innerHTML='<a href="#forgot">通过邮箱找回</a> · <a href="#login">返回登录</a>';
    }
  }
  message('');
}
window.addEventListener('hashchange',show);
show();
$('form').addEventListener('submit',async event=>{
  event.preventDefault();
  const action=secret?'complete':mode==='create'?'signup':mode==='recover'?'recover':mode==='signup'?'register':mode==='forgot'?'reset':'login';
  const email=$('email').value.trim(),password=$('password').value;
  if($('confirm').required && password!==$('confirm').value) return message('两次输入的密码不同。',true);
  const input=secret?{purpose:mode,secret,password}:action==='login'?{email,password}:{email};
  if(action==='signup'||action==='recover')Object.assign(input,{password,code:$('code').value.trim()});
  const current=mode;
  $('submit').disabled=true;
  message('正在处理…');
  try {
    const res=await fetch('/api/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    const data=await res.json();
    if (current!==mode) return;
    if(!res.ok) throw Error(data.error);
    if(data.code){
      $('form').reset();
      $('form').hidden=true;
      $('title').textContent='保存一次性恢复码';
      $('hint').textContent='请将下方恢复码保存到密码管理器。忘记密码时需要它，使用后会生成新码。此码只显示一次，请勿分享。';
      const code=document.createElement('input');
      code.readOnly=true;
      code.value=data.code;
      code.setAttribute('aria-label','一次性恢复码');
      code.onclick=()=>code.select();
      const next=document.createElement('button');
      next.textContent='已保存，前往登录';
      next.onclick=()=>location.replace('/account');
      $('switch').replaceChildren(code,next);
      return;
    }
    if(action==='login') {
      if ('BroadcastChannel' in window) new BroadcastChannel('atlas-account').postMessage('change');
      location.replace('/studio');
      return;
    }
    if(secret) {
      if (current==='reset' && 'BroadcastChannel' in window) new BroadcastChannel('atlas-account').postMessage('change');
      show();
      $('email').value=data.email;
      message(current==='register'?'注册完成，请登录。':'密码已更新，请重新登录。');
      $('password').focus();
      return;
    }
    message(data.message+(action==='register'?' 已有账号可返回登录或找回密码。':''));
  } catch(err) { message(err.message || '连接失败，请重试。',true); }
  finally { $('submit').disabled=false; }
});
