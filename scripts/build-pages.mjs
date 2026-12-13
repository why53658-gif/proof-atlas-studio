// 打包成 Cloudflare Pages 的产物目录：dist/
//   dist/<public 的全部文件>   静态资源（studio.html、atlas/**）
//   dist/_worker.js            Pages 高级模式入口（我们手写的 Worker）
//   dist/account.{html,js,css} 登录页
// 用法：node scripts/build-pages.mjs
import {cp, copyFile, mkdir, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

await rm(dist, {recursive: true, force: true});
await mkdir(dist, {recursive: true});

await cp(join(root, 'public'), dist, {
  recursive: true,
  filter: source => !/\.DS_Store$|__pycache__/.test(source)
});
await cp(join(root, 'pages', 'web'), dist, {recursive: true});
await copyFile(join(root, 'pages', 'worker.js'), join(dist, '_worker.js'));

await writeFile(join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
await writeFile(join(dist, '_headers'), [
  '/account.html',
  '  Cache-Control: no-store',
  '/studio.html',
  '  Cache-Control: no-store',
  '/_worker.js',
  '  X-Robots-Tag: noindex',
  ''
].join('\n'));

console.log('dist ready ->', dist);
