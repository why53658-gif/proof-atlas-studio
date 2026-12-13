// 登录页：没有发信服务，所以注册就是「邮箱 + 密码」。
// 密码在浏览器里用 PBKDF2-SHA256 拉伸成 43 字符的 verifier 再上传，
// 服务端只做一次 SHA-256 比对（Workers 免费版没有 CPU 预算跑 KDF）。
const ITERATIONS = 400000;
const $ = id => document.getElementById(id);
const encoder = new TextEncoder();

let config = {invite: false};
let mode = 'login';
let busy = false;

const COPY = {
  login: {title: '登录题库', hint: '登录后可以继续做自己的题库，换台设备也还在。', submit: '登录'},
  signup: {title: '创建账号', hint: '只需要邮箱和密码，密码至少 12 个字符。', submit: '创建账号'},
  forgot: {title: '找回密码', hint: '本站没有配置发信服务，无法自助重置密码。请联系站点管理员处理。', submit: '返回登录'}
};

function base64url(bytes) {
  let raw = '';
  for (const byte of bytes) raw += String.fromCharCode(byte);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function verifier(email, password) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    {name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('proof-atlas-v1:' + email), iterations: ITERATIONS},
    material,
    256
  );
  return base64url(new Uint8Array(bits));
}

function message(text, failed) {
  const box = $('message');
  box.textContent = text;
  box.classList.toggle('error', Boolean(failed));
}

function applyMode(next) {
  mode = next === 'signup' || next === 'forgot' ? next : 'login';
  const copy = COPY[mode];
  $('title').textContent = copy.title;
  $('hint').textContent = copy.hint;
  $('submit').textContent = copy.submit;

  const emails = mode !== 'forgot';
  $('emailField').hidden = !emails;
  $('email').disabled = !emails;
  $('passwordField').hidden = !emails;
  $('password').disabled = !emails;
  $('confirmField').hidden = mode !== 'signup';
  $('confirm').disabled = mode !== 'signup';
  $('inviteField').hidden = !(mode === 'signup' && config.invite);
  $('invite').disabled = !(mode === 'signup' && config.invite);
  $('forgot').hidden = mode !== 'login';
  $('password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';

  const link = href => '<a href="#' + href + '">' + ({login: '登录', signup: '创建账号', forgot: '返回登录'})[href] + '</a>';
  $('switch').innerHTML =
    mode === 'login' ? '还没有账号？' + link('signup') :
    mode === 'signup' ? '已经注册过？' + link('login') : '想起来了？' + link('login');
  message('');
}

function lock(disabled) {
  busy = disabled;
  $('submit').disabled = disabled;
  for (const id of ['email', 'password', 'confirm', 'invite']) {
    $(id).disabled = disabled || $(id).closest('label').hidden;
  }
}

function errorText(text) {
  const box = $('message');
  box.textContent = text;
  box.classList.add('error');
}

async function post(path, payload) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(payload)
  });
  let data = {};
  try {
    data = await response.json();
  } catch {}
  if (!response.ok) throw new Error(data.error || '请求失败，请稍后重试。');
  return data;
}

async function submit(event) {
  event.preventDefault();
  if (busy) return;
  if (mode === 'forgot') {
    location.hash = '#login';
    return;
  }
  const email = $('email').value.trim().toLowerCase();
  const password = $('password').value;
  if (!email) return errorText('请填写邮箱地址。');
  if (!password) return errorText('请填写密码。');
  if (mode === 'signup' && (password.length < 12 || password.length > 256)) return errorText('密码需要 12 到 256 个字符。');
  if (mode === 'signup' && password !== $('confirm').value) return errorText('两次输入的密码不一致。');
  if (mode === 'signup' && config.invite && !$('invite').value.trim()) return errorText('请填写邀请码。');

  lock(true);
  message(mode === 'signup' ? '正在创建账号…' : '正在登录…');
  try {
    const secret = await verifier(email, password);
    const payload = {email, verifier: secret};
    if (mode === 'signup' && config.invite) payload.invite = $('invite').value.trim();
    await post('/api/auth/' + (mode === 'signup' ? 'register' : 'login'), payload);
    location.replace('/studio');
  } catch (error) {
    lock(false);
    applyMode(mode);
    errorText(error.message);
  }
}

async function init() {
  try {
    const response = await fetch('/api/auth/config', {credentials: 'same-origin', headers: {Accept: 'application/json'}});
    if (response.ok) config = {...config, ...await response.json()};
  } catch {}
  if (config.authenticated) {
    location.replace('/studio');
    return;
  }
  applyMode(location.hash.slice(1));
  $('form').addEventListener('submit', submit);
  window.addEventListener('hashchange', () => {
    if (!busy) applyMode(location.hash.slice(1));
  });
}

init();
