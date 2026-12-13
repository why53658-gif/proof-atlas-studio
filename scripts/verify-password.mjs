// 验证「浏览器端 PBKDF2 verifier」这条链路：用和 pages/web/account.js 完全相同的
// WebCrypto 参数算出 verifier，再走线上注册/登录接口。
const origin = process.argv[2] || 'https://proof-atlas-studio.pages.dev';
const encoder = new TextEncoder();
const email = `pw-${Date.now()}@example.com`;
const password = 'correct horse battery staple';

const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
const bits = await crypto.subtle.deriveBits(
  {name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode('proof-atlas-v1:' + email), iterations: 400000},
  material,
  256
);
const verifier = Buffer.from(bits).toString('base64url');

const register = await fetch(origin + '/api/auth/register', {
  method: 'POST',
  headers: {'Content-Type': 'application/json', Origin: origin},
  body: JSON.stringify({email, verifier, invite: 'atlas-2026'})
});
console.log('register', register.status, await register.text(), 'verifier len', verifier.length);

const login = await fetch(origin + '/api/auth/login', {
  method: 'POST',
  headers: {'Content-Type': 'application/json', Origin: origin},
  body: JSON.stringify({email, verifier})
});
console.log('login', login.status, await login.text());
if (register.status !== 200 || login.status !== 200) process.exit(1);
