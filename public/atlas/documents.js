import {unzipSync,zipSync,strFromU8,strToU8} from './vendor/fflate.js';
import {formulaParts} from './formulas.js';
const pdfLib=()=>import('./vendor/pdf.min.mjs');
const base=new URL('./vendor/',import.meta.url).href;
const getTag=(e,n)=>Array.from(e.getElementsByTagNameNS('*',n));
const attr=(e,n)=>Array.from(e?.attributes||[]).find(a=>a.localName===n)?.value||'';
const xml=s=>new DOMParser().parseFromString(s,'application/xml');
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const marker=/^\s*(?:第\s*([0-9一二三四五六七八九十百]+)\s*题\s*[.．、:：]?|(?:例题?|题目|Problem|Question)\s*(\d+)\s*[.．、:：]?|[【\[]\s*(\d+)\s*[】\]]|(\d{1,3})\s*[.．、:：)）](?!\d))\s*/i;
function formula(n){
  const children=[...n.children], first=t=>children.find(x=>x.localName===t), part=t=>first(t)?formula(first(t)):'';
  switch(n.localName){
    case 't':return n.textContent;
    case 'f':{
      const noBar=!!first('fPr')&&attr(getTag(first('fPr'),'type')[0],'val')==='noBar';
      return (noBar?'\\genfrac{}{}{0pt}{}':'\\frac')+'{'+part('num')+'}{'+part('den')+'}';
    }
    case 'rad':return '\\sqrt'+(part('deg')?'['+part('deg')+']':'')+'{'+part('e')+'}';
    case 'sSup':return '{'+part('e')+'}^{'+part('sup')+'}';
    case 'sSub':return '{'+part('e')+'}_{'+part('sub')+'}';
    case 'sSubSup':return '{'+part('e')+'}_{'+part('sub')+'}^{'+part('sup')+'}';
    case 'eqArr':return '\\begin{gathered}'+children.filter(child=>child.localName==='e').map(formula).join('\\\\')+'\\end{gathered}';
    case 'm':return '\\begin{matrix}'+children.filter(child=>child.localName==='mr').map(row=>[...row.children].filter(child=>child.localName==='e').map(formula).join('&')).join('\\\\')+'\\end{matrix}';
    case 'd':{const tag=x=>attr(getTag(n,x)[0],'val');return (tag('begChr')||'(')+part('e')+(tag('endChr')||')');}
    case 'nary':{const c=attr(getTag(n,'chr')[0],'val')||'∫';return c+'_{'+part('sub')+'}^{'+part('sup')+'}'+part('e');}
    default:return children.map(formula).join('');
  }
}
async function readImage(bytes,mime){
  if(!/image\/(?:png|jpeg|webp|gif|bmp)/.test(mime))return '';
  const bmp=await createImageBitmap(new Blob([bytes],{type:mime}));const ratio=Math.min(1,1450/Math.max(bmp.width,bmp.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(bmp.width*ratio));c.height=Math.max(1,Math.round(bmp.height*ratio));const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bmp,0,0,c.width,c.height);bmp.close();return c.toDataURL('image/jpeg',.88);
}
function unpackDocx(bytes){
  let total=0;
  const files=unzipSync(bytes,{filter(e){if(!/^(word\/(document\.xml|numbering\.xml|_rels\/document\.xml\.rels|media\/)|\[Content_Types\]\.xml)/.test(e.name))return false;total+=e.originalSize;if(total>100*1024*1024)throw Error('Word 解压后过大，请分卷导入。');return true;}});
  if(!files['word/document.xml'])throw Error('文件不是可读取的 DOCX 文档。');
  const parseFile=n=>xml(files[n]?strFromU8(files[n]):'<empty/>');
  const doc=parseFile('word/document.xml'),rels=new Map(getTag(parseFile('word/_rels/document.xml.rels'),'Relationship').map(n=>[attr(n,'Id'),new URL(attr(n,'Target'),'https://doc.local/word/').pathname.slice(1)])),types=new Map(getTag(parseFile('[Content_Types].xml'),'Default').map(n=>[attr(n,'Extension'),attr(n,'ContentType')]));
  return {files,doc,rels,types,numbering:parseFile('word/numbering.xml')};
}
async function docSections(bytes){
  const {files,doc,rels,types,numbering}=unpackDocx(bytes);const sections=[],counts=new Map(),starts=new Map();
  for(const n of getTag(numbering,'num')){const aid=attr(getTag(n,'abstractNumId')[0],'val'),ab=getTag(numbering,'abstractNum').find(x=>attr(x,'abstractNumId')===aid);const first=ab&&getTag(ab,'lvl').find(x=>attr(x,'ilvl')==='0');starts.set(attr(n,'numId'),Number(attr(getTag(n,'startOverride')[0],'val')||(first&&attr(getTag(first,'start')[0],'val'))||1));}
  let block={text:'',images:[]};const push=()=>{if(block.text.trim()||block.images.length){sections.push(block);block={text:'',images:[]}}};
  function read(n){
    if(n.localName==='oMathPara')return '$$'+getTag(n,'oMath').map(formula).join('')+'$$';
    if(n.localName==='oMath')return '$'+formula(n)+'$';
    if(n.localName==='t')return n.textContent;
    if(n.localName==='br')return '\n';
    if(n.localName==='tab')return ' ';
    return [...n.children].map(read).join('');
  }
  for(const p of getTag(doc,'p').filter(p=>p.namespaceURI?.includes('wordprocessingml')&&!p.parentElement?.closest('p'))){
    let line=read(p);
    const num=attr(getTag(p,'numId')[0],'val'),level=attr(getTag(p,'ilvl')[0],'val')||'0';
    if(num&&num!=='0'&&level==='0'){const next=counts.get(num)??starts.get(num)??1;counts.set(num,next+1);if(!marker.test(line))line=next+'. '+line;}
    if(marker.test(line))push();
    block.text+=line+'\n';
    for(const im of [...getTag(p,'blip'),...getTag(p,'imagedata')]){
      const path=rels.get(attr(im,'embed')||attr(im,'id'));if(!path||!files[path])continue;
      const ext=path.split('.').pop().toLowerCase();let src='';
      try{src=await readImage(files[path],types.get(ext)||'image/'+ext)}catch{}
      if(src)block.images.push(src);else block.text+='【嵌入图形请核对原件】\n';
    }
    if(getTag(p,'br').some(n=>attr(n,'type')==='page'))push();
  }
  push();return sections;
}
// Cloud downloads may have no MIME type or original file extension.
function pictureType(bytes){
  const head=String.fromCharCode(...bytes.subarray(0,12));
  if(head.startsWith('\xff\xd8\xff'))return 'image/jpeg';
  if(head.startsWith('\x89PNG\r\n\x1a\n'))return 'image/png';
  if(head.startsWith('RIFF')&&head.slice(8,12)==='WEBP')return 'image/webp';
  return '';
}
export async function extractFile(file,{onProgress=()=>{},readPage}={}){
  if(file.size>25*1024*1024)throw Error('单个文件最大为 25 MB。');
  const bytes=new Uint8Array(await file.arrayBuffer()),pdf=/\.pdf$/i.test(file.name);
  const mime=pictureType(bytes);
  if(mime){
    onProgress('正在读取图片…');
    let image;
    try{image=await readImage(bytes,mime);}
    catch{throw Error('无法读取图片，请确认文件完整或换一张图片。');}
    if(!image.startsWith('data:image/jpeg;base64,'))throw Error('图片尺寸过大，请裁剪后重试。');
    let text='',warning='';
    if(readPage){
      onProgress('正在识别图片中的题目…');
      try{text=(await readPage('',[image])).text.trim();}
      catch{warning='图片识别失败。可以手动填写题面，或直接保存原图。';}
      if(!text&&!warning)warning='没有识别到题目文字，可以手动填写或直接保存原图。';
    }
    return {sections:[{text,images:[image]}],picture:true,warning};
  }
  if(!pdf&&!/\.docx$/i.test(file.name))throw Error('请选择 JPG、PNG、WebP 图片，或 PDF、Word（.docx）文件。');
  let sections=[];
  if(pdf){
    const lib=await pdfLib();lib.GlobalWorkerOptions.workerSrc=base+'pdf.worker.min.mjs';
    const doc=await lib.getDocument({data:bytes,cMapUrl:base+'cmaps/',cMapPacked:true,standardFontDataUrl:base+'standard_fonts/',isEvalSupported:false}).promise;
    try{for(let i=1;i<=doc.numPages;i++){
      onProgress('正在读取第 '+i+' / '+doc.numPages+' 页');const page=await doc.getPage(i),tc=await page.getTextContent();
      let line='',lastY=null;
      for(const t of tc.items){if(!('str'in t))continue;const y=t.transform[5];if(lastY!==null&&Math.abs(lastY-y)>Math.max(3,Math.abs(t.height)*.7)&&!line.endsWith('\n'))line+='\n';line+=t.str+(t.hasEOL?'\n':' ');lastY=y;}
      const v0=page.getViewport({scale:1}),vp=page.getViewport({scale:Math.min(2,1550/Math.max(v0.width,v0.height))});
      const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);await page.render({canvasContext:c.getContext('2d'),viewport:vp}).promise;
      const img=c.toDataURL('image/jpeg',.86);c.width=c.height=0;
      if(readPage)line=(await readPage(line,[img])).text;
      if(!line.trim())line='【待核对】第 '+i+' 页为扫描图，请识别或补录题面。';
      sections.push({text:line,images:[img]});page.cleanup();
    }}finally{await doc.destroy()}
  }else {sections=await docSections(bytes);if(readPage){for(const [i,s] of sections.entries())if(s.images.length){onProgress('正在识别 Word 图文片段 '+(i+1));s.text=(await readPage(s.text,s.images)).text;}}}
  if(!sections.length)throw Error('没有读取到题面或图像，请检查原始文档。');
  return {sections,pdf};
}
export function splitSections(sections){
  const result=[];let current=null,prefix=[];
  function start(no){current={number:no,lines:[],refs:new Set()};result.push(current)}
  for(let i=0;i<sections.length;i++){
    const sec=sections[i];for(const raw of sec.text.split(/\r?\n/)){
      const line=raw.trim();if(!line)continue;
      const hit=line.match(marker);
      if(hit){const no=hit.slice(1).find(Boolean);start(no);current.lines.push(line.slice(hit[0].length));current.refs.add(i);}
      else if(current){current.lines.push(line);current.refs.add(i);}
      else prefix.push({i,line});
    }
    if(!sec.text.trim()&&sec.images.length){if(!current)start('');current.lines.push('【待核对】请根据原图补录题目。');current.refs.add(i);}
  }
  if(!result.length){for(let i=0;i<sections.length;i++){start('');current.lines.push(sections[i].text.trim()||'【待核对】请根据原图补录题目。');current.refs.add(i);}}
  else if(prefix.length){const head=prefix.map(p=>p.line).join('\n');if(head.length>75||/[求证若设已知]/.test(head)){result[0].lines.unshift(head);prefix.forEach(x=>result[0].refs.add(x.i));}}
  return result.map((q,i)=>({number:q.number||String(i+1),statement:q.lines.join('\n').trim(),refs:[...q.refs]}));
}
function mathXML(src){
  const run=s=>'<m:r><m:t xml:space="preserve">'+esc(s)+'</m:t></m:r>';
  if(!window.katex)return run(src);
  try{
    const math=xml(katex.renderToString(src,{output:'mathml',throwOnError:true}).replace(/&nbsp;/g,'&#160;'));
    const m=getTag(math,'math')[0];if(!m)return run(src);
    function walk(e){const c=[...e.children],w=i=>c[i]?walk(c[i]):'';
      switch(e.localName){case 'annotation':return '';case 'semantics':return w(0);
        case 'mfrac':{
          const noBar=/^0(?:[a-z]+)?$/i.test(e.getAttribute('linethickness')||'');
          const properties=noBar?'<m:fPr><m:type m:val="noBar"/></m:fPr>':'';
          return '<m:f>'+properties+'<m:num>'+w(0)+'</m:num><m:den>'+w(1)+'</m:den></m:f>';
        }
        case 'msup':case 'msub':{const sup=e.localName==='msup',t=sup?'sSup':'sSub',l=sup?'sup':'sub';return '<m:'+t+'><m:e>'+w(0)+'</m:e><m:'+l+'>'+w(1)+'</m:'+l+'></m:'+t+'>';}
        case 'msubsup':return '<m:sSubSup><m:e>'+w(0)+'</m:e><m:sub>'+w(1)+'</m:sub><m:sup>'+w(2)+'</m:sup></m:sSubSup>';
        case 'msqrt':case 'mroot':return '<m:rad><m:radPr>'+(e.localName==='msqrt'?'<m:degHide m:val="1"/>':'')+'</m:radPr><m:deg>'+(e.localName==='mroot'?w(1):'')+'</m:deg><m:e>'+(e.localName==='msqrt'?c.map(walk).join(''):w(0))+'</m:e></m:rad>';
        case 'mtable':{
          const rows=c.filter(row=>row.localName==='mtr').map(row=>[...row.children].map(walk));
          if(rows.every(row=>row.length===1))return '<m:eqArr>'+rows.map(([cell])=>'<m:e>'+cell+'</m:e>').join('')+'</m:eqArr>';
          return '<m:m>'+rows.map(row=>'<m:mr>'+row.map(cell=>'<m:e>'+cell+'</m:e>').join('')+'</m:mr>').join('')+'</m:m>';
        }
        default:return c.length?c.map(walk).join(''):run(e.textContent);
      }}
    return walk(m);
  }catch{return run(src)}
}
export function exportDocx(q,images=[]){
  const z={},extra=[],rels=[],ns='http://schemas.openxmlformats.org/';
  function para(value,bold=false,size=23){
    const result=[];
    let inline='';
    const math=src=>'<m:oMath>'+mathXML(src)+'</m:oMath>';
    function flush(){
      if(inline)result.push('<w:p><w:pPr><w:spacing w:after="100"/></w:pPr>'+inline+'</w:p>');
      inline='';
    }
    for(const part of formulaParts(value)){
      if(part.type==='formula'){
        if(part.display){
          flush();
          result.push('<w:p><w:pPr><w:spacing w:after="100"/><w:jc w:val="center"/></w:pPr><m:oMathPara>'+math(part.value)+'</m:oMathPara></w:p>');
        }else inline+=math(part.value);
        continue;
      }
      const lines=part.value.replace(/\\\$/g,'$').split(/\r?\n/);
      for(const [index,line] of lines.entries()){
        if(index)flush();
        if(!line)continue;
        inline+='<w:r><w:rPr><w:rFonts w:ascii="Cambria" w:eastAsia="等线"/><w:sz w:val="'+size+'"/>'+(bold?'<w:b/>':'')+'</w:rPr><w:t xml:space="preserve">'+esc(line)+'</w:t></w:r>';
      }
    }
    flush();
    return result.join('');
  }
  for(const [i,img] of images.entries()){
    const m=img.src.match(/^data:image\/(jpeg|png);base64,(.+)$/);if(!m)continue;
    const key='im'+i,path='media/'+key+'.'+m[1];z['word/'+path]=Uint8Array.from(atob(m[2]),c=>c.charCodeAt(0));
    const width=Math.min(5400000,img.width*9525),height=Math.round(width*img.height/img.width);
    rels.push('<Relationship Id="'+key+'" Type="'+ns+'officeDocument/2006/relationships/image" Target="'+path+'"/>');
    extra.push('<w:p><w:r><w:drawing><wp:inline><wp:extent cx="'+width+'" cy="'+height+'"/><wp:docPr id="'+(1+i)+'" name="题图"/><a:graphic><a:graphicData uri="'+ns+'drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="题图"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="'+key+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="'+width+'" cy="'+height+'"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>');
  }
  const blocks=[para(q.title,true,36),para('原题',true),para(q.statement),...extra,para('答案',true),para(q.answer||'待解答'),para('解题思路',true),para(q.method),...q.steps.map((s,i)=>para((i+1)+'. '+s.title,true)+para(s.body)),para('易错点与复核',true),para(q.pitfall)];
  z['word/document.xml']=strToU8('<w:document xmlns:w="'+ns+'wordprocessingml/2006/main" xmlns:m="'+ns+'officeDocument/2006/math" xmlns:wp="'+ns+'drawingml/2006/wordprocessingDrawing" xmlns:a="'+ns+'drawingml/2006/main" xmlns:pic="'+ns+'drawingml/2006/picture" xmlns:r="'+ns+'officeDocument/2006/relationships"><w:body>'+blocks.join('')+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1250" w:bottom="1250" w:left="1250" w:right="1250"/></w:sectPr></w:body></w:document>');
  z['[Content_Types].xml']=strToU8('<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z['_rels/.rels']=strToU8('<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="r1" Type="'+ns+'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z['word/_rels/document.xml.rels']=strToU8('<Relationships xmlns="'+ns+'package/2006/relationships">'+rels.join('')+'</Relationships>');
  return new Blob([zipSync(z)],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
}

