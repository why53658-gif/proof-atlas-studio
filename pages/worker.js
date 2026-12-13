// Cloudflare Pages（高级模式）入口：把 server/ 下的独立版服务端搬到 D1 + KV 上。
// 与 Node 版的差别：
//   1. 数据库改 D1（异步），事务用 D1 batch 或带条件的单条 SQL 取代 BEGIN IMMEDIATE；
//   2. 原件字节存 KV（FILES），D1 只存元数据；
//   3. 站点没有发信服务，注册改为「邮箱 + 密码」直接建号；
//   4. 密码在浏览器里用 PBKDF2 拉伸成 verifier（Workers Free 只有 10ms CPU，
//      服务端只做一次 SHA-256 比对），见 web/account.js。
import {askModel, deepseekBody} from './atlas/solver.js';

const MB = 1024 * 1024;
const FILE_LIMIT = 25 * MB;
const FILE_TOTAL = 250 * MB;
const TEXT_TOTAL = 16 * MB;
const RECORD_LIMIT = 160000;
const WEEK = 7 * 24 * 3600 * 1000;
const COOKIE = '__Host-atlas';
const encoder = new TextEncoder();

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pfb': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
};

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function check(condition, status, message) {
  if (!condition) throw new ApiError(status, message);
}

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

async function digest(value) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

async function digestBytes(buffer) {
  return hex(await crypto.subtle.digest('SHA-256', buffer));
}

function token() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {...SECURITY, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, private', ...headers}
  });
}

function harden(response, cache = 'no-store, private') {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(SECURITY)) headers.set(key, value);
  if (cache) headers.set('Cache-Control', cache);
  return new Response(response.body, {status: response.status, statusText: response.statusText, headers});
}

async function readJson(request, max) {
  check(/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || ''), 415, '请提交 JSON。');
  check(Number(request.headers.get('content-length') || 0) <= max, 413, '文件或请求内容过大。');
  const text = await request.text();
  check(encoder.encode(text).byteLength <= max, 413, '文件或请求内容过大。');
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new ApiError(400, 'JSON 格式无效。');
}

async function readBytes(request, max) {
  check(Number(request.headers.get('content-length') || 0) <= max, 413, '文件或请求内容过大。');
  const buffer = await request.arrayBuffer();
  check(buffer.byteLength > 0 && buffer.byteLength <= max, 413, '每个文件需在 25 MB 以内且不能为空。');
  return buffer;
}

function cookie(value, seconds) {
  return COOKIE + '=' + value + '; HttpOnly; Path=/; SameSite=Lax; Max-Age=' + seconds + '; Secure';
}

