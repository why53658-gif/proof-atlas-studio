import {createReadStream} from 'node:fs';
import {stat} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,sep,extname,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const folder=dirname(fileURLToPath(import.meta.url));
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
  try{
    const name=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname).replace(/^\/+/,'')||'index.html';
    const entry=resolve(folder,name);
    if(!entry.startsWith(folder+sep)||!['index.html','favicon.svg'].includes(name)&&!name.startsWith('atlas/'))throw Error();
    const info=await stat(entry);
    if(!info.isFile())throw Error();
    res.writeHead(200,{'Content-Type':types[extname(entry)]||'application/octet-stream','Content-Length':info.size,'X-Content-Type-Options':'nosniff'});
    createReadStream(entry).on('error',()=>res.destroy()).pipe(res);
  }catch{res.writeHead(404).end('Not found');}
});
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'端口 8765 已占用，可能已运行。':'本地站点启动失败。');process.exitCode=1;});
server.listen(8765,'127.0.0.1',()=>console.log('几何手札 http://127.0.0.1:8765/'));

