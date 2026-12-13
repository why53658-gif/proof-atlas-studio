import {env} from 'cloudflare:workers';
import {askModel} from '../../../../public/atlas/solver.js';

export const dynamic = 'force-dynamic';
type Bindings={DB:D1Database,BUCKET:R2Bucket,OPENAI_API_KEY?:string,OPENAI_MODEL?:string};
const bindings=env as unknown as Bindings;
const reply=(x:unknown,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'private, no-store'}});
async function handle(req:Request) {
  const user=req.headers.get('oai-authenticated-user-id');
  const url=new URL(req.url), tail=url.pathname.split('/api/atlas/')[1]||'';
  if(tail==='status')return reply({hosted:true,authenticated:!!user,modelConfigured:!!bindings.OPENAI_API_KEY});
  if(!user)return reply({error:'请先使用本人的 ChatGPT 账户登录站点。'},401);
  if(req.method!=='GET'&&req.headers.get('origin')&&req.headers.get('origin')!==url.origin)return reply({error:'请求来源无效。'},403);
  try{
    if(tail==='records'&&req.method==='GET'){
      const {results}=await bindings.DB.prepare('SELECT id, revision, body FROM records WHERE owner=? ORDER BY id').bind(user).all<{id:string,revision:number,body:string}>();
      return reply(results.map(r=>({...JSON.parse(r.body),revision:r.revision})));
    }
    if(tail==='records'&&req.method==='PUT'){
      const q=await req.json() as Record<string,any>, id=q.id, prev=q.revision||0;
      if(typeof id!=='string'||!/^[\w-]{1,96}$/.test(id)||!Number.isSafeInteger(prev)||prev<0||typeof q.statement!=='string'||!Array.isArray(q.steps))return reply({error:'题目格式无效。'},400);
      const body=JSON.stringify({...q,revision:undefined});
      if(new TextEncoder().encode(body).length>160000)return reply({error:'单题内容超过保存上限，请拆分题目。'},413);
      const write=prev===0?bindings.DB.prepare('INSERT OR IGNORE INTO records(owner,id,revision,body) VALUES(?,?,1,?)').bind(user,id,body):bindings.DB.prepare('UPDATE records SET revision=revision+1,body=? WHERE owner=? AND id=? AND revision=?').bind(body,user,id,prev);
      const result=await write.run();
      if(result.meta.changes!==1)return reply({error:'此题已在另一窗口修改。请保留当前编辑文字，刷新后合并。'},409);
      return reply({revision:prev+1});
    }
    if(tail.startsWith('files/')){
      const id=tail.slice(6);
      if(!/^[a-f\d-]{36}$/i.test(id))return reply({error:'文件编号无效。'},400);
      const objectKey=encodeURIComponent(user)+'/'+id;
      if(req.method==='PUT'){
        const file=await req.arrayBuffer();
        if(!file.byteLength||file.byteLength>25*1024*1024)return reply({error:'单个文件支持 25 MB 以内。'},413);
        await bindings.BUCKET.put(objectKey,file);return reply({ok:true});
      }
      if(req.method==='GET'){
        const object=await bindings.BUCKET.get(objectKey);
        return object?new Response(object.body,{headers:{'content-type':'application/octet-stream','cache-control':'private,no-store','x-content-type-options':'nosniff'}}):reply({error:'未找到原始文件。'},404);
      }
    }
    if(tail==='model'&&req.method==='POST'){
      if(!bindings.OPENAI_API_KEY)return reply({error:'需在解题服务中连接模型。'},503);
      const {task,text,images=[]}=await req.json() as {task:string,text:string,images:string[]};
      if(!['read','solve'].includes(task)||typeof text!=='string'||text.length>110000||!Array.isArray(images)||images.length>14||images.some(i=>typeof i!=='string'||i.length>4000000||!/^data:image\/(png|jpeg|webp);base64,/.test(i)))return reply({error:'题目或图像超出单次处理范围。'},400);
      const result=await askModel({key:bindings.OPENAI_API_KEY,model:bindings.OPENAI_MODEL,task,text,images});
      return reply(result);
    }
    return reply({error:'未找到接口。'},404);
  }catch(e){return reply({error:tail==='model'&&e instanceof Error?e.message:'读取或保存失败，请重试。'},502)}
}
export {handle as GET, handle as POST, handle as PUT};

