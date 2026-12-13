import {DatabaseSync,backup} from 'node:sqlite';
import {join,resolve} from 'node:path';
import {mkdirSync} from 'node:fs';

process.umask(0o077);
const dir=resolve(process.env.DATA_DIR || 'data');
const db=new DatabaseSync(join(dir,'atlas.sqlite'),{readOnly:true});
const out=join(dir,'backups');
mkdirSync(out,{recursive:true,mode:0o700});
const path=join(out,'atlas-'+Date.now()+'.sqlite');
try {
  await backup(db,path);
  const copy=new DatabaseSync(path,{readOnly:true});
  try {
    if(copy.prepare('PRAGMA integrity_check').get().integrity_check!=='ok') throw Error('备份校验未通过');
  } finally {copy.close();}
  console.log(path);
} finally {db.close();}
