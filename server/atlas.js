import {atomic} from './database.js';
import {check,limit,ApiError} from './security.js';
import {askModel} from '../public/atlas/solver.js';

const fileId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const MB = 1024*1024;
export const fileLimit = 25*MB;
export function library({db, modelKey, model, modelUsers=[]}) {
  const canModel = user => Boolean(modelKey && modelUsers.includes(user.email));
  function records(owner) {
    return db.prepare('SELECT revision,body FROM records WHERE owner=? ORDER BY id').all(owner)
      .map(row => ({...JSON.parse(row.body),revision:row.revision}));
  }
  function version(owner) {
    return db.prepare('SELECT coalesce(sum(revision),0) AS version FROM records WHERE owner=?').get(owner);
  }
  function save(owner, q) {
    const {id,revision=0,fileId:source} = q;
    check(typeof id==='string' && /^[\w-]{1,96}$/.test(id) &&
      Number.isSafeInteger(revision) && revision>=0 && typeof q.statement==='string' &&
      Array.isArray(q.steps) && q.steps.every(step=>step && typeof step.body==='string' && typeof step.title==='string'),
      400,'题目格式无效。');
    if (source!=null) check(typeof source==='string' && fileId.test(source) &&
      db.prepare('SELECT 1 FROM files WHERE owner=? AND id=?').get(owner,source),400,'请先上传原件。');
    const body = JSON.stringify({...q,owner:undefined,revision:undefined});
    check(Buffer.byteLength(body)<=160000,413,'请将题目拆分后保存。');
    return atomic(db,() => {
      const used = db.prepare('SELECT coalesce(sum(length(cast(body AS blob))),0) n FROM records WHERE owner=? AND id<>?').get(owner,id);
      check(used.n+Buffer.byteLength(body)<=16*MB,413,'题库文本容量已满。');
      const result = revision===0 ?
        db.prepare('INSERT OR IGNORE INTO records VALUES(?,?,1,?)').run(owner,id,body) :
        db.prepare('UPDATE records SET revision=revision+1,body=? WHERE owner=? AND id=? AND revision=?')
          .run(body,owner,id,revision);
      check(result.changes===1,409,'另一台设备已修改此题。请先复制当前编辑文字，再刷新合并。');
      return {revision:revision+1};
    });
  }
  function file(owner,id,bytes) {
    check(fileId.test(id),400,'文件编号无效。');
    if (!bytes) {
      const row = db.prepare('SELECT content FROM files WHERE owner=? AND id=?').get(owner,id);
      check(row,404,'未找到原件。');
      return Buffer.from(row.content);
    }
    check(bytes.length>0 && bytes.length<=fileLimit,413,'每个文件需在 25 MB 以内且不能为空。');
    return atomic(db,() => {
      const existing = db.prepare('SELECT content FROM files WHERE owner=? AND id=?').get(owner,id);
      if (existing) {
        check(bytes.equals(existing.content),409,'原件编号已使用，请重新导入。');
        return {ok:true};
      }
      const used = db.prepare('SELECT coalesce(sum(length(content)),0) n FROM files WHERE owner=?').get(owner);
      check(used.n+bytes.length<=250*MB,413,'原件总容量已达到 250 MB。');
      db.prepare('INSERT INTO files VALUES(?,?,?)').run(owner,id,bytes);
      return {ok:true};
    });
  }
  async function solve(user,{task,text,images=[]}) {
    check(canModel(user),403,'账号未启用模型服务。');
    check(['read','solve'].includes(task) && typeof text==='string' && text.length<=110000 &&
      Array.isArray(images) && images.length<=14 && images.every(s=>typeof s==='string' && s.length<=4000000 &&
      /^data:image\/(png|jpeg|webp);base64,/.test(s)),400,'模型请求格式不正确。');
    limit(db,'model:'+user.id,20,3600000);
    try { return await askModel({key:modelKey,model,task,text,images}); }
    catch { throw new ApiError(502,'模型处理失败，请稍后再试。'); }
  }
  return {records,save,file,version,canModel,solve};
}
