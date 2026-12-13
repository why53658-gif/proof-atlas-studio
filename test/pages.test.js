// 离线验收：用 node:sqlite 假装 D1、用 Map 假装 KV、用 dist 目录假装静态资源，
// 把 pages/worker.js 的关键路径跑一遍。先 node scripts/build-pages.mjs。
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const ORIGIN = 'https://proof-atlas-studio.pages.dev';
const VERIFIER = 'A'.repeat(43);

class Statement {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.args = [];
  }
  bind(...args) {
    const copy = new Statement(this.db, this.sql);
    copy.args = args;
    return copy;
  }
  async run() {
    const result = this.db.prepare(this.sql).run(...this.args);
    return {meta: {changes: Number(result.changes)}, results: []};
  }
  async first() {
    return this.db.prepare(this.sql).get(...this.args) ?? null;
  }
  async all() {
    return {results: this.db.prepare(this.sql).all(...this.args)};
  }
}

class D1 {
  constructor(db) {
    this.db = db;
  }
  prepare(sql) {
    return new Statement(this.db, sql);
  }
  async batch(statements) {
    const output = [];
    for (const statement of statements) {
      if (/^\s*select/i.test(statement.sql)) output.push({results: this.db.prepare(statement.sql).all(...statement.args)});
      else output.push(await statement.run());
    }
    return output;
  }
}

class KV {
  constructor() {
    this.map = new Map();
  }
  async get(key, type) {
    const value = this.map.get(key);
    if (!value) return null;
    return type === 'arrayBuffer' ? value.slice(0) : value;
  }
  async put(key, value) {
    this.map.set(key, typeof value === 'string' ? value : value.slice(0));
  }
  async delete(key) {
    for (const item of Array.isArray(key) ? key : [key]) this.map.delete(item);
  }
}

const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml'};

class Assets {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    try {
      const body = await readFile(join(dist, path));
      const ext = path.slice(path.lastIndexOf('.'));
      return new Response(body, {headers: {'Content-Type': TYPES[ext] || 'application/octet-stream'}});
    } catch {
      return new Response('not found', {status: 404});
    }
  }
}

const db = new DatabaseSync(':memory:');
db.exec(await readFile(join(root, 'pages', 'schema.sql'), 'utf8'));
const env = {DB: new D1(db), FILES: new KV(), ASSETS: new Assets(), PUBLIC_ORIGIN: ORIGIN, INVITE_CODE: '', OPENAI_API_KEY: '', MODEL_USERS: ''};
const {default: worker} = await import(pathToFileURL(join(dist, '_worker.js')).href);

function call(method, path, {body, cookie, origin = ORIGIN, account} = {}) {
  const headers = {};
  const binary = body instanceof ArrayBuffer || body instanceof Uint8Array;
  if (body !== undefined) headers['Content-Type'] = binary ? 'application/octet-stream' : 'application/json';
  if (method !== 'GET') headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (account) headers['X-Atlas-Account'] = account;
  return worker.fetch(new Request(ORIGIN + path, {
    method,
    headers,
    body: body === undefined ? undefined : (binary || typeof body === 'string' ? body : JSON.stringify(body))
  }), env);
}

