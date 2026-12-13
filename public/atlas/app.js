import {topics,examples} from './examples.js';
import {icon,disciplineArt,theoremDiagram} from './art.js';
import {init,changes,logout,persist,saveFile,getFile,modelCall,modelCallStream,service,canModel} from './store.js';
import {extractFile,splitSections,exportDocx} from './documents.js';
import {imagesToPdf,isImageFile} from './images.js';
import {knownSolution,parseStructured} from './solver.js';
import {formulaParts} from './formulas.js';
import {previousExampleStatement,updateSavedExampleFormatting} from './example-formatting.js';

const $=s=>document.querySelector(s), h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const btn=(text,act,cls='btn',ico='',data='')=>'<button type="button" class="'+cls+'" data-act="'+act+'" '+data+'>'+(ico?icon(ico,17):'')+text+'</button>';
const idAttr=id=>'data-id="'+h(id)+'"', areaList=['平面几何','代数','数论','组合'],labels={home:'学习工作台',library:'我的题库',topics:'专题练习',review:'复习清单',import:'导入文档',question:'题目详情',practice:'专题自测'};
const modelName=t=>topics.find(v=>v.id===t)?.name||t||'未分类';
let items=examples.map(e=>({...e,complete:true,source:'精选例题',practice:'未练习'})), filterArea='',filterTopic='',query='',currentPage=1,busy=false,converting=false,batch=null,practice=null,readError='',statusTimer;
const all=()=>[...items].sort((a,b)=>(b.created||0)-(a.created||0)), find=id=>items.find(x=>x.id===id);
const replace=q=>{const i=items.findIndex(x=>x.id===q.id);if(i<0)items.push(q);else items[i]=q};
const toast=t=>{const n=$('#notice');n.textContent=t;n.classList.add('show');clearTimeout(statusTimer);statusTimer=setTimeout(()=>n.classList.remove('show'),4200)};
const nav=(page,id='')=>{const next='#'+page+(id?'/'+encodeURIComponent(id):'');if(location.hash===next)render();else location.hash=next;};
const route=()=>{const [page,id='']=(location.hash.slice(1)||'home').split('/');try{return [Object.hasOwn(labels,page)?page:'home',decodeURIComponent(id)]}catch{return ['home','']}};
let saving=0,refreshing=false,checkedAt=0;
function syncLabel(text){
  const label=$('#syncLabel');
  if(label)label.textContent=text;
}
const save=async q=>{
  saving++;
  syncLabel('保存中');
  try {
    const saved=await persist(q);
    replace(saved);
    syncLabel('已保存');
    return saved;
  } catch(err){
    syncLabel('保存失败');
    throw err;
  } finally {saving--;}
};
function canRefresh(){
  return !busy&&!saving&&route()[0]!=='practice'&&!(batch&&route()[0]==='import')&&!$('#modal').open&&!document.hidden&&
    !document.activeElement?.matches('input,textarea,select');
}
async function refreshCloud(manual=false){
  if(refreshing || !service.independent)return;
  if(manual && !canRefresh())return toast('请先完成当前操作，再同步题库。');
  refreshing=true;
  try{
    const revision=readError?-1:items.reduce((sum,q)=>sum+(q.revision||0),0);
    const updates=await changes(revision);
    if(!canRefresh())return;
    let changed=false;
    const formatted=await Promise.all(updates.map(updateSavedExampleFormatting));
    if(!canRefresh())return;
    for(const q of formatted){
      if((find(q.id)?.revision||0)<q.revision){replace(q);changed=true;}
    }
    if(changed||readError){readError='';render();}
    checkedAt=Date.now();
    syncLabel('已同步');
    if(manual)toast(changed?'已载入云端更改。':'题库已是最新。');
  }catch(err){
    syncLabel('同步失败');
    if(manual)toast(err.message);
  }finally{refreshing=false;}
}
function account(){
  const last=checkedAt?new Date(checkedAt).toLocaleTimeString('zh-CN'):'尚未完成';
  modal('我的账号','<div class="dialogBody"><p class="accountEmail">'+h(service.account.email)+'</p><p>上次检查云端更新 · '+h(last)+'</p><p>题库、复习记录和原件仅在此账号下可见。原件总容量为 250 MB。</p><div class="dialogActions">'+btn('退出登录','logout')+btn('立即同步','sync','btn primary')+'</div></div>');
}