function cookieValue(request, name) {
  const pair = (request.headers.get('cookie') || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return pair ? pair.slice(name.length + 1) : '';
}

async function limit(env, scope, max, duration = 900000) {
  const now = Date.now();
  const key = await digest(scope);
  const results = await env.DB.batch([
    env.DB.prepare(`INSERT INTO limits (key,attempts,expires) VALUES(?,1,?)
      ON CONFLICT(key) DO UPDATE SET
      attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,
      expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END`).bind(key, now + duration, now, now),
    env.DB.prepare('SELECT attempts FROM limits WHERE key=?').bind(key)
  ]);
  const row = results[1].results && results[1].results[0];
  check((row ? row.attempts : 1) <= max, 429, '请求过于频繁，请稍后重试。');
}

// 手札币：1 元 = 10 币；答案按真实 token 成本 × 1.1 折算，最低 1 币。
const TIERS = {plus: {hour: 20, day: 60}, pro: {hour: 0, day: 60}, ultra: {hour: 0, day: 0}};
const WHITELIST_DAY = 3;
// 充值档位：白名单手工加；价格按分存，避免浮点。
const PAY_PLANS = {
  plus: {label: 'plus', cents: 200, coins: 20, bonus: 0, days: 30},
  pro: {label: 'pro', cents: 1000, coins: 105, bonus: 0, days: 30},
  ultra: {label: 'ultra', cents: 10000, coins: 1100, bonus: 0, days: 30}
};
const ULTRA_TOTAL = 10000;
const ULTRA_PROMO_BONUS = 500;
const ORDER_TTL = 30 * 60000;

function tierOf(user) {
  const tier = String((user && user.tier) || '');
  return Object.prototype.hasOwnProperty.call(TIERS, tier) ? tier : '';
}

function coinTotal(user) {
  return Math.max(0, Number((user && user.paid) || 0)) + Math.max(0, Number((user && user.bonus) || 0));
}

// 只有余额的账号按持有量对应档位：≥1100 币→ultra，≥105→pro，≥20→plus；有余额但不足 20 也按 plus 兜底。
function planFor(env, user) {
  const tier = tierOf(user);
  if (tier) return TIERS[tier];
  const total = coinTotal(user);
  if (total >= PAY_PLANS.ultra.coins) return TIERS.ultra;
  if (total >= PAY_PLANS.pro.coins) return TIERS.pro;
  if (total >= 1) return TIERS.plus;
  if (isWhitelisted(env, user)) return {hour: 0, day: WHITELIST_DAY};
  return {hour: 0, day: 0};
}

function setting(env, name, fallback) {
  const value = Number(env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function usageCost(env, usage) {
  const input = Number((usage && usage.in) || 0);
  const output = Number((usage && usage.out) || 0);
  return input / 1e6 * setting(env, 'PRICE_IN_PER_MTOK', 2) + output / 1e6 * setting(env, 'PRICE_OUT_PER_MTOK', 8);
}

function coinsFor(cost) {
  return Math.max(1, Math.ceil(cost * 11));
}

async function writeLedger(env, owner, deltaPaid, deltaBonus, reason, ref, usage, cost) {
  await env.DB.prepare(`INSERT INTO ledger (owner,delta_paid,delta_bonus,reason,ref,tokens_in,tokens_out,cost_cny,created)
    VALUES (?,?,?,?,?,?,?,?,?)`).bind(owner, deltaPaid, deltaBonus, reason, ref || '',
    Number((usage && usage.in) || 0), Number((usage && usage.out) || 0), Number(cost || 0), Date.now()).run();
}

async function charge(env, user, coins, meta) {
  const balance = coinTotal(user);
  const take = Math.min(coins, balance);
  const fromBonus = Math.min(Number(user.bonus || 0), take);
  const fromPaid = take - fromBonus;
  if (take > 0) {
    const row = await env.DB.prepare('UPDATE users SET bonus=bonus-?, paid=paid-? WHERE id=? AND bonus>=? AND paid>=?')
      .bind(fromBonus, fromPaid, user.id, fromBonus, fromPaid).run();
    check(row.meta.changes === 1, 409, '余额核对失败，请重试。');
  }
  await writeLedger(env, user.id, -fromPaid, -fromBonus, meta.reason || 'solve', meta.ref, meta.usage, meta.cost);
  user.paid = Number(user.paid || 0) - fromPaid;
  user.bonus = Number(user.bonus || 0) - fromBonus;
  return {taken: take, short: coins - take};
}

function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  check(email.length <= 254 && /^[a-z0-9_+.%'-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) &&
    !email.includes('..') && !email.startsWith('.') && !email.includes('.@'), 400, '请输入有效的邮箱地址。');
  return email;
}

async function currentUser(env, request) {
  const value = cookieValue(request, COOKIE);
  if (!value) return null;
  return env.DB.prepare('SELECT u.id,u.email,u.disabled,u.paid,u.bonus,u.tier,u.free FROM sessions s JOIN users u ON s.owner=u.id WHERE s.digest=? AND s.expires>?')
    .bind(await digest(value), Date.now()).first();
}

async function handleAuth(env, action, data, request) {
  const ip = request.headers.get('cf-connecting-ip') || '0';
  await limit(env, 'auth:' + ip, 70);

  if (action === 'logout') {
    await env.DB.prepare('DELETE FROM sessions WHERE digest=?').bind(await digest(cookieValue(request, COOKIE))).run();
    return json({ok: true}, 200, {'Set-Cookie': cookie('', 0)});
  }

  const email = normalizeEmail(data.email);

  if (action === 'register') {
    const verifier = String(data.verifier || '');
    check(/^[A-Za-z0-9_-]{43}$/.test(verifier), 400, '请重新输入密码。');
    if (env.INVITE_CODE) check(String(data.invite || '').trim() === env.INVITE_CODE, 403, '邀请码不正确。');
    await limit(env, 'register:' + ip, 10, 3600000);
    const existing = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
    check(!existing, 409, '该邮箱已注册，请直接登录。');
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare('INSERT INTO users (id,email,password,created) VALUES(?,?,?,?)')
        .bind(id, email, 'v1$' + await digest(verifier), Date.now()).run();
    } catch (err) {
      throw new ApiError(409, '该邮箱已注册，请直接登录。');
    }
    const value = token();
    await env.DB.prepare('INSERT INTO sessions (digest,owner,expires) VALUES(?,?,?)')
      .bind(await digest(value), id, Date.now() + WEEK).run();
    return json({ok: true, email}, 200, {'Set-Cookie': cookie(value, WEEK / 1000)});
  }

  if (action === 'login') {
    const verifier = String(data.verifier || '');
    check(/^[A-Za-z0-9_-]{43}$/.test(verifier), 400, '请重新输入密码。');
    await limit(env, 'login:' + email, 12);
    const user = await env.DB.prepare('SELECT id,password,disabled FROM users WHERE email=?').bind(email).first();
    const candidate = 'v1$' + await digest(verifier);
    const authenticated = Boolean(user) && same(candidate, user.password);
    check(authenticated, 401, '邮箱或密码不正确。');
    check(!user.disabled, 403, '账号已停用，请联系站点管理员。');
    const value = token();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE digest=?').bind(await digest(cookieValue(request, COOKIE))),
      env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(Date.now()),
      env.DB.prepare('INSERT INTO sessions (digest,owner,expires) VALUES(?,?,?)')
        .bind(await digest(value), user.id, Date.now() + WEEK),
      env.DB.prepare('UPDATE users SET last_login=? WHERE id=?').bind(Date.now(), user.id)
    ]);
    return json({ok: true}, 200, {'Set-Cookie': cookie(value, WEEK / 1000)});
  }

  if (action === 'reset') {
    check(false, 501, '本站没有配置发信服务，无法自助重置密码，请联系站点管理员。');
  }

  check(false, 404, '接口不存在。');
}

const fileId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function isWhitelisted(env, user) {
  const users = (env.MODEL_USERS || '').toLowerCase().split(',').map(v => v.trim()).filter(Boolean);
  return Boolean(user) && users.includes(String(user.email || '').toLowerCase());
}

