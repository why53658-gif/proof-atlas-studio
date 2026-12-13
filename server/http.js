import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname} from 'node:path';
import {isIP} from 'node:net';
import {accounts} from './auth.js';
import {library, fileLimit} from './atlas.js';
import {ApiError, check, limit} from './security.js';

const types = {
  '.js':'text/javascript', '.mjs':'text/javascript', '.css':'text/css',
  '.html':'text/html', '.svg':'image/svg+xml', '.woff2':'font/woff2',
  '.ttf':'font/ttf', '.pfb':'application/octet-stream', '.bcmap':'application/octet-stream'
};

async function body(req, max, binary=false) {
  check(binary || /^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''),415,'请提交 JSON。');
  const chunks=[];
  let size=0;
  const error='文件或请求内容过大。';
  check(Number(req.headers['content-length'] || 0)<=max,413,error);
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size+=chunk.length;
    check(size<=max,413,error);
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  if (binary) return bytes;
  try {
    const data=JSON.parse(bytes.toString());
    if (data && typeof data==='object' && !Array.isArray(data)) return data;
  } catch {}
  throw new ApiError(400,'JSON 格式无效。');
}
function send(res, data, type='application/json; charset=utf-8') {
  res.setHeader('Content-Type',type);
  res.end(Buffer.isBuffer(data)?data:JSON.stringify(data));
}

export function makeServer(config) {
  const {db,origin,local,trustProxy}=config;
  const auth=accounts(config), atlas=library(config);
  async function serve(req,res) {
    const method=req.method;
    const path=new URL(req.url,origin).pathname;
    check(['GET','PUT','POST'].includes(method),405,'不支持此方法。');
    if (method!=='GET') check(req.headers.origin===origin,403,'请求来源与站点域名不一致。');
    if (local) check(req.headers.host===new URL(origin).host,403,'请通过本机地址访问。');
    const ip=trustProxy ? req.headers['x-real-ip'] : req.socket.remoteAddress;
    check(isIP(ip || ''),400,'请检查反向代理 IP 配置。');
    if (path==='/health' && method==='GET') return send(res,{ok:true});
    if (path.startsWith('/api/auth/') && method==='POST') {
      const data=await body(req,4096);
      return send(res,await auth.handle(path.slice(10),data,req,res,ip));
    }
    if (path.startsWith('/api/atlas/')) {
      const route=path.slice(11);
      const user=auth.current(req);
      if (route==='status' && method==='GET') return send(res,{
        hosted:true,independent:true,authenticated:!!user,account:user||null,modelConfigured:!!user && atlas.canModel(user)
      });
      check(user,401,'请重新登录。');
      const {id}=user;
      check(req.headers['x-atlas-account']===id,401,'账号已切换，请刷新页面。');
      limit(db,'requests:'+id,600,60000);
      if (route==='records' && method==='GET') return send(res,atlas.records(id));
      if (route==='version' && method==='GET') return send(res,atlas.version(id));
      if (route.startsWith('files/') && method==='GET') {
        const bytes=atlas.file(id,route.slice(6));
        res.setHeader('Content-Disposition','attachment');
        return send(res,bytes,'application/octet-stream');
      }
      const upload=route.startsWith('files/') && method==='PUT';
      const solve=route==='model' && method==='POST';
      const write=route==='records' && method==='PUT';
      check(upload || write || solve,404,'接口不存在。');
      if (upload) limit(db,'upload:'+id,40,3600000);
      if (solve) check(atlas.canModel(user),403,'账号未启用模型服务。');
      const data=await body(req,upload?fileLimit:solve?24000000:162000,upload);
      check(auth.current(req)?.id===id,401,'请重新登录。');
      if (upload) return send(res,atlas.file(id,route.slice(6),data));
      if (write) return send(res,atlas.save(id,data));
      return send(res,await atlas.solve(user,data));
    }
    check(method==='GET',404,'页面不存在。');
    let asset;
    if (['/','/studio','/studio.html'].includes(path)) {
      if (!auth.current(req)) {
        res.writeHead(303,{Location:'/account'});
        return res.end();
      }
      asset='../public/studio.html';
    } else if (['/account','/account.js','/account.css'].includes(path)) {
      asset='./web'+(path==='/account'?'/account.html':path);
    } else if (path==='/favicon.svg' || /^\/atlas\/(?:[\w-]+\/)*[\w.-]+$/.test(path)) {
      asset='../public'+path;
    }
    check(asset && Object.hasOwn(types,extname(asset)),404,'页面不存在。');
    const data=await readFile(new URL(asset,import.meta.url));
    send(res,data,types[extname(asset)]);
  }
  const server=createServer({requestTimeout:60000,headersTimeout:15000},(req,res)=>{
    res.setHeader('Cache-Control','no-store, private');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
    serve(req,res).catch(err=>{
      if (res.headersSent) return res.destroy();
      res.statusCode=err instanceof ApiError?err.status:err.code==='ENOENT'?404:500;
      if (res.statusCode===500) console.error('请求处理失败',err.code || err.name);
      send(res,{error:err instanceof ApiError?err.message:res.statusCode===404?'页面不存在。':'服务异常，请稍后重试。'});
    });
  });
  return server;
}
