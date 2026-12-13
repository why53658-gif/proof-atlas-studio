export const service={hosted:false,authenticated:false,modelConfigured:false};
export const canModel=()=>service.authenticated&&service.modelConfigured;
let db;
async function local(){if(!db)db=await new Promise((res,rej)=>{const r=indexedDB.open('proof-atlas-v1',1);r.onupgradeneeded=()=>{r.result.createObjectStore('records',{keyPath:'id'});r.result.createObjectStore('files',{keyPath:'id'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});return db}
async function read(table,id){const d=await local();return new Promise((res,rej)=>{const s=d.transaction(table).objectStore(table),r=id?s.get(id):s.getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function put(table,item){const d=await local();return new Promise((res,rej)=>{const tx=d.transaction(table,'readwrite');tx.objectStore(table).put(item);tx.oncomplete=res;tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||Error('本地保存失败'))})}
async function api(path,options={}){const r=await fetch('/api/atlas/'+path,options);const j=await r.json();if(!r.ok)throw Error(j.error||'请求失败，请重试。');return j}
export async function init(){
  if(!document.documentElement.hasAttribute('data-standalone')){const status=await api('status');Object.assign(service,status);if(!service.hosted)throw Error('服务状态不可用，请刷新重试。');}
  return service.hosted?(service.authenticated?api('records'):[]):read('records');
}
export async function persist(q){
  if(service.hosted){const x=await api('records',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(q)});return {...q,revision:x.revision};}
  await put('records',q);return q;
}
export async function saveFile(id,file,sections){
  if(service.hosted)await api('files/'+id,{method:'PUT',body:file});
  await put('files',{id,file,sections});
}
export async function getFile(q,extract){
  let v=await read('files',q.fileId);
  if(!v&&service.hosted){
    const r=await fetch('/api/atlas/files/'+q.fileId);if(!r.ok)throw Error('原始文件读取失败。');
    const file=new File([await r.blob()],q.source),data=await extract(file);v={id:q.fileId,file,sections:data.sections};await put('files',v);
  }return v;
}
export async function modelCall(task,text,images=[]){
  if(!canModel())throw Error('请先在「解题服务」连接模型。');
  if(images.length>14)throw Error('本题引用超过 14 张图，请在校对时拆分或缩小题面范围。');
  return api('model',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task,text,images})});
}