function canModel(env, user) {
  if (!env.OPENAI_API_KEY && !env.DEEPSEEK_API_KEY) return false;
  return Boolean(user) && (isWhitelisted(env, user) || coinTotal(user) >= 1 || !Number(user.free || 0));
}

function adminEmails(env) {
  return (env.ADMIN_USERS || '').toLowerCase().split(',').map(v => v.trim()).filter(Boolean);
}

function isAdmin(env, user) {
  return Boolean(user) && adminEmails(env).includes(String(user.email || '').toLowerCase());
}

async function requireAdmin(env, request) {
  const user = await currentUser(env, request);
  check(Boolean(user), 401, '请重新登录。');
  check(!user.disabled, 403, '账号已停用。');
  check(isAdmin(env, user), 403, '没有管理权限。');
  return user;
}

async function adminSummary(env) {
  const row = await env.DB.prepare(`SELECT
    (SELECT count(*) FROM users) AS users,
    (SELECT count(*) FROM users WHERE disabled=1) AS disabled,
    (SELECT count(*) FROM users WHERE created>?) AS recent,
    (SELECT count(*) FROM records) AS records,
    (SELECT coalesce(sum(bytes),0) FROM records) AS recordBytes,
    (SELECT count(*) FROM files) AS files,
    (SELECT coalesce(sum(size),0) FROM files) AS fileBytes`).bind(Date.now() - 7 * 86400000).first();
  return row || {users: 0, disabled: 0, recent: 0, records: 0, recordBytes: 0, files: 0, fileBytes: 0};
}

async function adminUsers(env) {
  const {results} = await env.DB.prepare(`SELECT u.id,u.email,u.created,u.disabled,u.last_login AS lastLogin,
    u.paid,u.bonus,u.tier,u.free,
    (SELECT count(*) FROM records r WHERE r.owner=u.id) AS records,
    (SELECT count(*) FROM files f WHERE f.owner=u.id) AS files,
    (SELECT coalesce(sum(f.size),0) FROM files f WHERE f.owner=u.id) AS bytes
    FROM users u ORDER BY u.created DESC`).all();
  return results || [];
}

async function adminCreateUser(env, data) {
  const email = normalizeEmail(data.email);
  const verifier = String(data.verifier || '');
  check(/^[A-Za-z0-9_-]{43}$/.test(verifier), 400, '请重新输入密码。');
  const existing = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
  check(!existing, 409, '该邮箱已注册。');
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO users (id,email,password,created) VALUES(?,?,?,?)')
    .bind(id, email, 'v1$' + await digest(verifier), Date.now()).run();
  return {ok: true, id, email};
}

async function adminSetState(env, target, data) {
  const disabled = data.disabled ? 1 : 0;
  const row = await env.DB.prepare('UPDATE users SET disabled=? WHERE id=?').bind(disabled, target).run();
  check(row.meta.changes > 0, 404, '账号不存在。');
  if (disabled) await env.DB.prepare('DELETE FROM sessions WHERE owner=?').bind(target).run();
  return {ok: true, disabled: Boolean(disabled)};
}

async function adminSetPassword(env, target, data) {
  const verifier = String(data.verifier || '');
  check(/^[A-Za-z0-9_-]{43}$/.test(verifier), 400, '请重新输入密码。');
  const row = await env.DB.prepare('UPDATE users SET password=? WHERE id=?').bind('v1$' + await digest(verifier), target).run();
  check(row.meta.changes > 0, 404, '账号不存在。');
  await env.DB.prepare('DELETE FROM sessions WHERE owner=?').bind(target).run();
  return {ok: true};
}

async function adminAdjustCoins(env, target, data) {
  const paid = Math.trunc(Number(data.paid || 0));
  const bonus = Math.trunc(Number(data.bonus || 0));
  const tier = data.tier === undefined ? null : String(data.tier);
  check(Number.isSafeInteger(paid) && Number.isSafeInteger(bonus) && (paid !== 0 || bonus !== 0 || tier !== null), 400, '请填写要调整的币数。');
  check(Math.abs(paid) <= 1000000 && Math.abs(bonus) <= 1000000, 400, '一次调整的币数过大。');
  check(tier === null || tier === '' || Object.prototype.hasOwnProperty.call(TIERS, tier), 400, '档位无效。');
  const sql = 'UPDATE users SET paid=MAX(0,paid+?), bonus=MAX(0,bonus+?)' + (tier === null ? '' : ', tier=?') + ' WHERE id=?';
  const args = tier === null ? [paid, bonus, target] : [paid, bonus, tier, target];
  const row = await env.DB.prepare(sql).bind(...args).run();
  check(row.meta.changes > 0, 404, '账号不存在。');
  if (paid || bonus) await writeLedger(env, target, paid, bonus, 'admin', String(data.note || '').slice(0, 120), null, 0);
  return {ok: true};
}

async function adminDeleteUser(env, target, self) {
  check(target !== self, 400, '不能删除当前登录的管理账号。');
  const {results} = await env.DB.prepare('SELECT id FROM files WHERE owner=?').bind(target).all();
  const keys = (results || []).map(row => kvKey(target, row.id));
  if (keys.length) await env.FILES.delete(keys);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM records WHERE owner=?').bind(target),
    env.DB.prepare('DELETE FROM files WHERE owner=?').bind(target),
    env.DB.prepare('DELETE FROM sessions WHERE owner=?').bind(target),
    env.DB.prepare('DELETE FROM users WHERE id=?').bind(target)
  ]);
  return {ok: true};
}

