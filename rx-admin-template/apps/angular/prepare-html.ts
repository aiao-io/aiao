/**
 * 构建与开发服务器之前生成 `.generated/`：首页，以及离线外壳的脚本。脚本由安装好的协作包带着，Angular 的 `assets` 只认写死的目录，
 * 所以先按包名找到它、拷过来。
 */
import { createBootstrapScript } from '@aiao/rx-admin';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { renderAppHtml } from './app-html-plugin.ts';

const template = await readFile(new URL('./index.html', import.meta.url), 'utf8');
const html = renderAppHtml(template, createBootstrapScript)
  .replace('<div id="root"></div>', '<app-root></app-root>')
  .replace('<script src="/src/main.ts" type="module"></script>', '')
  .replace('<head>', '<head><base href="/" />');
await mkdir(new URL('./.generated/', import.meta.url), { recursive: true });
await writeFile(new URL('./.generated/index.html', import.meta.url), html);
const collaboration = dirname(createRequire(import.meta.url).resolve('@aiao/rx-collaboration/package.json'));
await copyFile(
  join(collaboration, 'public/collaboration-sw.js'),
  new URL('./.generated/collaboration-sw.js', import.meta.url)
);
