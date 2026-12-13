import {mkdirSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {openDatabase, cleanup} from './database.js';
import {createMailer} from './mail.js';
import {makeServer} from './http.js';

process.umask(0o077);
const env=process.env;
const local=process.argv.includes('--local');
const port=Number(env.PORT || 3000);
const origin=local?'http://127.0.0.1:'+port:env.PUBLIC_ORIGIN;
if (!origin || (!local && (!origin.startsWith('https://') || new URL(origin).origin!==origin))) {
  throw new Error('请设置 PUBLIC_ORIGIN，例如 https://math.example.org（结尾不加 /）。');
}
const directory=resolve(local?'.dev-data':env.DATA_DIR || 'data');
const mailbox=join(directory,'mail');
const deliver=createMailer({local,directory:mailbox,apiKey:env.RESEND_API_KEY,from:env.MAIL_FROM});
mkdirSync(local?mailbox:directory,{recursive:true,mode:0o700});
const db=openDatabase(join(directory,'atlas.sqlite'));
cleanup(db);
setInterval(()=>cleanup(db),600000).unref();
const server=makeServer({db,origin,local,deliver,trustProxy:!local && env.TRUST_PROXY==='1',
  modelKey:env.OPENAI_API_KEY,model:env.OPENAI_MODEL,
  modelUsers:(env.MODEL_USERS||'').toLowerCase().split(',').map(v=>v.trim()).filter(Boolean)});
server.listen(port,local?'127.0.0.1':env.HOST || '127.0.0.1',()=>{
  console.log('几何手札',origin);
  if (local) console.log('本机模式，模拟邮件仅写入 .dev-data/mail/ 。请勿对外开放。');
});
