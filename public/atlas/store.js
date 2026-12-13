export const service={hosted:false,authenticated:false,modelConfigured:false};
export const canModel=()=>service.authenticated&&service.modelConfigured;
let db;
async function local(){if(!db)db=await new Promise((res,rej)=>{const r=indexedDB.open('proof-atlas-v1',1);r.onupgradeneeded=()=>{r.result.createObjectStore('records',{keyPath:'id'});r.result.createObjectStore('files',{keyPath:'id'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});return db}
async function read(table,id){const d=await local();return new Promise((res,rej)=>{const s=d.transaction(table).objectStore(table),r=id?s.get(id):s.getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function put(table,item){const d=await local();return new Promise((res,rej)=>{const tx=d.transaction(table,'readwrite');tx.objectStore(table).put(item);tx.oncomplete=res;tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error||Error('本地保存失败'))})}
async function request(path,options={}) {
  const headers = new Headers(options.headers);
  if(service.account) headers.set('X-Atlas-Account',service.account.id);
  const response=await fetch('/api/atlas/'+path,{...options,headers});
  if(response.status===401 && service.independent) {
    location.replace('/studio');
    throw Error('登录状态已改变，请重新登录。');
  }
  return response;
}
async function api(path,options={}) {
  const response=await request(path,options);
  const result=await response.json();
  if(!response.ok) throw Error(result.error||'请求失败，请重试。');
  return result;
}
export async function init() {
  if(document.documentElement.hasAttribute('data-standalone')) return read('records');
  const status=await api('status');
  Object.assign(service,status);
  if(!service.hosted) throw Error('服务状态不可用，请刷新重试。');
  if(service.independent && !service.authenticated) {
    location.replace('/account');
    throw Error('请登录。');
  }
  return service.authenticated?api('records'):[];
}
export async function changes(version) {
  if((await api('version')).version===version) return [];
  return api('records');
}
export async function logout() {
  const response=await fetch('/api/auth/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  if(!response.ok) throw Error('退出失败，请重试。');
  if ('BroadcastChannel' in window) new BroadcastChannel('atlas-account').postMessage('change');
  location.replace('/account');
}
export async function persist(q){
  if(service.hosted){const x=await api('records',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(q)});return {...q,revision:x.revision};}
  await put('records',q);return q;
}
export async function saveFile(id,file,sections){
  if(service.hosted)await api('files/'+id,{method:'PUT',body:file});
  else await put('files',{id,file,sections});
}
export async function getFile(q,extract){
  let v=service.hosted?null:await read('files',q.fileId);
  if(!v&&service.hosted){
    const r=await request('files/'+q.fileId);if(!r.ok)throw Error('原始文件读取失败。');
    const file=new File([await r.blob()],q.source),data=await extract(file);v={id:q.fileId,file,sections:data.sections};
  }return v;
}
export async function modelCallStream(task,text,images=[],onEvent){
  if(!canModel())throw Error('请先在「解题服务」连接模型。');
  if(images.length>14)throw Error('本题引用超过 14 张图，请在校对时拆分或缩小题面范围。');
  const response=await request('model/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task,text,images})});
  if(!response.ok){let message='请求失败，请重试。';try{const data=await response.json();if(data&&data.error)message=data.error;}catch{}throw Error(message);}
  const reader=response.body.getReader();const decoder=new TextDecoder();
  let buffer='',reasoning='',content='',billing=null;
  const handle=line=>{if(!line.startsWith('data:'))return;const body=line.slice(5).trim();if(!body||body==='[DONE]')return;let ev;try{ev=JSON.parse(body)}catch{return}if(ev.atlas_billing){billing=ev.atlas_billing;return;}const delta=(ev.choices&&ev.choices[0]&&ev.choices[0].delta)||{};if(delta.reasoning_content){reasoning+=delta.reasoning_content;onEvent&&onEvent({reasoning:delta.reasoning_content})}if(delta.content){content+=delta.content;onEvent&&onEvent({content:delta.content})}};
  for(;;){const step=await reader.read();if(step.done)break;buffer+=decoder.decode(step.value,{stream:true});let cut;while((cut=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,cut).trim();buffer=buffer.slice(cut+1);handle(line)}}
  buffer+=decoder.decode();if(buffer.trim())handle(buffer.trim());
  return {reasoning,content,billing};
}

export async function modelCall(task,text,images=[]){
  if(!canModel())throw Error('请先在「解题服务」连接模型。');
  if(images.length>14)throw Error('本题引用超过 14 张图，请在校对时拆分或缩小题面范围。');
  return api('model',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task,text,images})});
}

