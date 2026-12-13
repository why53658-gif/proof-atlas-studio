const $ = id => document.getElementById(id);
const fields = {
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
  const hash=location.hash.slice(1);
  const link=/^(register|reset)=([A-Za-z0-9_-]{43})$/.exec(hash);
  mode=link?.[1] || (['signup','forgot'].includes(hash)?hash:'login');
  secret=link?.[2];
  if (link) history.replaceState(null,'','/account');
  const password=!!secret || mode==='login';
  const [title,hint,label]=fields[mode];
  document.title=title+' · 几何手札';
  $('title').textContent=title;
  $('hint').textContent=hint;
  $('submit').textContent=label;
  $('submit').disabled=false;
  $('emailField').hidden=$('email').disabled=!!secret;
  $('passwordField').hidden=$('password').disabled=!password;
  $('confirmField').hidden=$('confirm').disabled=!secret;
  $('confirm').required=!!secret;
  $('password').autocomplete=secret?'new-password':'current-password';
  $('password').minLength=secret?12:1;
  $('password').value=$('confirm').value='';
  $('forgot').hidden=mode!=='login';
  $('switch').innerHTML=mode==='login'?'没有账号？ <a href="#signup">注册账号</a>':'<a href="#login">返回登录</a>';
  message('');
}
window.addEventListener('hashchange',show);
show();
$('form').addEventListener('submit',async event=>{
  event.preventDefault();
  const action=secret?'complete':mode==='signup'?'register':mode==='forgot'?'reset':'login';
  const email=$('email').value.trim(),password=$('password').value;
  if(secret && password!==$('confirm').value) return message('两次输入的密码不同。',true);
  const input=secret?{purpose:mode,secret,password}:action==='login'?{email,password}:{email};
  const current=mode;
  $('submit').disabled=true;
  message('正在处理…');
  try {
    const res=await fetch('/api/auth/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    const data=await res.json();
    if (current!==mode) return;
    if(!res.ok) throw Error(data.error);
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