function planOf(tier) {
  check(Object.prototype.hasOwnProperty.call(PAY_PLANS, String(tier || '')), 400, '请选择充值档位。');
  return {tier: String(tier), ...PAY_PLANS[tier]};
}

function orderOut(row) {
  return {
    id: row.id, code: String(row.id).replace(/-/g, '').slice(-6).toUpperCase(),
    tier: row.tier, cents: row.cents, coins: row.coins, bonus: row.bonus,
    status: row.status, created: row.created, expires: row.expires,
    claimedAt: row.claimed_at || null, paidAt: row.paid_at || null, operator: row.operator || ''
  };
}

async function createOrder(env, user, data) {
  let plan;
  if (String(data.tier || '') === 'custom') {
    const yuan = Number(data.yuan || 0);
    check(Number.isInteger(yuan) && yuan >= 1 && yuan <= 500, 400, '自定义金额为 1–500 元的整数。');
    plan = {tier: 'custom', cents: yuan * 100, coins: yuan * 10, bonus: 0};
  } else {
    plan = planOf(data.tier);
  }
  await limit(env, 'order:' + user.id, 12, 3600000);
  const now = Date.now();
  const mine = await env.DB.prepare(`SELECT * FROM orders WHERE owner=? AND tier=? AND status='pending' AND expires>? ORDER BY created DESC LIMIT 1`)
    .bind(user.id, plan.tier, now).first();
  if (mine) return {order: orderOut(mine), qr: Boolean(await env.FILES.get('payqr:wechat') || await env.FILES.get('payqr:alipay'))};
  const cents = plan.cents;
  const id = crypto.randomUUID();
  const expires = now + ORDER_TTL;
  await env.DB.prepare(`INSERT INTO orders (id,owner,tier,cents,coins,bonus,status,promo,created,expires) VALUES (?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, user.id, plan.tier, cents, plan.coins, plan.bonus, 'pending', '', now, expires).run();
  return {order: orderOut({id, tier: plan.tier, cents, coins: plan.coins, bonus: plan.bonus, status: 'pending', created: now, expires})};
}

async function claimOrder(env, user, id) {
  const row = await env.DB.prepare('SELECT * FROM orders WHERE id=? AND owner=?').bind(id, user.id).first();
  check(row, 404, '订单不存在。');
  if (row.status === 'claimed' || row.status === 'paid') return {order: orderOut(row)};
  check(row.status === 'pending' && row.expires > Date.now(), 409, '订单已过期，请重新下单。');
  await env.DB.prepare(`UPDATE orders SET status='claimed', claimed_at=? WHERE id=? AND status='pending'`).bind(Date.now(), id).run();
  return {order: orderOut({...row, status: 'claimed', claimed_at: Date.now()})};
}

async function orderStatus(env, user, id) {
  const row = await env.DB.prepare('SELECT * FROM orders WHERE id=? AND owner=?').bind(id, user.id).first();
  check(row, 404, '订单不存在。');
  return {order: orderOut(row), tier: tierOf(user), coins: {paid: Number(user.paid || 0), bonus: Number(user.bonus || 0), total: coinTotal(user)}};
}

async function adminOrders(env, status) {
  const allowed = ['pending', 'claimed', 'paid', 'cancelled'];
  const where = allowed.includes(String(status || '')) ? 'WHERE o.status=?' : '';
  const sql = `SELECT o.*, u.email FROM orders o JOIN users u ON u.id=o.owner ${where} ORDER BY o.created DESC LIMIT 100`;
  const statement = where ? env.DB.prepare(sql).bind(status) : env.DB.prepare(sql);
  const {results} = await statement.all();
  return (results || []).map(row => ({...orderOut(row), email: row.email}));
}

async function adminSettleOrder(env, admin, id, action) {
  const row = await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
  check(row, 404, '订单不存在。');
  if (action === 'cancel') {
    check(row.status !== 'paid', 409, '已到账的订单不能取消。');
    await env.DB.prepare(`UPDATE orders SET status='cancelled' WHERE id=? AND status<>'paid'`).bind(id).run();
    return {ok: true, order: orderOut({...row, status: 'cancelled'})};
  }
  if (row.status === 'paid') return {ok: true, replay: true, order: orderOut(row)};
  check(row.status === 'claimed' || (row.status === 'pending' && row.expires > Date.now()), 409, '订单状态不可确认。');
  const updated = await env.DB.prepare(`UPDATE orders SET status='paid', paid_at=?, operator=? WHERE id=? AND status<>'paid'`)
    .bind(Date.now(), String(admin.email || ''), id).run();
  if (updated.meta.changes !== 1) return {ok: true, replay: true};
  await env.DB.prepare('UPDATE users SET paid=paid+?, bonus=bonus+? WHERE id=?').bind(row.coins, row.bonus, row.owner).run();
  await writeLedger(env, row.owner, row.coins, row.bonus, 'recharge', id, null, 0);
  const total = await env.DB.prepare(`SELECT coalesce(sum(cents),0) AS cents FROM orders WHERE owner=? AND status='paid'`).bind(row.owner).first();
  if (Number(total.cents) >= ULTRA_TOTAL) {
    const promo = await env.DB.prepare(`SELECT 1 AS x FROM ledger WHERE owner=? AND reason='promo' LIMIT 1`).bind(row.owner).first();
    if (promo) {
      await env.DB.prepare(`UPDATE users SET tier='ultra' WHERE id=?`).bind(row.owner).run();
    } else {
      await env.DB.prepare(`UPDATE users SET tier='ultra', bonus=bonus+? WHERE id=?`).bind(ULTRA_PROMO_BONUS, row.owner).run();
      await writeLedger(env, row.owner, 0, ULTRA_PROMO_BONUS, 'promo', id, null, 0);
    }
  }
  return {ok: true, order: orderOut({...row, status: 'paid', paid_at: Date.now(), operator: admin.email})};
}

async function payQr(env, method, url, data) {
  const kind = url.searchParams.get('kind') === 'alipay' ? 'alipay' : 'wechat';
  if (method === 'GET') {
    const qr = (await env.FILES.get('payqr:' + kind)) || '';
    return {kind, qr};
  }
  check(method === 'PUT', 405, '不支持此方法。');
  const dataUrl = String((data && data.qr) || '');
  check(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) && dataUrl.length <= 500000, 400, '请上传 PNG/JPG 格式的收款码图片。');
  await env.FILES.put('payqr:' + kind, dataUrl);
  return {ok: true, kind};
}

async function records(env, owner) {
  const {results} = await env.DB.prepare('SELECT revision,body FROM records WHERE owner=? ORDER BY id').bind(owner).all();
  return results.map(row => ({...JSON.parse(row.body), revision: row.revision}));
}

async function version(env, owner) {
  const row = await env.DB.prepare('SELECT coalesce(sum(revision),0) AS version FROM records WHERE owner=?').bind(owner).first();
  return {version: row ? row.version : 0};
}

async function saveRecord(env, owner, q) {
  const {id, revision = 0, fileId: source} = q;
  check(typeof id === 'string' && /^[\w-]{1,96}$/.test(id) &&
    Number.isSafeInteger(revision) && revision >= 0 && typeof q.statement === 'string' &&
    Array.isArray(q.steps) && q.steps.every(step => step && typeof step.body === 'string' && typeof step.title === 'string'),
    400, '题目格式无效。');
  if (source != null) {
    check(typeof source === 'string' && fileId.test(source) &&
      await env.DB.prepare('SELECT 1 FROM files WHERE owner=? AND id=?').bind(owner, source).first(),
      400, '请先上传原件。');
  }
  const body = JSON.stringify({...q, owner: undefined, revision: undefined});
  const bytes = encoder.encode(body).byteLength;
  check(bytes <= RECORD_LIMIT, 413, '请将题目拆分后保存。');
  const used = await env.DB.prepare('SELECT coalesce(sum(bytes),0) n FROM records WHERE owner=? AND problem<>?').bind(owner, id).first();
  if ((used ? used.n : 0) + bytes > TEXT_TOTAL) throw new ApiError(413, '题库文本容量已满。');

  const result = revision === 0
    ? await env.DB.prepare(`INSERT OR IGNORE INTO records (owner,problem,revision,body,bytes)
        SELECT ?,?,1,?,? WHERE (SELECT coalesce(sum(bytes),0) FROM records WHERE owner=? AND problem<>?) + ? <= ?`)
      .bind(owner, id, body, bytes, owner, id, bytes, TEXT_TOTAL).run()
    : await env.DB.prepare(`UPDATE records SET revision=revision+1,body=?,bytes=?
        WHERE owner=? AND problem=? AND revision=?
        AND (SELECT coalesce(sum(bytes),0) FROM records WHERE owner=? AND problem<>?) + ? <= ?`)
      .bind(body, bytes, owner, id, revision, owner, id, bytes, TEXT_TOTAL).run();

  if (result.meta.changes !== 1) {
    const existing = await env.DB.prepare('SELECT bytes FROM records WHERE owner=? AND problem=?').bind(owner, id).first();
    const total = await env.DB.prepare('SELECT coalesce(sum(bytes),0) n FROM records WHERE owner=? AND problem<>?').bind(owner, id).first();
    if (!existing && (total ? total.n : 0) + bytes > TEXT_TOTAL) throw new ApiError(413, '题库文本容量已满。');
    throw new ApiError(409, '另一台设备已修改此题。请先复制当前编辑文字，再刷新合并。');
  }
  return {revision: revision + 1};
}

const kvKey = (owner, id) => 'files/' + owner + '/' + id;

async function readFile(env, owner, id) {
  check(fileId.test(id), 400, '文件编号无效。');
  const meta = await env.DB.prepare('SELECT size FROM files WHERE owner=? AND id=?').bind(owner, id).first();
  check(meta, 404, '未找到原件。');
  const bytes = await env.FILES.get(kvKey(owner, id), 'arrayBuffer');
  check(bytes, 503, '原件正在同步，请稍后重试。');
  return bytes;
}

async function writeFile(env, owner, id, buffer) {
  check(fileId.test(id), 400, '文件编号无效。');
  check(buffer.byteLength > 0 && buffer.byteLength <= FILE_LIMIT, 413, '每个文件需在 25 MB 以内且不能为空。');
  const hash = await digestBytes(buffer);
  const existing = await env.DB.prepare('SELECT size,hash FROM files WHERE owner=? AND id=?').bind(owner, id).first();
  if (existing) {
    check(existing.size === buffer.byteLength && existing.hash === hash, 409, '原件编号已使用，请重新导入。');
    return {ok: true};
  }
  const used = await env.DB.prepare('SELECT coalesce(sum(size),0) n FROM files WHERE owner=?').bind(owner).first();
  check((used ? used.n : 0) + buffer.byteLength <= FILE_TOTAL, 413, '原件总容量已达到 250 MB。');
  await env.FILES.put(kvKey(owner, id), buffer);
  try {
    const inserted = await env.DB.prepare(`INSERT OR IGNORE INTO files (owner,id,size,hash,created)
      SELECT ?,?,?,?,? WHERE (SELECT coalesce(sum(size),0) FROM files WHERE owner=? AND id<>?) + ? <= ?`)
      .bind(owner, id, buffer.byteLength, hash, Date.now(), owner, id, buffer.byteLength, FILE_TOTAL).run();
    if (inserted.meta.changes !== 1) {
      await env.FILES.delete(kvKey(owner, id));
      const again = await env.DB.prepare('SELECT size,hash FROM files WHERE owner=? AND id=?').bind(owner, id).first();
      if (again) check(again.size === buffer.byteLength && again.hash === hash, 409, '原件编号已使用，请重新导入。');
      throw new ApiError(413, '原件总容量已达到 250 MB。');
    }
  } catch (err) {
    if (!(err instanceof ApiError)) await env.FILES.delete(kvKey(owner, id));
    throw err;
  }
  return {ok: true};
}

async function solve(env, user, data) {
  check(canModel(env, user), 403, '账号未启用模型服务。');
  const {task, text, images = []} = data;
  check(['read', 'solve'].includes(task) && typeof text === 'string' && text.length <= 110000 &&
    Array.isArray(images) && images.length <= 14 && images.every(s => typeof s === 'string' && s.length <= 4000000 &&
      /^data:image\/(png|jpeg|webp);base64,/.test(s)), 400, '模型请求格式不正确。');
  const tier = tierOf(user);
  const plan = planFor(env, user);
  if (plan.hour) await limit(env, 'modelhour:' + user.id, plan.hour, 3600000);
  if (plan.day) await limit(env, 'modelday:' + user.id, plan.day, 86400000);
  await limit(env, 'modelall', setting(env, 'GLOBAL_DAILY_CAP', 5000), 86400000);
  const firstFree = !Number(user.free || 0);
  check(firstFree || coinTotal(user) >= 1, 402, '手札币不足，请先充值。');
  const provider = env.DEEPSEEK_API_KEY ? 'deepseek' : 'openai';
  let usage = {in: 0, out: 0};
  let result;
  try {
    result = await askModel({
      provider,
      key: provider === 'deepseek' ? env.DEEPSEEK_API_KEY : env.OPENAI_API_KEY,
      model: provider === 'deepseek' ? (env.DEEPSEEK_MODEL || 'deepseek-flash') : env.OPENAI_MODEL,
      task, text, images
    }, (value) => { usage = {in: Number((value && value.in) || 0), out: Number((value && value.out) || 0)}; });
  } catch (first) {
    // 模型偶尔把 token 预算全花在推理上、正文为空，重试一次通常就能拿到完整 JSON。
    try {
      usage = {in: 0, out: 0};
      result = await askModel({
        provider,
        key: provider === 'deepseek' ? env.DEEPSEEK_API_KEY : env.OPENAI_API_KEY,
        model: provider === 'deepseek' ? (env.DEEPSEEK_MODEL || 'deepseek-flash') : env.OPENAI_MODEL,
        task, text, images
      }, (value) => { usage = {in: Number((value && value.in) || 0), out: Number((value && value.out) || 0)}; });
    } catch (err) {
      throw new ApiError(502, err instanceof ApiError ? err.message : (err?.message || '模型处理失败，请稍后再试。'));
    }
  }
  const cost = usageCost(env, usage);
  if (firstFree) {
    await env.DB.prepare('UPDATE users SET free=1 WHERE id=?').bind(user.id).run();
    await writeLedger(env, user.id, 0, 0, 'free', '', usage, cost);
    return {...result, billing: {free: true, coins: 0, cost}};
  }
  const charged = await charge(env, user, coinsFor(cost), {reason: 'solve', usage, cost});
  return {...result, billing: {free: false, coins: charged.taken, short: charged.short, cost}};
}

async function streamSolve(env, user, request) {
  check(canModel(env, user), 403, '账号未启用模型服务。');
  const data = await readJson(request, 24000000);
  const {task, text, images = []} = data;
  check(['read', 'solve'].includes(task) && typeof text === 'string' && text.length <= 110000 &&
    Array.isArray(images) && images.length <= 14 && images.every(s => typeof s === 'string' && s.length <= 4000000 &&
      /^data:image\/(png|jpeg|webp);base64,/.test(s)), 400, '模型请求格式不正确。');
  const tier = tierOf(user);
  const plan = planFor(env, user);
  if (plan.hour) await limit(env, 'modelhour:' + user.id, plan.hour, 3600000);
  if (plan.day) await limit(env, 'modelday:' + user.id, plan.day, 86400000);
  await limit(env, 'modelall', setting(env, 'GLOBAL_DAILY_CAP', 5000), 86400000);
  const firstFree = !Number(user.free || 0);
  check(firstFree || coinTotal(user) >= 1, 402, '手札币不足，请先充值。');
  if (!env.DEEPSEEK_API_KEY) {
    const fallback = await solve(env, user, data);
    return json({...fallback, streamed: false});
  }
  const payload = deepseekBody({model: env.DEEPSEEK_MODEL || 'deepseek-flash', task, text, images, stream: true});
  let upstream;
  try {
    upstream = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'Authorization': 'Bearer ' + env.DEEPSEEK_API_KEY},
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(300000)
    });
  } catch {
    throw new ApiError(502, '未能连到解题服务，请稍后重试。');
  }
  if (!upstream.ok) {
    let detail = '';
    try { const body = await upstream.json(); detail = body.error?.message || body.error?.code || ''; } catch {}
    throw new ApiError(502, '模型服务返回 ' + upstream.status + (detail ? '：' + detail : '，请稍后重试。'));
  }
  let usage = {in: 0, out: 0};
  const decoder = new TextDecoder();
  let pending = '';
  const meter = new TransformStream({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      pending += decoder.decode(chunk, {stream: true});
      let cut;
      while ((cut = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, cut).trim();
        pending = pending.slice(cut + 1);
        if (!line.startsWith('data:')) continue;
        const body = line.slice(5).trim();
        if (!body || body === '[DONE]') continue;
        try {
          const parsed = JSON.parse(body);
          if (parsed.usage) usage = {in: Number(parsed.usage.prompt_tokens || 0), out: Number(parsed.usage.completion_tokens || 0)};
        } catch {}
      }
    },
    async flush(controller) {
      pending += decoder.decode();
      const cost = usageCost(env, usage);
      let billing = {free: false, coins: 0, short: 0, cost};
      if (firstFree) {
        await env.DB.prepare('UPDATE users SET free=1 WHERE id=?').bind(user.id).run();
        await writeLedger(env, user.id, 0, 0, 'free', '', usage, cost);
        billing = {free: true, coins: 0, short: 0, cost};
      } else if (usage.in || usage.out) {
        const charged = await charge(env, user, coinsFor(cost), {reason: 'solve', usage, cost});
        billing = {free: false, coins: charged.taken, short: charged.short || 0, cost};
      }
      controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({atlas_billing: billing}) + '\n\n'));
    }
  });
  return new Response(upstream.body.pipeThrough(meter), {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, private',
      'X-Accel-Buffering': 'no'
    }
  });
}

function isAsset(path) {
  if (path === '/atlas' || path.startsWith('/atlas/')) {
    return /^\/atlas\/(?:[\w.-]+\/)*[\w.-]+$/.test(path) && !path.includes('..');
  }
  return ['/favicon.svg', '/account.js', '/account.css', '/admin.js', '/admin.css', '/coins.js', '/coins.css', '/robots.txt'].includes(path);
}

async function asset(request, env, path) {
  check(typeof env.ASSETS?.fetch === 'function', 500, '站点静态资源绑定缺失。');
  const url = new URL(path, request.url);
  const response = await env.ASSETS.fetch(new Request(url, {method: 'GET', headers: request.headers}));
  check(response.status !== 404, 404, '页面不存在。');
  const cache = path.startsWith('/atlas/vendor/') ? 'public, max-age=86400' : 'no-store, private';
  return harden(response, cache);
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const origin = env.PUBLIC_ORIGIN;
  check(typeof origin === 'string' && origin.startsWith('https://'), 500, '站点未配置域名。');
  check(['GET', 'PUT', 'POST', 'DELETE'].includes(method), 405, '不支持此方法。');
  if (method !== 'GET') check(request.headers.get('origin') === origin, 403, '请求来源与站点域名不一致。');

  if (path === '/health' && method === 'GET') return json({ok: true});

  if (path === '/api/auth/config' && method === 'GET') {
    const user = await currentUser(env, request);
    return json({invite: Boolean(env.INVITE_CODE), signup: true, authenticated: Boolean(user)});
  }

  if (path.startsWith('/api/auth/') && method === 'POST') {
    const data = await readJson(request, 4096);
    return handleAuth(env, path.slice(10), data, request);
  }

  if (path.startsWith('/api/coins/')) {
    const user = await currentUser(env, request);
    check(user, 401, '请重新登录。');
    check(!user.disabled, 403, '账号已停用，请联系站点管理员。');
    check(request.headers.get('x-atlas-account') === user.id, 401, '账号已切换，请刷新页面。');
    await limit(env, 'coins:' + user.id, 120, 60000);
    const rest = path.slice(11);
    if (rest === 'plans' && method === 'GET') {
      return json({
        plans: Object.entries(PAY_PLANS).map(([tier, plan]) => ({tier, cents: plan.cents, coins: plan.coins, bonus: plan.bonus})),
        coins: {paid: Number(user.paid || 0), bonus: Number(user.bonus || 0), total: coinTotal(user)},
        tier: tierOf(user), freeAvailable: !Number(user.free || 0),
        wechat: Boolean(await env.FILES.get('payqr:wechat')), alipay: Boolean(await env.FILES.get('payqr:alipay'))
      });
    }
    if (rest === 'qr' && method === 'GET') return json(await payQr(env, 'GET', url, null));
    if (rest === 'orders' && method === 'POST') return json(await createOrder(env, user, await readJson(request, 2048)));
    const one = rest.match(/^orders\/([0-9a-fA-F-]{8,64})$/);
    if (one && method === 'GET') return json(await orderStatus(env, user, one[1]));
    const claim = rest.match(/^orders\/([0-9a-fA-F-]{8,64})\/claim$/);
    if (claim && method === 'POST') return json(await claimOrder(env, user, claim[1]));
    throw new ApiError(404, '接口不存在。');
  }

  if (path.startsWith('/api/atlas/')) {
    const routeName = path.slice(11);
    const user = await currentUser(env, request);
    if (routeName === 'status' && method === 'GET') {
      return json({
        hosted: true, independent: true, authenticated: Boolean(user),
        account: user || null, modelConfigured: canModel(env, user),
        admin: Boolean(user) && isAdmin(env, user),
        coins: user ? {paid: Number(user.paid || 0), bonus: Number(user.bonus || 0), total: coinTotal(user)} : null,
        tier: user ? tierOf(user) : '',
        freeAvailable: Boolean(user) && !Number(user.free || 0)
      });
    }
    check(user, 401, '请重新登录。');
    check(!user.disabled, 403, '账号已停用，请联系站点管理员。');
    const {id} = user;
    check(request.headers.get('x-atlas-account') === id, 401, '账号已切换，请刷新页面。');
    await limit(env, 'requests:' + id, 600, 60000);

    if (routeName === 'records' && method === 'GET') return json(await records(env, id));
    if (routeName === 'version' && method === 'GET') return json(await version(env, id));
    if (routeName === 'model/stream' && method === 'POST') return streamSolve(env, user, request);

    if (routeName.startsWith('files/') && method === 'GET') {
      const bytes = await readFile(env, id, routeName.slice(6));
      return new Response(bytes, {
        headers: {...SECURITY, 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store, private'}
      });
    }

    const upload = routeName.startsWith('files/') && method === 'PUT';
    const write = routeName === 'records' && method === 'PUT';
    const ask = routeName === 'model' && method === 'POST';
    check(upload || write || ask, 404, '接口不存在。');
    if (upload) {
      await limit(env, 'upload:' + id, 40, 3600000);
      const bytes = await readBytes(request, FILE_LIMIT);
      check((await currentUser(env, request))?.id === id, 401, '请重新登录。');
      return json(await writeFile(env, id, routeName.slice(6), bytes));
    }
    if (write) {
      const data = await readJson(request, RECORD_LIMIT + 2000);
      check((await currentUser(env, request))?.id === id, 401, '请重新登录。');
      return json(await saveRecord(env, id, data));
    }
    const data = await readJson(request, 24000000);
    check((await currentUser(env, request))?.id === id, 401, '请重新登录。');
    return json(await solve(env, user, data));
  }

  if (path.startsWith('/api/admin/')) {
    const admin = await requireAdmin(env, request);
    const rest = path.slice(11);
    if (rest === 'summary' && method === 'GET') return json(await adminSummary(env));
    if (rest === 'users' && method === 'GET') return json({users: await adminUsers(env)});
    if (rest === 'users' && method === 'POST') return json(await adminCreateUser(env, await readJson(request, 4096)), 201);
    if (rest === 'orders' && method === 'GET') return json({orders: await adminOrders(env, url.searchParams.get('status'))});
    const settle = rest.match(/^orders\/([0-9a-fA-F-]{8,64})\/(confirm|cancel)$/);
    if (settle && method === 'POST') return json(await adminSettleOrder(env, admin, settle[1], settle[2]));
    if (rest === 'pay/qr') {
      if (method === 'GET') return json(await payQr(env, 'GET', url, null));
      if (method === 'PUT') return json(await payQr(env, 'PUT', url, await readJson(request, 700000)));
      throw new ApiError(405, '不支持此方法。');
    }
    const action = rest.match(/^users\/([0-9a-fA-F-]{8,64})\/(state|password|coins)$/);
    if (action && method === 'POST') {
      const data = await readJson(request, 4096);
      const handler = action[2] === 'state' ? adminSetState : action[2] === 'password' ? adminSetPassword : adminAdjustCoins;
      return json(await handler(env, action[1], data));
    }
    const target = rest.match(/^users\/([0-9a-fA-F-]{8,64})$/);
    if (target && method === 'DELETE') return json(await adminDeleteUser(env, target[1], admin.id));
    throw new ApiError(404, '接口不存在。');
  }

  check(method === 'GET', 404, '页面不存在。');
  if (['/', '/studio', '/studio.html'].includes(path)) {
    const user = await currentUser(env, request);
    if (!user) return new Response(null, {status: 303, headers: {Location: '/account'}});
    return asset(request, env, '/studio.html');
  }
  if (path === '/account' || path === '/account.html') return asset(request, env, '/account.html');
  if (path === '/coins' || path === '/coins.html') {
    const user = await currentUser(env, request);
    if (!user) return new Response(null, {status: 303, headers: {Location: '/account'}});
    check(!user.disabled, 403, '账号已停用。');
    return asset(request, env, '/coins.html');
  }
  if (path === '/admin' || path === '/admin.html') {
    const user = await currentUser(env, request);
    if (!user) return new Response(null, {status: 303, headers: {Location: '/account'}});
    check(!user.disabled, 403, '账号已停用。');
    check(isAdmin(env, user), 403, '没有管理权限。');
    return asset(request, env, '/admin.html');
  }
  if (isAsset(path)) return asset(request, env, path);
  throw new ApiError(404, '页面不存在。');
}

export default {
  async fetch(request, env) {
    try {
      const response = await route(request, env);
      return request.method === 'HEAD' ? new Response(null, {status: response.status, headers: response.headers}) : response;
    } catch (err) {
      if (!(err instanceof ApiError)) console.error('atlas request failed', err && (err.stack || err.message));
      const status = err instanceof ApiError ? err.status : 500;
      const message = err instanceof ApiError ? err.message : '服务异常，请稍后重试。';
      return json({error: message}, status);
    }
  }
};
