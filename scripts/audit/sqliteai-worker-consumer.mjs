/**
 * SQLiteAI 适配器的使用方检查：`@sqliteai/sqlite-wasm` 由应用自己安装，用构建产物在 Vite 开发与生产两种模式下真能打开库。
 *
 * 适配器的产物只按包名引用上游（见 `sqliteai-bundle.mjs`），代码与 wasm 都由应用的打包工具从它自己装的那份里取。
 * 应用摆在工作区外的临时目录里，见 `lib/vite-consumer.mjs`。
 *
 * 每种模式在 Chromium 里走一遍：
 * 1. 主线程的内存库：写一行读回来，上游的向量函数可用；
 * 2. 应用自己的 Worker 里的 OPFS 库：写一行，断开重连后读回来，刷新页面后再读回来；
 * 3. `/testing` 入口的持久档，它用的是随包的 Worker 文件。只验开发模式，测试工具跑的就是它。
 *
 * 应用的 Vite 配置与 Worker 文件就是文档里写的那一份，见 website/docs/adapters/sqliteai.md。
 */

import assert from 'node:assert/strict';
import { callConsumer, openConsumer, verifyViteConsumer } from './lib/vite-consumer.mjs';

const ADAPTER = '@aiao/rx-adapter-sqliteai';
const HEADERS = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };

const VITE_CONFIG = {
  optimizeDeps: {
    exclude: [ADAPTER, '@sqliteai/sqlite-wasm'],
    // 只为检查稳定，应用不用写：开发服务器半路发现新依赖时会刷新页面，打断正在跑的调用
    include: ['@aiao/rx', '@aiao/rx-adapter-sqlite-core', '@aiao/utils', 'comlink', 'rxjs']
  },
  server: { headers: HEADERS },
  preview: { headers: HEADERS }
};

const page = script => `<!doctype html>\n<title>consumer</title>\n<script type="module" src="/${script}"></script>\n`;

const APP_FILES = {
  'index.html': page('main.js'),
  'testing.html': page('testing.js'),
  'sqliteai.worker.js': `import { SqliteaiClient } from '${ADAPTER}';
import { expose } from 'comlink';

expose(new SqliteaiClient());
`,
  'note.js': `import { Entity, EntityBase, PropertyType } from '@aiao/rx';

export const Note = Entity({ name: 'Note', properties: [{ name: 'title', type: PropertyType.string }] })(
  class Note extends EntityBase {}
);
`,
  'main.js': `import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqliteai } from '${ADAPTER}';
import { firstValueFrom } from 'rxjs';
import { Note } from './note.js';

const persistent = new URLSearchParams(location.search).has('worker');
const rx = new AiaoRx({
  dbName: 'notes',
  entities: [Note],
  sync: { local: { adapter: 'sqliteai' }, type: SyncType.None }
});
rx.adapter('sqliteai', async db => {
  if (!persistent) return new AiaoRxAdapterSqliteai(db, {});
  const workerInstance = new Worker(new URL('./sqliteai.worker.js', import.meta.url), { type: 'module' });
  return new AiaoRxAdapterSqliteai(db, { opfs: true, worker: true, workerInstance });
});

const titles = async () => {
  const notes = await firstValueFrom(Note.find({ where: { combinator: 'and', rules: [] } }));
  return notes.map(note => note.title);
};

globalThis.consumer = {
  async write(title) {
    await rx.connect('sqliteai');
    const note = new Note();
    note.title = title;
    await note.save();
    return titles();
  },
  async reconnect() {
    await rx.disconnect('sqliteai');
    await rx.connect('sqliteai');
    return titles();
  },
  async read() {
    await rx.connect('sqliteai');
    return titles();
  },
  async vectorVersion() {
    const adapter = await rx.connect('sqliteai');
    const { results } = await adapter.query('SELECT vector_version()');
    return results[0].rows[0][0];
  }
};
`,
  'testing.js': `import { sqliteaiFactory } from '${ADAPTER}/testing';
import { Note } from './note.js';

globalThis.consumer = {
  async write(title) {
    const adapter = await sqliteaiFactory.createAdapter({ entities: [Note], persistent: true });
    const note = new Note();
    note.title = title;
    await note.save();
    await adapter.rx.disconnect('sqliteai');
    sqliteaiFactory.cleanupAdapter(adapter);
    return note.title;
  }
};
`
};

/** 在一个浏览器上下文里走完全部场景。 */
const verify = async (context, mode, origin) => {
  const page = await context.newPage();
  const call = (method, ...args) => callConsumer(page, mode, method, ...args);

  await openConsumer(page, origin);
  assert.deepEqual(await call('write', mode), [mode], `${mode}: 内存库没有读回写入的行`);
  assert.match(await call('vectorVersion'), /^\d+\.\d+\.\d+$/, `${mode}: 上游的向量函数不可用`);

  const url = `${origin}?worker`;
  await openConsumer(page, url);
  assert.deepEqual(await call('write', mode), [mode], `${mode}: Worker 里的 OPFS 库没有读回写入的行`);
  assert.deepEqual(await call('reconnect'), [mode], `${mode}: 断开重连后没有读回写入的行`);
  await openConsumer(page, url);
  assert.deepEqual(await call('read'), [mode], `${mode}: 刷新页面后没有读回写入的行`);

  if (mode !== 'dev') return;
  await openConsumer(page, `${origin}testing.html`);
  assert.equal(await call('write', mode), mode, `${mode}: /testing 入口的持久档打不开库`);
};

await verifyViteConsumer({
  name: 'sqliteai-worker-consumer',
  packages: {
    [ADAPTER]: 'packages/rx-adapter-sqliteai',
    comlink: 'packages/rx-adapter-sqliteai/node_modules/comlink'
  },
  files: APP_FILES,
  config: VITE_CONFIG,
  verify
});