function cookieOf(response) {
  const raw = response.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

let passed = 0;
async function step(name, fn) {
  await fn();
  passed++;
  console.log('ok -', name);
}

const email = 'test@example.com';
let cookie = '';

await step('GET / 未登录跳登录页', async () => {
  const response = await call('GET', '/');
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/account');
});

await step('GET /account 返回登录页', async () => {
  const response = await call('GET', '/account');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(await response.text(), /登录题库/);
});

await step('跨站 Origin 被拒绝', async () => {
  const response = await call('POST', '/api/auth/register', {body: {email, verifier: VERIFIER}, origin: 'https://evil.example'});
  assert.equal(response.status, 403);
});

await step('注册并拿到会话', async () => {
  const response = await call('POST', '/api/auth/register', {body: {email, verifier: VERIFIER}});
  assert.equal(response.status, 200);
  cookie = cookieOf(response);
  assert.match(cookie, /^__Host-atlas=/);
});

await step('重复注册 409', async () => {
  const response = await call('POST', '/api/auth/register', {body: {email, verifier: VERIFIER}});
  assert.equal(response.status, 409);
});

await step('错误密码 401', async () => {
  const response = await call('POST', '/api/auth/login', {body: {email, verifier: 'B'.repeat(43)}});
  assert.equal(response.status, 401);
});

await step('正确密码登录', async () => {
  const response = await call('POST', '/api/auth/login', {body: {email, verifier: VERIFIER}});
  assert.equal(response.status, 200);
  cookie = cookieOf(response);
});

await step('status 带账号', async () => {
  const response = await call('GET', '/api/atlas/status', {cookie});
  const data = await response.json();
  assert.equal(data.authenticated, true);
  assert.equal(data.account.email, email);
});

await step('写题目缺账号头 401', async () => {
  const response = await call('PUT', '/api/atlas/records', {cookie, body: {id: 'p1', revision: 0, statement: 's', steps: []}});
  assert.equal(response.status, 401);
});

let accountId = '';
await step('写题目 + 读回', async () => {
  const status = await (await call('GET', '/api/atlas/status', {cookie})).json();
  accountId = status.account.id;
  const saved = await call('PUT', '/api/atlas/records', {cookie, account: accountId, body: {id: 'p1', revision: 0, statement: '已知 AB=AC。', steps: [{title: '设', body: '…'}]}});
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), {revision: 1});
  const list = await (await call('GET', '/api/atlas/records', {cookie, account: accountId})).json();
  assert.equal(list.length, 1);
  assert.equal(list[0].statement, '已知 AB=AC。');
  assert.equal(list[0].revision, 1);
  const version = await (await call('GET', '/api/atlas/version', {cookie, account: accountId})).json();
  assert.deepEqual(version, {version: 1});
});

await step('旧 revision 冲突 409', async () => {
  const response = await call('PUT', '/api/atlas/records', {cookie, account: accountId, body: {id: 'p1', revision: 0, statement: 'x', steps: []}});
  assert.equal(response.status, 409);
});

await step('原件上传下载往返', async () => {
  const id = '11111111-2222-3333-4444-555555555555';
  const bytes = new Uint8Array(1024).map((_, index) => index % 251);
  const upload = await call('PUT', '/api/atlas/files/' + id, {cookie, account: accountId, body: bytes.buffer});
  assert.equal(upload.status, 200);
  const download = await call('GET', '/api/atlas/files/' + id, {cookie, account: accountId});
  assert.equal(download.status, 200);
  assert.deepEqual(new Uint8Array(await download.arrayBuffer()), bytes);
});

await step('未登录 /studio 仍跳登录页', async () => {
  const response = await call('GET', '/studio');
  assert.equal(response.status, 303);
});

await step('已登录 /studio 拿得到页面', async () => {
  const response = await call('GET', '/studio', {cookie});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/html/);
});

await step('退出登录后 status 未认证', async () => {
  const out = await call('POST', '/api/auth/logout', {cookie, body: {}});
  assert.equal(out.status, 200);
  const status = await (await call('GET', '/api/atlas/status', {cookie})).json();
  assert.equal(status.authenticated, false);
});

await step('未登录访问 /admin 跳登录页', async () => {
  const response = await call('GET', '/admin');
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/account');
});

await step('管理员重新登录', async () => {
  env.ADMIN_USERS = email;
  const response = await call('POST', '/api/auth/login', {body: {email, verifier: VERIFIER}});
  assert.equal(response.status, 200);
  cookie = cookieOf(response);
});

await step('非管理员访问后台接口 403', async () => {
  env.ADMIN_USERS = 'nobody@example.com';
  const users = await call('GET', '/api/admin/users', {cookie});
  assert.equal(users.status, 403);
  const page = await call('GET', '/admin', {cookie});
  assert.equal(page.status, 403);
  env.ADMIN_USERS = email;
});

await step('后台页面与概览可访问', async () => {
  const page = await call('GET', '/admin', {cookie});
  assert.equal(page.status, 200);
  assert.match(await page.text(), /后台管理/);
  const summary = await (await call('GET', '/api/admin/summary', {cookie})).json();
  assert.ok(summary.users >= 1);
  assert.ok(summary.records >= 1);
});

await step('后台新建账号并登录', async () => {
  const created = await call('POST', '/api/admin/users', {cookie, body: {email: 'bob@example.com', verifier: 'C'.repeat(43)}});
  assert.equal(created.status, 201);
  const login = await call('POST', '/api/auth/login', {body: {email: 'bob@example.com', verifier: 'C'.repeat(43)}});
  assert.equal(login.status, 200);
});

