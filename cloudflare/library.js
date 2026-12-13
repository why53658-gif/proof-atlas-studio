import {body,check,digest,limit} from './security.js';
import {current} from './auth.js';
import {askModel} from '../public/atlas/solver.js';

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const MB=1024*1024;

// Keep each encoded row below D1's row and parameter limits. Only complete
// sets are readable. The hash reservation makes partial uploads safe to retry.
const chunkSize=768*1024;
async function putChunks(db,owner,id,blob){
  for(let offset=0;offset<blob.size;offset+=chunkSize){
    const part=new Uint8Array(await blob.slice(offset,offset+chunkSize).arrayBuffer());
    await db.prepare('INSERT OR IGNORE INTO file_chunks VALUES(?,?,?,?)')
      .bind(owner,id,offset/chunkSize,part.toBase64()).run();
  }
}
async function getChunks(db,owner,id){
  const info=await db.prepare(`SELECT size,(SELECT count(*) FROM file_chunks
    WHERE owner=? AND id=?) AS parts FROM files WHERE owner=? AND id=?`).bind(owner,id,owner,id).first();
  if(!info||info.parts!==Math.ceil(info.size/chunkSize))return null;
  let index=0;
  return {body:new ReadableStream({
    async pull(controller){
      const row=await db.prepare('SELECT data FROM file_chunks WHERE owner=? AND id=? AND part=?')
        .bind(owner,id,index++).first();
      controller.enqueue(Uint8Array.fromBase64(row.data));
      if(index===info.parts)controller.close();
    }
  })};
}

async function storeFile(req,env,owner,id){
  const key=owner+'/'+id;
  if(req.method==='GET'){
    const object=(await env.BUCKET?.get(key))||await getChunks(env.DB,owner,id);
    check(object,404,'未找到原件。');
    return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Disposition':'attachment'}});
  }
  check(req.method==='PUT',405,'不支持此方法。');
  await limit(env.DB,'upload:'+owner,40,3600000);
  const content=await body(req,25*MB,true);
  check(content.size,400,'文件为空。');
  check((await current(req,env.DB))?.id===owner,401,'请重新登录。');
  const hash=await digest(await content.arrayBuffer());
  // Reserve space before the upload. Retrying identical bytes reuses the reservation.
  const [,entry]=await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO files SELECT ?,?,?,?
      WHERE (SELECT coalesce(sum(size),0) FROM files WHERE owner=?)+?<=?`)
      .bind(owner,id,content.size,hash,owner,content.size,250*MB),
    env.DB.prepare('SELECT hash FROM files WHERE owner=? AND id=?').bind(owner,id)
  ]);
  check(entry.results.length,413,'原件总容量已达到 250 MB。');
  check(entry.results[0].hash===hash,409,'原件编号已使用，请重新导入。');
  if(env.BUCKET)await env.BUCKET.put(key,content,{sha256:hash});
  else await putChunks(env.DB,owner,id,content);
  return Response.json({ok:true});
}

async function save(db,owner,q){
  const {id,revision=0,fileId}=q;
  check(typeof id==='string'&&/^[\w-]{1,96}$/.test(id)&&Number.isSafeInteger(revision)&&revision>=0&&
    typeof q.statement==='string'&&Array.isArray(q.steps)&&q.steps.every(s=>s&&typeof s.title==='string'&&typeof s.body==='string'),
    400,'题目格式无效。');
  if(fileId!=null)check(typeof fileId==='string'&&uuid.test(fileId)&&
    await db.prepare('SELECT 1 FROM files WHERE owner=? AND id=?').bind(owner,fileId).first(),400,'请先上传原件。');
  const text=JSON.stringify({...q,owner:undefined,revision:undefined});
  const bytes=new TextEncoder().encode(text).length;
  check(bytes<=160000,413,'单题内容过大。');
  const room='(SELECT coalesce(sum(length(cast(body AS blob))),0) FROM records WHERE owner=? AND id<>?)+?<=16777216';
  const result=revision===0?
    await db.prepare('INSERT OR IGNORE INTO records SELECT ?,?,1,? WHERE '+room)
      .bind(owner,id,text,owner,id,bytes).run():
    await db.prepare('UPDATE records SET revision=revision+1,body=? WHERE owner=? AND id=? AND revision=? AND '+room)
      .bind(text,owner,id,revision,owner,id,bytes).run();
  check(result.meta.changes===1,409,'题目版本冲突或容量已满。请先复制编辑文字，再刷新核对。');
  return Response.json({revision:revision+1});
}

export async function library(req,env,path,user){
  const db=env.DB;
  const model=!!(user&&env.OPENAI_API_KEY&&env.MODEL_USERS?.toLowerCase().split(',').map(s=>s.trim()).includes(user.email));
  if(path==='status'&&req.method==='GET')return Response.json({hosted:true,independent:true,
    authenticated:!!user,account:user||null,modelConfigured:model});
  check(user&&req.headers.get('X-Atlas-Account')===user.id,401,'请重新登录。');
  const owner=user.id;
  if(path==='version'&&req.method==='GET')
    return Response.json(await db.prepare('SELECT coalesce(sum(revision),0) version FROM records WHERE owner=?').bind(owner).first());
  if(path==='records'&&req.method==='GET'){
    const {results}=await db.prepare('SELECT revision,body FROM records WHERE owner=? ORDER BY id').bind(owner).all();
    return Response.json(results.map(r=>({...JSON.parse(r.body),revision:r.revision})));
  }
  if(path.startsWith('files/')&&uuid.test(path.slice(6)))return storeFile(req,env,owner,path.slice(6));
  if(path==='records'&&req.method==='PUT'){
    const q=await body(req,162000);
    check((await current(req,db))?.id===owner,401,'请重新登录。');
    return save(db,owner,q);
  }
  if(path==='model'&&req.method==='POST'){
    check(model,403,'此账号未启用模型服务。');
    await limit(db,'model:'+owner,20,3600000);
    const {task,text,images=[]}=await body(req,24000000);
    check(['solve','read'].includes(task)&&typeof text==='string'&&text.length<=110000&&Array.isArray(images)&&images.length<=14&&
      images.every(s=>typeof s==='string'&&s.length<=4000000&&/^data:image\/(png|jpeg|webp);base64,/.test(s)),400,'请求内容无效。');
    try{return Response.json(await askModel({key:env.OPENAI_API_KEY,model:env.OPENAI_MODEL,task,text,images}));}
    catch{throw Response.json({error:'模型处理失败。'},{status:502});}
  }
  throw Response.json({error:'接口不存在。'},{status:404});
}
