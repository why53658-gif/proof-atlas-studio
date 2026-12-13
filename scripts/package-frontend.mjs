import {cp,mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';

const output=resolve(process.argv[2]||'outputs/frontend');
await mkdir(output,{recursive:true});
const page=await readFile(new URL('../public/studio.html',import.meta.url),'utf8');
await Promise.all([
  writeFile(resolve(output,'index.html'),page.replace('<html lang="zh-CN">','<html lang="zh-CN" data-standalone>')),
  cp(new URL('../public/atlas/',import.meta.url),resolve(output,'atlas'),{recursive:true}),
  cp(new URL('../public/favicon.svg',import.meta.url),resolve(output,'favicon.svg')),
  cp(new URL('./serve-frontend.mjs',import.meta.url),resolve(output,'serve-frontend.mjs')),
  writeFile(resolve(output,'启动几何手札.cmd'),'@echo off\r\ncd /d "%~dp0"\r\nnode -v >nul 2>&1\r\nif errorlevel 1 (echo Node.js is required. & pause & exit /b 1)\r\nstart "" "http://127.0.0.1:8765/"\r\nnode serve-frontend.mjs\r\npause\r\n'),
  writeFile(resolve(output,'使用说明.txt'),'几何手札 · 纯前端版\r\n\r\n解压整份 ZIP 后双击「启动几何手札.cmd」。需要 Node.js。也可在解压目录执行 node serve-frontend.mjs 并打开 http://127.0.0.1:8765/ 。\r\n\r\n题库、原件和练习记录保存在当前浏览器。支持文本型 PDF 与 .docx 拆题、题面校对、已有题型求解、手动编辑、专题练习和逐题导出。扫描识别和任意新题的自动求解在带后端的 Sites 版中使用。\r\n')
]);
console.log(output);

