const utf8=new TextEncoder();
export function check(ok,status,message){
  if(!ok) throw Response.json({error:message},{status});
}
export const token=()=>btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
  .replaceAll('/','_').replaceAll('+','-').replaceAll('=','');
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
export const digest=async value=>hex(await crypto.subtle.digest('SHA-256',
  typeof value==='string'?utf8.encode(value):value));

export async function limit(db,key,max,ms=900000){
  const now=Date.now();
  const row=await db.prepare(`INSERT INTO limits VALUES(?,1,?)
    ON CONFLICT(key) DO UPDATE SET
    attempts=CASE WHEN expires<=? THEN 1 ELSE attempts+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END
    RETURNING attempts`).bind(await digest(key),now+ms,now,now).first();
  check(row.attempts<=max,429,'请求过于频繁，请稍后再试。');
}

export async function passwordHash(secret,password,salt=token()){
  check(typeof password==='string'&&password.length<=256&&[...password].length>=12,
    400,'密码请使用 12 至 256 个字符。');
  const pepper=await crypto.subtle.importKey('raw',utf8.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const input=await crypto.subtle.sign('HMAC',pepper,utf8.encode(password));
  const key=await crypto.subtle.importKey('raw',input,'PBKDF2',false,['deriveBits']);
  // Workers Web Crypto limits each PBKDF2 operation to 100,000 iterations.
  const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:utf8.encode(salt),iterations:100000},key,256);
  return salt+'.'+hex(bits);
}
export function equal(a,b){
  const left=utf8.encode(a),right=utf8.encode(b);
  return left.length===right.length&&crypto.subtle.timingSafeEqual(left,right);
}
export async function body(req,max,binary=false){
  const error='文件或请求内容过大。';
  check(req.body,400,'请提交内容。');
  check(Number(req.headers.get('content-length')||0)<=max,413,error);
  const chunks=[];
  let total=0;
  for await(const chunk of req.body){
    total+=chunk.byteLength;
    check(total<=max,413,error);
    chunks.push(chunk);
  }
  if(binary) return new Blob(chunks);
  check(req.headers.get('content-type')?.split(';')[0]==='application/json',415,'请提交 JSON。');
  let data;
  try{data=JSON.parse(await new Blob(chunks).text());}catch{}
  check(data&&typeof data==='object'&&!Array.isArray(data),400,'请求格式无效。');
  return data;
}
