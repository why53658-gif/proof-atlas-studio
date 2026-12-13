import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractFile,splitSections} from '../public/atlas/documents.js';

const samples=[
  [0xff,0xd8,0xff],
  [137,80,78,71,13,10,26,10],
  [...Buffer.from('RIFF....WEBP')]
];
test('image import keeps references after recognition and falls back on failure',async t=>{
  // Stub the browser decoder and canvas only. Exercise the real import pipeline.
  const jpeg='data:image/jpeg;base64,/9j/';
  globalThis.createImageBitmap=async blob=>({
    width:2000,height:1000,close(){},type:blob.type
  });
  globalThis.document={createElement:()=>({
    getContext:()=>({fillRect(){},drawImage(){}}),
    toDataURL(){assert.equal(this.width,1450);return jpeg;}
  })};
  t.after(()=>{delete globalThis.document;delete globalThis.createImageBitmap;});
  for(const header of samples){
    const f=new File([new Uint8Array(header)],'clipboard',{type:'application/octet-stream'});
    const raw=await extractFile(f);
    assert(raw.picture);
    assert.deepEqual(raw.sections,[{text:'',images:[jpeg]}]);
    const failed=await extractFile(f,{readPage:async()=>{throw Error('offline')}});
    assert(failed.warning && failed.sections[0].images[0]===jpeg);
    const recognized=await extractFile(f,{readPage:async(text,imgs)=>{
      assert.deepEqual(imgs,[jpeg]);
      return {text:'1. 求证第一题。\n2. 计算第二题。'};
    }});
    const drafts=splitSections(recognized.sections);
    assert.deepEqual(drafts.map(d=>d.refs),[[0],[0]]);
    assert.deepEqual(drafts.map(d=>d.statement),['求证第一题。','计算第二题。']);
  }
  globalThis.createImageBitmap=async()=>{throw Error('decode')};
  await assert.rejects(extractFile(new File([new Uint8Array(samples[0])],'broken.jpg')),/无法读取图片/);
  await assert.rejects(extractFile(new File(['not an image'],'fake.png')),/请选择/);
  await assert.rejects(extractFile({size:25*1024*1024+1}),/25 MB/);
});
