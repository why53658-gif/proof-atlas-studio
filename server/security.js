import {createHash, randomBytes, scrypt, timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function check(condition, status, message) {
  if (!condition) throw new ApiError(status, message);
}
export const token = () => randomBytes(32).toString('base64url');
export const digest = s => createHash('sha256').update(s).digest('hex');

const derive = promisify(scrypt);
let running = 0;
async function passwordKey(password, salt) {
  check(running < 2, 503, '登录服务繁忙，请稍后重试。');
  running++;
  try {
    return await derive(password, salt, 64, {N:131072, r:8, p:1, maxmem: 160*1024*1024});
  } finally { running--; }
}
export async function hashPassword(password) {
  check(typeof password==='string' && password.length<=256 && [...password].length>=12,
    400, '密码请使用 12 至 256 个字符。');
  const salt = token();
  const key = await passwordKey(password, salt);
  return 'scrypt-v1$'+salt+'$'+key.toString('base64url');
}
export async function verifyPassword(password, encoded) {
  check(typeof password==='string' && password.length>0 && password.length<=256,400,'请输入密码。');
  // Unknown accounts do the same amount of password work.
  const [,salt,key] = encoded?.split('$') ?? ['',token(),Buffer.alloc(64).toString('base64url')];
  return timingSafeEqual(await passwordKey(password,salt), Buffer.from(key,'base64url')) && !!encoded;
}
export function normalizeEmail(value) {
  const email = typeof value==='string' ? value.trim().toLowerCase() : '';
  check(email.length<=254 && /^[a-z0-9_+.%'-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)
    && !email.includes('..') && !email.startsWith('.') && !email.includes('.@'),400,'请输入有效的邮箱地址。');
  return email;
}
export function limit(db, scope, max, duration=900000) {
  const now=Date.now();
  const row=db.prepare(`INSERT INTO limits VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET
    attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
    RETURNING attempts`).get(digest(scope),now+duration,now,now);
  check(row.attempts<=max,429,'请求过于频繁，请稍后重试。');
}