let bobId = '';
await step('停用账号立刻无法登录', async () => {
  const list = await (await call('GET', '/api/admin/users', {cookie})).json();
  bobId = list.users.find(user => user.email === 'bob@example.com').id;
  const off = await call('POST', '/api/admin/users/' + bobId + '/state', {cookie, body: {disabled: true}});
  assert.equal(off.status, 200);
  const login = await call('POST', '/api/auth/login', {body: {email: 'bob@example.com', verifier: 'C'.repeat(43)}});
  assert.equal(login.status, 403);
});

await step('启用并重置密码', async () => {
  const on = await call('POST', '/api/admin/users/' + bobId + '/state', {cookie, body: {disabled: false}});
  assert.equal(on.status, 200);
  const reset = await call('POST', '/api/admin/users/' + bobId + '/password', {cookie, body: {verifier: 'D'.repeat(43)}});
  assert.equal(reset.status, 200);
  const old = await call('POST', '/api/auth/login', {body: {email: 'bob@example.com', verifier: 'C'.repeat(43)}});
  assert.equal(old.status, 401);
  const login = await call('POST', '/api/auth/login', {body: {email: 'bob@example.com', verifier: 'D'.repeat(43)}});
  assert.equal(login.status, 200);
});

await step('删除账号', async () => {
  const removed = await call('DELETE', '/api/admin/users/' + bobId, {cookie});
  assert.equal(removed.status, 200);
  const list = await (await call('GET', '/api/admin/users', {cookie})).json();
  assert.equal(list.users.some(user => user.email === 'bob@example.com'), false);
  const login = await call('POST', '/api/auth/login', {body: {email: 'bob@example.com', verifier: 'D'.repeat(43)}});
  assert.equal(login.status, 401);
});

let carolId = '';
let carolCookie = '';
await step('新账号默认 0 币且首单免费', async () => {
  const reg = await call('POST', '/api/auth/register', {body: {email: 'carol@example.com', verifier: 'E'.repeat(43)}});
  assert.equal(reg.status, 200);
  carolCookie = cookieOf(reg);
  const status = await (await call('GET', '/api/atlas/status', {cookie: carolCookie})).json();
  carolId = status.account.id;
  assert.equal(status.coins.total, 0);
  assert.equal(status.coins.paid, 0);
  assert.equal(status.freeAvailable, true);
});

await step('管理员加币并写流水', async () => {
  const added = await call('POST', '/api/admin/users/' + carolId + '/coins', {cookie, body: {paid: 12, bonus: 3, note: '测试加币'}});
  assert.equal(added.status, 200);
  const status = await (await call('GET', '/api/atlas/status', {cookie: carolCookie})).json();
  assert.equal(status.coins.paid, 12);
  assert.equal(status.coins.bonus, 3);
  assert.equal(status.coins.total, 15);
  const ledger = db.prepare('SELECT reason,delta_paid,delta_bonus FROM ledger WHERE owner=?').all(carolId);
  assert.equal(ledger.length >= 1, true);
  assert.equal(ledger[0].delta_paid, 12);
});

await step('设置档位并校验限额字段', async () => {
  await call('POST', '/api/admin/users/' + carolId + '/coins', {cookie, body: {tier: 'plus'}});
  const status = await (await call('GET', '/api/atlas/status', {cookie: carolCookie})).json();
  assert.equal(status.tier, 'plus');
  await call('POST', '/api/admin/users/' + carolId + '/coins', {cookie, body: {tier: ''}});
});

await step('无币且首单已用返回 402，白名单每日 3 次', async () => {
  db.prepare('UPDATE users SET paid=0, bonus=0, free=1 WHERE id=?').run(carolId);
  env.MODEL_USERS = 'carol@example.com';
  env.DEEPSEEK_API_KEY = 'test-key';
  const ask = () => call('POST', '/api/atlas/model', {cookie: carolCookie, account: carolId, body: {task: 'solve', text: '已知 AB=1。'}});
  for (let i = 0; i < 3; i++) {
    const response = await ask();
    assert.equal(response.status, 402);
    assert.match((await response.json()).error, /手札币不足/);
  }
  const blocked = await ask();
  assert.equal(blocked.status, 429);
  env.MODEL_USERS = '';
  env.DEEPSEEK_API_KEY = '';
});

console.log('\n全部通过：' + passed + ' 项');
