/**
 * PGlite 适配器 OPFS 模式的使用方检查：用构建产物，在 Vite 开发与生产两种模式下真正打开 `opfs-ahp://` 库。
 *
 * 应用摆在工作区外的临时目录里，见 `lib/vite-consumer.mjs`。
 *
 * 每种模式在 Chromium 里走一遍：
 * 1. 取不到 Worker 或 PGlite 的 WASM 时 `connect()` 报 `WORKER_START_FAILED`；恢复后同一个实例重试成功；
 * 2. 写一行，断开重连后读回来，刷新页面后再读回来；
 * 3. 应用自己传 Worker（Worker 文件只有一行 `import '@aiao/rx-adapter-pglite/worker'`）同样能写能读。
 *
 * 应用的 Vite 配置就是文档里写的那一份，见 website/docs/adapters/pglite.md。
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { callConsumer, openConsumer, verifyViteConsumer } from './lib/vite-consumer.mjs';

const ADAPTER = '@aiao/rx-adapter-pglite';
/** 各自单独返回 404 的文件；Vite 生产构建会在文件名里加哈希 */
const REQUIRED_FILES = [/\/pglite\.browser\.worker[^/]*\.js/, /\/pglite[^/]*\.wasm/, /\/initdb[^/]*\.wasm/];

const VITE_CONFIG = {
  optimizeDeps: { exclude: [ADAPTER] },
  worker: { format: 'es' }
};

const APP_FILES = {
  'index.html': '<!doctype html>\n<title>consumer</title>\n<script type="module" src="/main.js"></script>\n',
  'own.worker.js': `import '${ADAPTER}/worker';\n`,
  'main.js': `import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '${ADAPTER}';
import { firstValueFrom } from 'rxjs';

const Note = Entity({ name: 'Note', properties: [{ name: 'title', type: PropertyType.string }] })(
  class Note extends EntityBase {}
);

const ownWorker = new URLSearchParams(location.search).has('own-worker');
const rx = new AiaoRx({
  dbName: ownWorker ? 'own-worker' : 'packaged-worker',
  entities: [Note],
  sync: { local: { adapter: 'pglite' }, type: SyncType.None }
});
rx.adapter(
  'pglite',
  db =>
    new AiaoRxAdapterPGlite(db, {
      dataDir: \`opfs-ahp://rx-\${db.config.dbName}\`,
      worker: ownWorker ? () => new Worker(new URL('./own.worker.js', import.meta.url), { type: 'module' }) : undefined
    })
);

const titles = async () => {
  const notes = await firstValueFrom(Note.find({ where: { combinator: 'and', rules: [] } }));
  return notes.map(note => note.title);
};

globalThis.consumer = {
  connect: () => rx.connect('pglite').then(() => 'connected', error => ({ code: error.code, message: error.message })),
  async writeAndReconnect(title) {
    await rx.connect('pglite');
    const note = new Note();
    note.title = title;
    await note.save();
    await rx.disconnect('pglite');
    await rx.connect('pglite');
    return titles();
  },
  async read() {
    await rx.connect('pglite');
    return titles();
  }
};
`
};

/** 在一个浏览器上下文里走完全部场景。 */
const verify = async (context, mode, origin) => {
  const page = await context.newPage();
  const call = (method, ...args) => callConsumer(page, mode, method, ...args);

  await openConsumer(page, origin);
  for (const file of REQUIRED_FILES) {
    await context.route(file, route => route.fulfill({ status: 404, body: 'Not Found' }));
    const failure = await call('connect');
    assert.equal(failure.code, 'WORKER_START_FAILED', `${mode}: ${file} 404 时的结果是 ${JSON.stringify(failure)}`);
    await context.unroute(file);
  }
  assert.equal(await call('connect'), 'connected', `${mode}: 文件恢复后重试没有连上`);

  for (const url of [origin, `${origin}?own-worker`]) {
    await openConsumer(page, url);
    assert.deepEqual(await call('writeAndReconnect', mode), [mode], `${mode} ${url}: 断开重连后没有读回写入的行`);
    await openConsumer(page, url);
    assert.deepEqual(await call('read'), [mode], `${mode} ${url}: 刷新页面后没有读回写入的行`);
  }
};

const adapterIndex = await readFile('packages/rx-adapter-pglite/dist/index.js', 'utf8');
assert.ok(
  adapterIndex.includes(`new Worker(new URL('./pglite.browser.worker.js', import.meta.url), {`),
  'dist/index.js 里没有打包工具认得的 Worker 写法'
);

await verifyViteConsumer({
  name: 'pglite-opfs-consumer',
  packages: { [ADAPTER]: 'packages/rx-adapter-pglite' },
  files: APP_FILES,
  config: VITE_CONFIG,
  verify
});