function math(value){
  return formulaParts(value).map(part=>{
    if(part.type==='text')return h(part.value.replace(/\\\$/g,'$')).replace(/\r?\n/g,'<br>');
    if(window.katex){
      try{
        return katex.renderToString(part.value,{displayMode:part.display,throwOnError:true,trust:false,output:'htmlAndMathml'});
      }catch{}
    }
    return h(part.original).replace(/\r?\n/g,'<br>');
  }).join('');
}
function modal(title,body){const d=$('#modal');if(d.open)d.close();d.innerHTML='<div class="dialogTop"><h2>'+h(title)+'</h2>'+btn('','close','iconBtn','close','aria-label="关闭"')+'</div>'+body;d.showModal();}
function download(blob,name){const a=document.createElement('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name.replace(/[\\/:*?"<>|]/g,'-');a.click();setTimeout(()=>URL.revokeObjectURL(u),3000)}
const dateLabel=t=>new Intl.DateTimeFormat('zh-CN',{month:'short',day:'numeric'}).format(t);
function chrome(page){
  const group=page==='question'?'library':page==='practice'?'topics':page;
  const menu=(k,i)=>btn(h(labels[k]),'nav','navItem '+(group===k?'active':''),i,idAttr(k)+(group===k?' aria-current="page"':''));
  $('#sidebar').innerHTML='<div class="brand"><div class="brandMark">'+icon('brand',32)+'</div><div><strong>几何手札</strong><small>PROOF ATLAS</small></div></div><nav aria-label="主导航"><div class="navCap">工作空间</div>'+menu('home','home')+menu('library','library')+menu('topics','topics')+menu('review','review')+'<div class="navCap second">文档与工具</div>'+menu('import','upload')+btn('解题服务','settings','navItem','settings')+'</nav><div class="sideFoot"><div class="sideSeal">'+icon('book',19)+'</div><div><b>个人研习空间</b><small>'+(service.hosted?'私有题库':'本机题库')+'</small></div></div>';
  $('#topbar').innerHTML='<div class="crumb">'+btn('','menu','mobileMenu iconBtn','menu','aria-label="打开导航"')+icon('grid',16)+'<span>我的工作区</span><i>/</i><b>'+labels[page]+'</b></div><div class="headRight">'+btn('搜索题目','searchAll','searchPill','search')+(service.coins?'<a class="accountBtn coins" href="/coins" title="手札币 · 去充值"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="1.4"/><text x="8" y="10.7" text-anchor="middle" font-size="6.6" font-weight="700" fill="currentColor" font-family="ui-sans-serif,system-ui,sans-serif">sz</text></svg><b class="coinNum">'+service.coins.total+'</b><span class="coinGo">充值</span></a>':'')+(service.admin?'<a class="accountBtn" href="/admin">后台管理</a>':'')+(service.independent?'<button class="accountBtn" data-act="account" aria-label="我的账号"><span id="syncLabel">'+(readError?'同步失败':'我的账号')+'</span>'+icon('person',17)+'</button>':'<span class="avatar" aria-label="个人工作区">'+icon('person',17)+'</span>')+'</div>';
}
const sectionHead=(title,action='',act='')=>'<div class="sectionHead"><h2>'+h(title)+'</h2>'+(action?btn(action,'go-'+act,'linkBtn','',''):'')+'</div>';
const pageHead=(title,sub,actions='')=>'<div class="pageHead"><div><h1>'+h(title)+'</h1><p>'+h(sub)+'</p></div>'+actions+'</div>';
const empty=(text,sub='')=>'<div class="empty">'+icon('book',30)+'<h3>'+h(text)+'</h3><p>'+h(sub)+'</p></div>';
const metric=x=>'<span class="diff '+(x==='挑战'?'hard':x==='入门'?'easy':'mid')+'"><i></i><i></i><i></i>'+h(x)+'</span>';
function cards(){return '<div class="areaGrid">'+areaList.map((a,i)=>'<button class="areaCard theme'+i+'" data-act="area" '+idAttr(a)+'><span class="artBox">'+disciplineArt(i)+'</span><span><b>'+a+'</b><small>'+items.filter(q=>q.area===a).length+' 道题目</small></span>'+icon('chev',15)+'</button>').join('')+'</div>'}
function table(rows,home=false){
  if(!rows.length)return empty('没有符合条件的题目','可以调整筛选条件，或导入新的竞赛题。');
  return '<div class="tableWrap"><table><thead><tr><th>题目名称</th><th>所属专题</th><th>难度</th><th>练习状态</th><th><span class="sr">操作</span></th></tr></thead><tbody>'+rows.map(q=>{const j=Math.max(0,areaList.indexOf(q.area));return '<tr><td><button class="qTitle" data-act="open" '+idAttr(q.id)+'><span class="rowIcon theme'+j+'">'+icon(['brand','target','grid','layers'][j],18)+'</span><span>'+math(q.title)+'</span></button></td><td>'+h(modelName(q.topic))+'</td><td>'+metric(q.difficulty)+'</td><td><span class="state '+(q.practice==='已掌握'?'green':q.practice==='再练习'?'warm':'')+'">'+h(!q.complete?'待完善':q.practice||'未练习')+'</span></td><td>'+btn('','bookmark','iconBtn '+(q.review?'marked':''),'review',idAttr(q.id)+' aria-label="'+(q.review?'移出复习':'加入复习')+'：'+h(q.title)+'"')+'</td></tr>'}).join('')+'</tbody></table></div>';
}
function home(){
  const last=all().filter(x=>x.created).slice(0,4);
  const base=last.length?last:[items[0],items.find(x=>x.topic==='inequality'),items.find(x=>x.topic==='number'),items.find(x=>x.topic==='inversion')].filter(Boolean);
  return pageHead('学习工作台','整理竞赛题目，研读证明，按专题练习。',btn('导入题目','go-import','btn primary','upload'))+
  '<section class="hero"><div class="heroContent"><div class="heroTag"><span></span>精选几何专题</div><h2>圆内接四边形的<br>托勒密定理</h2><p>从同弧圆周角出发，用两组相似三角形完成证明。</p>'+btn('研读证明','open','heroBtn','book',idAttr('atlas-ptolemy'))+'</div><div class="heroDiagram">'+theoremDiagram()+'<div class="figFormula">'+math(String.raw`$AC\cdot BD=AB\cdot CD+AD\cdot BC$`)+'</div></div></section>'+
  sectionHead('专题练习','全部专题','topics')+cards()+sectionHead(last.length?'最近导入':'精选题目','查看题库','library')+table(base,true);
}
function filtered(){return all().filter(q=>(!filterArea||q.area===filterArea)&&(!filterTopic||q.topic===filterTopic)&&(!query||[q.title,q.statement,q.method,modelName(q.topic)].join(' ').toLowerCase().includes(query.toLowerCase())))}
function pagination(rows){const max=Math.max(1,Math.ceil(rows.length/12));currentPage=Math.min(currentPage,max);return table(rows.slice((currentPage-1)*12,currentPage*12))+'<div class="pageFoot"><span>共 '+rows.length+' 道题</span>'+(max>1?'<div>'+btn('上一页','prev','btn tiny','',currentPage===1?'disabled':'')+' '+currentPage+' / '+max+' '+btn('下一页','next','btn tiny','',currentPage===max?'disabled':'')+'</div>':'')+'</div>'}
function library(){
 const values=[...new Set(all().filter(q=>!filterArea||q.area===filterArea).map(q=>q.topic))];return pageHead('我的题库','按学科、专题或题目关键词查找。',btn('导入题目','go-import','btn primary','upload'))+'<div class="filterBar"><label class="searchBox">'+icon('search',17)+'<input id="query" aria-label="搜索题目" placeholder="搜索题目、题面或方法" value="'+h(query)+'"></label><select id="topicFilter" aria-label="筛选专题"><option value="">所有专题</option>'+values.map(t=>'<option value="'+h(t)+'" '+(filterTopic===t?'selected':'')+'>'+h(modelName(t))+'</option>').join('')+'</select></div><div class="tabs">'+['',...areaList,...(items.some(q=>!areaList.includes(q.area))?['其他']:[])].map(a=>btn(a||'全部','filter','tab '+(filterArea===a?'chosen':''),'',idAttr(a))).join('')+'</div><div id="results">'+pagination(filtered())+'</div>';
}
function topicPage(){
 const groups=new Map();for(const q of all()){const k=q.topic||'未分类';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(q)}
 return pageHead('专题练习','选择一个专题，先独立作答，再展开分步证明。')+'<div class="tabs">'+['',...areaList].map(a=>btn(a||'全部','topicArea','tab '+(filterArea===a?'chosen':''),'',idAttr(a))).join('')+'</div><div class="topicGrid">'+[...groups].filter(([,qs])=>!filterArea||qs.some(q=>q.area===filterArea)).map(([t,qs])=>{const i=Math.max(0,areaList.indexOf(qs[0].area));return '<article class="topicCard theme'+i+'"><span class="artBox">'+disciplineArt(i)+'</span><small>'+h(qs[0].area)+' · '+qs.length+' 题</small><h3>'+h(modelName(t))+'</h3><p>'+h(topics.find(k=>k.id===t)?.description||'练习此专题内的题目并记录掌握情况。')+'</p><div>'+btn('开始练习','startTopic','btn tiny','book',idAttr(t))+btn('查看题目','topicList','linkBtn','',idAttr(t))+'</div></article>'}).join('')+'</div>';
}
function reviewPage(){
 const qs=all().filter(q=>q.review),due=qs.filter(q=>!q.nextReview||q.nextReview<=Date.now());
 return pageHead('复习清单','在题库中收藏题目，或在自测后标记「需要再练」。',btn('复习到期题（'+due.length+'）','startReview','btn primary','repeat',due.length?'':'disabled'))+(qs.length?'<div class="reviewList">'+qs.map(q=>'<article><div><small>'+h(modelName(q.topic))+'</small><h3>'+math(q.title)+'</h3><p>'+(!q.nextReview||q.nextReview<=Date.now()?'今日待复习':'下次复习 · '+dateLabel(q.nextReview))+'</p></div><div>'+btn('查看题目','open','btn tiny','book',idAttr(q.id))+btn('','bookmark','iconBtn marked','review',idAttr(q.id)+' aria-label="移出复习"')+'</div></article>').join('')+'</div>':empty('复习清单还是空的','点击题目右侧的书签，就能把它加入这里。'));
}
function proof(q){
 return '<section class="proof"><div class="sectionHead"><h2>分步解答</h2><span class="tag">'+math(q.method||'待解答')+'</span></div>'+(q.steps.length?q.steps.map((s,i)=>'<article class="step"><span>'+String(i+1).padStart(2,'0')+'</span><div><h3>'+math(s.title)+'</h3><p>'+math(s.body)+'</p></div></article>').join(''):'<p class="muted">题目已保存，可生成解答或手动填写证明。</p>')+(q.answer?'<div class="answer"><b>结论</b><p>'+math(q.answer)+'</p></div>':'')+(q.pitfall?'<div class="note"><b>易错点与复核</b><p>'+math(q.pitfall)+'</p></div>':'')+'</section>';
}
const sourceButtons=q=>q.fileId?btn('查看原件与题图','original','linkBtn','file',idAttr(q.id)):'';
function question(id){
 const q=find(id);if(!q)return empty('题目不存在','请返回题库选择一道题。');
 return '<button class="back" data-act="go-library">‹ 返回题库</button><div class="detailTop"><span class="tag">'+h(q.area)+'</span><span>'+h(modelName(q.topic))+'</span>'+metric(q.difficulty)+'</div><h1 class="detailTitle">'+math(q.title)+'</h1><div class="actionBar">'+btn('自测','single','btn primary','book',idAttr(id))+btn('编辑','edit','btn','edit',idAttr(id))+btn('导出','export','btn','download',idAttr(id))+btn(q.review?'已加入复习':'加入复习','bookmark','btn','review',idAttr(id))+(q.fileId||!q.complete?btn(q.complete?'重新生成':'生成解答','solve','btn','spark',idAttr(id)):'')+'</div><section class="paper"><small>题面 · '+h(q.source||'精选例题')+(q.number?' · 第 '+h(q.number)+' 题':'')+'</small><p>'+math(q.statement)+'</p>'+(q.diagram==='ptolemy'?'<div class="paperFig">'+theoremDiagram(true)+'</div>':'')+sourceButtons(q)+'</section>'+(!q.complete?'<p class="callout">'+h(q.issue||'此题的完整解答待补充。')+(canModel()&&q.fileId?btn('识别题图补全题面','ocr','linkBtn','eye',idAttr(q.id)):'')+'</p>':'')+proof(q);
}
function startPractice(qs){if(!qs.length)return toast('此专题还没有题目。');practice={ids:qs.map(q=>q.id),i:0,revealed:false,mastered:0};nav('practice')}
function practiceView(){
 if(!practice)return pageHead('专题自测','选择一组题目开始练习。')+btn('选择专题','go-topics','btn primary','topics');
 if(practice.i>=practice.ids.length)return pageHead('本轮练习完成','共完成 '+practice.ids.length+' 道题，其中 '+practice.mastered+' 道标记为已掌握。')+'<div class="actionBar">'+btn('查看复习清单','go-review','btn primary','review')+btn('选择其他专题','go-topics','btn','topics')+'</div>';
 const q=find(practice.ids[practice.i]);return pageHead('专题自测','第 '+(practice.i+1)+' / '+practice.ids.length+' 题 · '+modelName(q.topic))+'<div class="practiceProgress"><i style="width:'+((practice.i+1)/practice.ids.length*100)+'%"></i></div><section class="paper"><h2>'+math(q.title)+'</h2><p>'+math(q.statement)+'</p>'+(q.diagram==='ptolemy'?'<div class="paperFig">'+theoremDiagram(true)+'</div>':'')+sourceButtons(q)+'</section>'+(!practice.revealed?btn('查看分步解答','reveal','btn primary','eye'):proof(q)+'<div class="actionBar">'+btn('需要再练','rateAgain','btn','repeat')+btn('已掌握','rateDone','btn primary','check')+'</div>');
}
function importPage(){
 if(batch)return batchView();
 return pageHead('导入题目','导入 PDF、Word 竞赛题或题目截图，核对题号与图文后逐题生成解答。')+'<section class="importPanel"><div class="dropZone" id="drop">'+icon('upload',34)+'<h2>将试题文档或题目截图拖到这里</h2><p>支持 PDF、Word（.docx）与图片（PNG/JPG/WebP），单份最大 25 MB；多张截图按页合成一份 PDF，原件照常保留</p><label class="btn primary filePick">选择文件<input id="file" type="file" accept=".pdf,.docx,image/png,image/jpeg,image/webp,image/bmp" multiple></label></div><label class="checkLine"><input type="checkbox" id="vision" '+(canModel()?'checked':'disabled')+'> 使用模型识别扫描页、公式与题图</label><p class="muted">图文识别会将相关页面提交给当前解题服务。没有连接模型时，也能导入图片，在校对页补录题面后保存。</p></section><div class="importSteps"><div><b>1　读取文档</b><p>提取题面，保留原件。</p></div><div><b>2　校对拆题</b><p>检查小问、公式与图形。</p></div><div><b>3　生成解答</b><p>逐题保存，按专题归档。</p></div></div>'+(!canModel()?'<div class="callout">题库例题可直接研读。新题的通用求解和扫描识别需要连接模型。 '+btn('解题服务','settings','linkBtn')+'</div>':'');
}
function batchView(){const b=batch;if(b.phase==='reading'||b.phase==='saving')return pageHead('导入题目',b.file.name)+'<div class="progressBox"><span class="spinner"></span><b id="progress">'+h(b.progress)+'</b></div>';
 return pageHead('校对拆题',b.file.name+' · '+b.drafts.length+' 道题')+'<div class="actionBar">'+btn('保存并生成解答','commit','btn primary','spark')+btn('仅保存题目','saveOnly','btn','library')+btn('重新选择文件','cancelImport','linkBtn')+'</div><p class="muted">保留小问在同一题内。需要拆题时，把光标放在下一题开头再点「从光标拆分」。</p><div class="drafts">'+b.drafts.map((d,i)=>'<article><div class="sectionHead"><b>第 '+h(d.number)+' 题</b>'+btn('查看题图','draftImage','linkBtn','eye',idAttr(i))+'</div><textarea class="draftText" data-i="'+i+'" aria-label="第 '+h(d.number)+' 题题面">'+h(d.statement)+'</textarea><div class="actionBar">'+btn('从光标拆分','split','btn tiny','',idAttr(i))+(i?btn('并入上一题','merge','btn tiny','',idAttr(i)):'')+'</div></article>').join('')+'</div>';
}
function render(){const [p,id]=route();document.body.classList.remove('showNav');chrome(p);const m=$('#main');m.innerHTML=(readError?'<div class="callout">'+h(readError)+'</div>':'')+(p==='home'?home():p==='library'?library():p==='topics'?topicPage():p==='review'?reviewPage():p==='question'?question(id):p==='practice'?practiceView():importPage());document.title=labels[p]+' · 几何手札';}
async function imagesFor(q){if(!q.fileId)return [];const d=await getFile(q,extractFile);if(!d)throw Error('未找到原始文档。');return (q.refs||[]).flatMap(i=>d.sections[i]?.images||[])}
function guess(s){if(/三角形|四边形|反演|外接圆|内切圆|∠|直线|平行|垂直/.test(s))return '平面几何';if(/整除|同余|素数|质数|最大公因数/.test(s))return '数论';if(/染色|抽屉|方案|排列|选取/.test(s))return '组合';if(/方程|不等式|函数|多项式|数列/.test(s))return '代数';return '其他'}
function thinkPanel(){
 let panel=document.getElementById('thinkPanel');
 if(!panel){
  panel=document.createElement('section');panel.id='thinkPanel';panel.className='thinkPanel';
  panel.innerHTML='<header><b>思考过程</b><span id="thinkState">生成中…</span></header><pre id="thinkText"></pre>';
  document.body.appendChild(panel);
 }
 return panel;
}
function thinkAppend(panel,event){
 const box=panel.querySelector('#thinkText');
 if(box&&event&&event.reasoning){box.textContent+=event.reasoning;box.scrollTop=box.scrollHeight;}
}
function thinkClose(panel,ok){
 if(!panel)return;
 const state=panel.querySelector('#thinkState');
 if(state)state.textContent=ok?'已完成':'已中止';
 clearTimeout(panel.closeTimer);
 panel.closeTimer=setTimeout(()=>{panel.remove()},2500);
}
async function solve(q,images){
 let result=knownSolution(q,examples,previousExampleStatement);
 let billing=null;
 if(!result){
  if(!canModel())throw Error('待连接解题服务。连接后可在题目详情中生成解答。');
  const text='只解答以下题面所指的问题。附图若为整页，其他题不在本次范围。\n'+q.statement;
  const imgs=images??await imagesFor(q);
  const panel=thinkPanel();
  let streamed;
  try{streamed=await modelCallStream('solve',text,imgs,ev=>thinkAppend(panel,ev));thinkClose(panel,true);}
  catch(err){thinkClose(panel,false);throw err;}
  result=parseStructured('solve',streamed.content);
  billing=streamed.billing||null;
 }
 const topic=result.topic||topics.find(t=>t.name===result.topicName)?.id||result.topicName||q.topic;
 const saved=save({...q,...result,title:result.title||q.title,topic,issue:result.complete?'':'部分条件或证明待核对，详见解答。'});
 if(billing){
  toast(billing.free?'本次为首次解答，免费':billing.coins?('本次消耗 '+billing.coins+' 个手札币'+(billing.short?'（余额不足，欠 '+billing.short+' 个）':'')):'本次未产生扣费');
 }
 return saved;
}
async function importFiles(files){if(busy||converting)return;const list=[...files].filter(Boolean);if(!list.length)return;
 const images=list.filter(isImageFile);
 if(images.length!==list.length){if(list.length>1)return toast('文档请一次导入一个；多张图片可以一起选中。');return startFile(list[0]);}
 converting=true;
 try{
  const bytes=await imagesToPdf(images,{onProgress:t=>toast(t)});
  const stamp=new Date().toISOString().slice(0,10),name='截图导入-'+stamp+(images.length>1?'-'+images.length+'页':'')+'.pdf';
  converting=false;await startFile(new File([bytes],name,{type:'application/pdf'}));
 }catch(e){toast(e.message)}
 finally{converting=false}}
async function startFile(file){if(!file||busy)return;const vision=$('#vision')?.checked&&canModel();busy=true;batch={phase:'reading',file,progress:file.type==='application/pdf'&&/^截图导入/.test(file.name)?'正在合成并读取图片…':'正在读取文档…'};render();
 try{const data=await extractFile(file,{onProgress:t=>{batch.progress=t;if($('#progress'))$('#progress').textContent=t},readPage:vision?(text,imgs)=>modelCall('read',text||'转录页面中全部数学题。',imgs):null});batch={...batch,...data,phase:'review',fileId:crypto.randomUUID(),drafts:splitSections(data.sections).map(d=>({...d,id:crypto.randomUUID()}))};}
 catch(e){batch=null;toast(e.message)}finally{busy=false;render()}}
async function commit(doSolve){
 if(busy||!batch)return;const b=batch;
 if(b.drafts.some(d=>!d.statement.trim()))return toast('请补全空题面，或将其合并。');
 busy=true;b.phase='saving';b.progress='正在保存原始文档…';render();let solved=0,issues=0;
 try{if(!b.fileSaved){await saveFile(b.fileId,b.file,b.sections);b.fileSaved=true;}
 for(const [i,d] of b.drafts.entries()){b.progress='正在处理第 '+(i+1)+' / '+b.drafts.length+' 题';if($('#progress'))$('#progress').textContent=b.progress;
 let q=find(d.id);if(!q)q=await save({id:d.id,title:(d.statement.split(/\n/)[0]||'导入题目').slice(0,34),area:guess(d.statement),topic:'待分类',difficulty:'未定',statement:d.statement,source:b.file.name,fileId:b.fileId,refs:d.refs,number:d.number,method:'',answer:'',steps:[],pitfall:'',practice:'未练习',complete:false,created:Date.now()-i});
 if(doSolve&&!q.complete){try{await solve(q,d.refs.flatMap(j=>b.sections[j].images));}catch(e){await save({...q,issue:e.message});}}
 if(find(d.id).complete)solved++;else issues++;}
 const count=b.drafts.length;batch=null;filterArea='';filterTopic='';query='';currentPage=1;nav('library');toast('已保存 '+count+' 道题，'+solved+' 道有完整解答'+(issues?'，'+issues+' 道待解或待核对。':'。'));
 }catch(e){b.phase='review';toast(e.message)}finally{busy=false;render();}
}
function settings(){
 const server=service.modelConfigured;
 modal('解题服务','<div class="dialogBody"><p class="serviceStatus">'+icon(server?'check':'settings',18)+(server?'站点模型已连接':service.independent?'当前账号未启用模型服务':service.hosted?'等待管理员连接模型':'纯前端版使用本地题库')+'</p><p>扫描识别与新题求解使用同一模型。几何题优先用纯几何，允许用反演。题面或证明存在缺口时会标记为待核对。</p>'+(service.hosted&&!service.authenticated?'<a class="btn primary" target="_top" href="/signin-with-chatgpt?return_to=%2Fstudio.html">登录私有站点</a>':'')+'<div class="dialogActions">'+btn('关闭','close','btn')+'</div></div>');
}
function edit(q){
 const areaOptions=[...new Set([...areaList,'其他',q.area])].map(a=>'<option'+(q.area===a?' selected':'')+'>'+h(a)+'</option>').join('');
 const difficultyOptions=[...new Set(['入门','进阶','挑战','未定',q.difficulty])].map(v=>'<option'+(q.difficulty===v?' selected':'')+'>'+h(v)+'</option>').join('');
 const topicOptions=[...new Set([...topics.map(x=>x.name),...items.map(x=>modelName(x.topic))])].map(t=>'<option value="'+h(t)+'">').join('');
 modal('编辑题目与解答','<form class="dialogBody" id="editForm" '+idAttr(q.id)+'><label>标题<input name="title" value="'+h(q.title)+'" required maxlength="120"></label><div class="fields"><label>学科<select name="area">'+areaOptions+'</select></label><label>专题<input name="topic" list="topicNames" value="'+h(modelName(q.topic))+'" required maxlength="60"><datalist id="topicNames">'+topicOptions+'</datalist></label><label>难度<select name="difficulty">'+difficultyOptions+'</select></label></div><label>题面<textarea name="statement" required>'+h(q.statement)+'</textarea></label><label>解题方法<input name="method" value="'+h(q.method)+'"></label><label>结论<textarea name="answer">'+h(q.answer)+'</textarea></label><h3>解答步骤</h3><div id="editSteps">'+q.steps.map(editStep).join('')+'</div>'+btn('添加步骤','addStep','btn tiny','plus')+'<label>易错点与复核<textarea name="pitfall">'+h(q.pitfall)+'</textarea></label><p class="muted">短公式用 $…$，长公式用 $$…$$ 独立居中。完成校对后可标记为完整解答。</p><label class="checkLine"><input type="checkbox" name="complete" '+(q.complete?'checked':'')+'> 完整解答</label><div class="dialogActions">'+btn('取消','close')+'<button class="btn primary" type="submit">保存修改</button></div></form>');
}
function editStep(s={title:'',body:''}){return '<fieldset class="editStep"><label>步骤名称<input name="stepTitle" value="'+h(s.title)+'" required></label><label>推导<textarea name="stepBody" required>'+h(s.body)+'</textarea></label>'+btn('移除此步骤','removeStep','linkBtn')+'</fieldset>'}
function imageMarkup(images,caption='原图'){return images.length?'<div class="originalImages">'+images.map((src,i)=>'<figure><img src="'+h(src)+'" alt="'+h(caption)+' '+(i+1)+'"><figcaption>'+h(caption)+' '+(i+1)+'</figcaption></figure>').join('')+'</div>':'<p>这道题没有检测到内嵌题图。</p>'}
async function original(q){
 const doc=await getFile(q,extractFile);
 if(!doc)throw Error('未找到原始文件。');
 const images=(q.refs||[]).flatMap(i=>doc.sections[i]?.images||[]);
 modal('原件与题图','<div class="dialogBody">'+btn('下载原始文档','downloadOriginal','btn','download',idAttr(q.id))+imageMarkup(images,/\.pdf$/i.test(q.source)?'原试题页':'嵌入图形')+'</div>');
}
function exportMenu(q){
 modal('导出解答','<div class="dialogBody"><p>'+math(q.title)+'</p><div class="actionBar">'+btn('可编辑 Word','word','btn primary','download',idAttr(q.id))+btn('Markdown','markdown','btn','file',idAttr(q.id))+'</div></div>');
}
function markdown(q){return '# '+q.title+'\n\n## 原题\n\n'+q.statement+'\n\n## 正确答案\n\n'+(q.answer||'待解答')+'\n\n## 解题思路\n\n'+(q.method||'待补充')+'\n\n## 详细解析\n\n'+q.steps.map((s,i)=>'### '+(i+1)+'. '+s.title+'\n\n'+s.body).join('\n\n')+'\n\n## 易错点与复核\n\n'+q.pitfall+'\n';}
async function exportImages(q){
 const srcs=await imagesFor(q);
 if(q.diagram==='ptolemy'){
  const svg=theoremDiagram(true);const u='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  const im=new Image();im.src=u;await im.decode();
  const c=document.createElement('canvas');c.width=960;c.height=520;const cx=c.getContext('2d');cx.fillStyle='white';cx.fillRect(0,0,c.width,c.height);cx.drawImage(im,0,0,c.width,c.height);return [{src:c.toDataURL('image/png'),width:c.width,height:c.height}];
 }
 return Promise.all(srcs.map(async src=>{const im=new Image();im.src=src;await im.decode();return {src,width:im.naturalWidth,height:im.naturalHeight};}));
}
const clearFilters=()=>{filterArea='';filterTopic='';query='';currentPage=1;};
const displayResults=()=>{$('#results').innerHTML=pagination(filtered())};
function renumber(i){return batch.drafts[i]?.number||String(i+1)}
document.addEventListener('input',e=>{
 if(e.target.id==='query'){query=e.target.value;currentPage=1;displayResults()}
 if(e.target.matches('.draftText')&&batch)batch.drafts[Number(e.target.dataset.i)].statement=e.target.value;
});
document.addEventListener('change',e=>{
 if(e.target.id==='topicFilter'){filterTopic=e.target.value;currentPage=1;displayResults()}
 if(e.target.id==='file'){const files=[...e.target.files];e.target.value='';void importFiles(files)}
});
for(const name of ['dragover','dragleave','drop'])document.addEventListener(name,e=>{const drop=e.target.closest('#drop');if(!drop)return;e.preventDefault();drop.classList.toggle('drag',name==='dragover');if(name==='drop')void importFiles(e.dataTransfer.files);});
document.addEventListener('submit',async e=>{
 if(e.target.id!=='editForm')return;e.preventDefault();const form=e.target,q=find(form.dataset.id),f=new FormData(form);
 const values=Object.fromEntries(['title','area','difficulty','statement','method','answer','pitfall'].map(key=>[key,String(f.get(key)||'').trim()]));
 if(!values.title||!values.statement||!String(f.get('topic')).trim())return toast('标题、专题和题面不能为空。');
 const steps=f.getAll('stepTitle').map((title,i)=>({title:title.trim(),body:f.getAll('stepBody')[i].trim()})),complete=f.has('complete');
 if(complete&&(!steps.length||!values.answer||steps.some(s=>!s.title||!s.body)))return toast('标记为完整解答前，请填写结论和推导步骤。');
 const topicName=String(f.get('topic')).trim(),topic=topics.find(t=>t.name===topicName)?.id||topicName;
 try{form.querySelector('[type="submit"]').disabled=true;await save({...q,...values,topic,steps,complete,issue:complete?'':q.issue});$('#modal').close();render();toast('修改已保存。');}
 catch(error){form.querySelector('[type="submit"]').disabled=false;toast(error.message)}
});
document.addEventListener('click',async e=>{
 if(e.target.id==='shade'){document.body.classList.remove('showNav');return}
 const b=e.target.closest('[data-act]');if(!b||b.disabled)return;const a=b.dataset.act,id=b.dataset.id??'',q=find(id);
 try{
   if(a.startsWith('go-')){if(a==='go-library'||a==='go-topics')clearFilters();nav(a.slice(3));return}
   switch(a){
    case 'nav':clearFilters();nav(id);break;
    case 'menu':document.body.classList.toggle('showNav');break;
    case 'close':$('#modal').close();break;
    case 'account':account();break;
    case 'logout':b.disabled=true;await logout();break;
    case 'sync':$('#modal').close();await refreshCloud(true);break;
    case 'settings':settings();break;
    case 'area':clearFilters();filterArea=id;nav('topics');break;
    case 'filter': filterArea=id;filterTopic='';currentPage=1;render();break;
    case 'topicArea':filterArea=id;render();break;
    case 'topicList':clearFilters();filterTopic=id;nav('library');break;
    case 'searchAll':clearFilters();nav('library');requestAnimationFrame(()=>$('#query')?.focus());break;
    case 'prev':currentPage--;displayResults();break;
    case 'next':currentPage++;displayResults();break;
    case 'open':nav('question',id);scrollTo(0,0);break;
    case 'single':startPractice([q]);break;
    case 'startTopic':startPractice(all().filter(q=>q.topic===id));break;
    case 'startReview':startPractice(all().filter(q=>q.review&&(!q.nextReview||q.nextReview<=Date.now())));break;
    case 'reveal':practice.revealed=true;render();break;
    case 'rateAgain':case 'rateDone':{
      b.disabled=true;const p=find(practice.ids[practice.i]),done=a==='rateDone';
      await save({...p,practice:done?'已掌握':'再练习',review:!done||p.review||false,nextReview:Date.now()+(done?7:1)*86400000});practice.mastered+=Number(done);practice.i++;practice.revealed=false;render();scrollTo(0,0);break;
    }
    case 'bookmark':b.disabled=true;await save({...q,review:!q.review,nextReview:q.review?null:Date.now()});render();toast(q.review?'已移出复习清单。':'已加入复习清单。');break;
    case 'edit':edit(q);break;
    case 'addStep':$('#editSteps').insertAdjacentHTML('beforeend',editStep());$('#editSteps .editStep:last-child input').focus();break;
    case 'removeStep':b.closest('fieldset').remove();break;
    case 'original':b.disabled=true;await original(q);b.disabled=false;break;
    case 'downloadOriginal':{const doc=await getFile(q,extractFile);if(!doc)throw Error('未找到原始文件。');download(doc.file,q.source);break;}
    case 'export':exportMenu(q);break;
    case 'word':b.disabled=true;download(exportDocx(q,await exportImages(q)),q.title+'.docx');$('#modal').close();toast('Word 已导出。');break;
    case 'markdown':download(new Blob([markdown(q)],{type:'text/markdown;charset=utf-8'}),q.title+'.md');$('#modal').close();toast('Markdown 已导出。');break;
    case 'solve':{
      if(busy)return;busy=true;b.disabled=true;b.textContent='正在生成解答…';
      try{await solve(q);if(!find(q.id).complete)toast('部分证明待核对。');}
      catch(error){
        const cur=find(q.id);
        if(cur&&!cur.complete)await save({...cur,issue:'生成解答失败：'+(error.message||'请重试。')}).catch(()=>{});
        toast(error.message||'生成失败，请重试。');
      }
      finally{busy=false;render();}break;
    }
    case 'ocr':{
      if(busy)return;busy=true;b.disabled=true;b.textContent='正在识别题图…';
      try{
        const d=await getFile(q,extractFile);if(!d)throw Error('未找到原始文档。');
        const imgs=(q.refs||[]).flatMap(i=>d.sections[i]?.images||[]);
        if(!imgs.length)throw Error('没有可识别的题图。');
        const r=await modelCall('read','逐字转写这些页面上的题目文字，保留题号、小问、公式与附图说明。'+(q.number?'当前题号 '+q.number+'。':''),imgs);
        const line=(r.text.split(/\n/).find(t=>t.trim())||'').replace(/^[【\[]待核对[】\]]\s*/,'').trim();
        await save({...q,statement:r.text.trim(),title:(line||q.title).slice(0,34),issue:''});
        toast('题面已按题图补全，核对后点「生成解答」。');
      }catch(e){toast(e.message||'识别失败，请重试。')}
      finally{busy=false;render();}break;
    }
    case 'cancelImport':batch=null;render();break;
    case 'draftImage':modal('校对题图','<div class="dialogBody">'+imageMarkup(batch.drafts[Number(id)].refs.flatMap(j=>batch.sections[j].images))+'</div>');break;
    case 'split':{
      const i=Number(id),d=batch.drafts[i],t=document.querySelector('.draftText[data-i="'+i+'"]'),pos=t.selectionStart;
      const first=d.statement.slice(0,pos).trim(),second=d.statement.slice(pos).trim();if(!first||!second)return toast('请把光标放在两道题之间。');
      const [a,c]=splitSections([{text:second,images:[]}]);d.statement=first;
      batch.drafts.splice(i+1,0,{id:crypto.randomUUID(),number:c?c.number:renumber(i)+'（续）',statement:c?second:a.statement,refs:[...d.refs]});render();break;
    }
    case 'merge':{
      const i=Number(id),d=batch.drafts[i],prior=batch.drafts[i-1];
      prior.statement+='\n'+d.statement;prior.refs=[...new Set([...prior.refs,...d.refs])];batch.drafts.splice(i,1);render();break;
    }
    case 'commit':await commit(true);break;
    case 'saveOnly':await commit(false);break;
   }
 }catch(error){b.disabled=false;toast(error.message||'操作失败，请重试。')}
});
window.addEventListener('hashchange',render);
try {
  for(const q of await Promise.all((await init()).map(updateSavedExampleFormatting)))replace(q);
  checkedAt=Date.now();
} catch(e) {
  readError='无法加载已保存的题库。'+(e.message||'请刷新页面。');
}
if(!service.hosted&&!document.documentElement.hasAttribute('data-standalone')){
  $('#main').textContent=readError||'请刷新页面。';
  throw Error('云端服务连接失败');
}
render();
if(service.independent){
  setInterval(()=>{if(!document.hidden)void refreshCloud()},30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshCloud()});
  window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()});
  if('BroadcastChannel' in window){
    const channel=new BroadcastChannel('atlas-account');
    channel.onmessage=()=>location.reload();
  }
}


