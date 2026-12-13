import {admin} from './admin.js';
import {initialize} from './schema.js';
import {current,auth} from './auth.js';
import {library} from './library.js';
import {check} from './security.js';
import page from '../server/web/account.html?raw';
import script from '../server/web/account.js?raw';
import style from '../server/web/account.css?raw';

const pages=new Map([['/account',[page,'text/html']],['/account.js',[script,'text/javascript']],['/account.css',[style,'text/css']]]);
async function handle(req,env,ctx){
  const {pathname:path,origin}=new URL(req.url);
  if(req.method==='GET'&&pages.has(path)){
    const [value,type]=pages.get(path);
    const content=path==='/account'?value.replace('<html lang="zh-CN">',
      '<html lang="zh-CN" data-accounts="'+(env.RESEND_API_KEY&&env.MAIL_FROM?'both':'username')+'">'):value;
    return new Response(content,{headers:{'Content-Type':type+'; charset=utf-8'}});
  }
  if(req.method!=='GET')check(req.headers.get('Origin')===origin,403,'请求来源无效。');
  if(path==='/health')return Response.json({ok:true});
  if(path.startsWith('/api/auth/')&&req.method==='POST'){
    await initialize(env.DB);
    if(crypto.getRandomValues(new Uint8Array(1))[0]<12){
      ctx.waitUntil(env.DB.batch(['sessions','links','limits'].map(t=>
        env.DB.prepare('DELETE FROM '+t+' WHERE expires<=?').bind(Date.now()))));
    }
    return auth(req,env,ctx,path.slice(10));
  }
  const managing=path==='/admin'||path.startsWith('/admin/')||path.startsWith('/api/admin/');
  if(!managing&&!['/','/studio','/studio.html'].includes(path)&&!path.startsWith('/api/atlas/'))
    return env.ASSETS.fetch(req);
  const hasCookie=req.headers.get('Cookie')?.includes('__Host-atlas=');
  if(hasCookie)await initialize(env.DB);
  const user=hasCookie?await current(req,env.DB):null;
  if(managing)return admin(req,env.DB,path,user);
  if(path.startsWith('/api/atlas/'))return library(req,env,path.slice(11),user);
  if(!user)return Response.redirect(origin+'/account',303);
  return env.ASSETS.fetch(origin+'/studio.html');
}
export default {
  async fetch(req,env,ctx){
    let result;
    try{result=await handle(req,env,ctx);}
    catch(err){
      if(err instanceof Response)result=err;
      else{
        console.error(JSON.stringify({event:'request_failed',name:err.name}));
        result=Response.json({error:'服务异常，请稍后重试。'},{status:500});
      }
    }
    const response=new Response(result.body,result);
    response.headers.set('Cache-Control','private, no-store');
    response.headers.set('Referrer-Policy','no-referrer');
    response.headers.set('X-Content-Type-Options','nosniff');
    response.headers.set('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    return response;
  }
};
