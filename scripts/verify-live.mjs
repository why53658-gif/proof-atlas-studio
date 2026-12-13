// 线上验收：对 pages.dev 上的真实部署跑一遍登录与存取。
// 用法：node scripts/verify-live.mjs [origin]
const origin = process.argv[2] || 'https://proof-atlas-studio.pages.dev';
const verifier = 'V'.repeat(43);
const email = `check-${Date.now()}@example.com`;
let cookie = '';
let failures = 0;

function note(ok, name, detail = '') {
  if (!ok) failures++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? ' -> ' + detail : ''));
}

function call(method, path, {body, headers = {}, raw} = {}) {
  const init = {method, redirect: 'manual', headers: {...headers}};
  if (cookie) init.headers.Cookie = cookie;
  if (method !== 'GET') init.headers.Origin = origin;
  if (body !== undefined) {
    init.headers['Content-Type'] = raw ? 'application/octet-stream' : 'application/json';
    init.body = raw ? body : JSON.stringify(body);
  }
  return fetch(origin + path, init);
}

const home = await call('GET', '/');
note(home.status === 303 && home.headers.get('location') === '/account', '首页未登录跳登录页', home.status + ' ' + home.headers.get('location'));

const account = await call('GET', '/account');
const accountText = await account.text();
note(account.status === 200 && accountText.includes('登录题库'), '登录页可打开', account.status);
note(accountText.includes('创建账号'), '登录页含注册入口');

const cross = await fetch(origin + '/api/auth/register', {
  method: 'POST',
  headers: {'Content-Type': 'application/json', Origin: 'https://evil.example'},
  body: JSON.stringify({email, verifier})
});
note(cross.status === 403, '跨站请求被拒', cross.status);

const register = await call('POST', '/api/auth/register', {body: {email, verifier, invite: 'atlas-2026'}});
cookie = (register.headers.get('set-cookie') || '').split(';')[0];
note(register.status === 200 && cookie.startsWith('__Host-atlas='), '注册成功', register.status + ' ' + (await register.text()));

const status = await (await call('GET', '/api/atlas/status')).json();
note(status.authenticated === true && status.account?.email === email, '会话有效', JSON.stringify(status));
const accountId = status.account?.id;

const studio = await call('GET', '/studio');
note(studio.status === 200 && (await studio.text()).includes('<'), '登录后可打开 studio', studio.status);

const saved = await call('PUT', '/api/atlas/records', {body: {id: 'p1', revision: 0, statement: '已知 AB=AC。', steps: [{title: '设', body: '略'}]}, headers: {'X-Atlas-Account': accountId}});
note(saved.status === 200, '保存题目', saved.status + ' ' + (await saved.text()));

const list = await (await call('GET', '/api/atlas/records', {headers: {'X-Atlas-Account': accountId}})).json();
note(Array.isArray(list) && list.length === 1 && list[0].statement === '已知 AB=AC。', '读回题目', JSON.stringify(list));

const bytes = new Uint8Array(2048).map((_, index) => index % 251);
const fileId = '123e4567-e89b-42d3-a456-426614174000';
const put = await call('PUT', '/api/atlas/files/' + fileId, {body: bytes, raw: true, headers: {'X-Atlas-Account': accountId}});
note(put.status === 200, '上传原件', put.status + ' ' + (await put.text()));

const got = await call('GET', '/api/atlas/files/' + fileId, {headers: {'X-Atlas-Account': accountId}});
const back = new Uint8Array(await got.arrayBuffer());
note(got.status === 200 && back.length === bytes.length && back.every((v, i) => v === bytes[i]), '下载原件一致', got.status + ' ' + back.length);

const relogin = await call('POST', '/api/auth/login', {body: {email, verifier}});
note(relogin.status === 200, '再次登录', relogin.status);
cookie = (relogin.headers.get('set-cookie') || '').split(';')[0];

const logout = await call('POST', '/api/auth/logout', {body: {}});
note(logout.status === 200, '退出登录', logout.status);
const after = await (await call('GET', '/api/atlas/status')).json();
note(after.authenticated === false, '退出后未认证');

console.log(failures === 0 ? '\n线上验收全部通过' : `\n有 ${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
