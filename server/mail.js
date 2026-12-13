import {writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';

export function createMailer({local, directory, apiKey, from}) {
  if (!local && (!apiKey || !from)) throw new Error('请配置 RESEND_API_KEY 和 MAIL_FROM。');
  return async function deliver({email, link, purpose}) {
    const action = purpose==='register' ? '注册账号' : '重置密码';
    const subject = '几何手札 · '+action;
    const text = '请在 20 分钟内打开下方链接，设置密码以完成'+action+'。链接仅可使用一次。\n\n'+link+
      '\n\n若非本人操作，请忽略这封邮件。请勿将链接转发给他人。';
    if (local) {
      await writeFile(join(directory,randomUUID()+'.txt'),email+'\n'+subject+'\n'+text,{mode:0o600});
      return;
    }
    const response = await fetch('https://api.resend.com/emails', {
      method:'POST', headers:{Authorization:'Bearer '+apiKey,'Content-Type':'application/json'},
      body:JSON.stringify({from,to:[email],subject,text}),signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error('邮件服务拒绝请求');
  };
}
