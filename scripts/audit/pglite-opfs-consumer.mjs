/**
 * PGlite 适配器 OPFS 模式的使用方检查：用构建产物，在 Vite 开发与生产两种模式下真正打开 `opfs-ahp://` 库。
 *
 * 在工作区外的临时目录里摆出一个 Vite 应用，`@aiao/*` 复制构建产物，第三方依赖复制工作区已装的版本，不下载。
 * 工作区里的应用经 tsconfig paths 直接吃源码，看不出产物里的 Worker 地址对不对，所以要在外面查。
 *
 * 每种模式在 Chromium 里走一遍：
 * 1. 取不到 Worker 或 PGlite 的 WASM 时 `connect()` 报 `WORKER_START_FAILED`；恢复后同一个实例重试成功；
 * 2. 写一行，断开重连后读回来，刷新页面后再读回来；
 * 3. 应用自己传 Worker（Worker 文件只有一行 `import '@aiao/rx-adapter-pglite/worker'`）同样能写能读。
 *
 * 应用的 Vite 配置就是文档里写的那一份，见 website/docs/adapters/pglite.md。
 */

import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { constants, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build, createServer, preview } from 'vite';

const workspaceRoot = process.cwd();
const ADAPTER = '@aiao/rx-adapter-pglite';
/** 各自单独返回 404 的文件；Vite 生产构建会在文件名里加哈希 */
const REQUIRED_FILES = [/\/pglite\.browser\.worker[^/]*\.js/, /\/pglite[^/]*\.wasm/, /\/initdb[^/]*\.wasm/];
/** `page.evaluate` 自己没有时限：`connect()` 若又一直等待，靠它让检查失败，不拖到整个 job 超时。 */
const CALL_TIMEOUT = 60_000;

const VITE_CONFIG = {
  configFile: false,
  logLevel: 'error',
  optimizeDeps: { exclude: [ADAPTER] },
  worker: { format: 'es' }
};

const APP_FILES = {
  'package.json': JSON.stringify({ name: 'pglite-opfs-consumer', private: true, type: 'module' }),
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

const readJson = async file => JSON.parse(await readFile(file, 'utf8'));

/** 从 `from` 往上找依赖的安装目录，与 Node 的查找顺序一致。 */
const findInstalled = async (from, name) => {
  for (let directory = from; ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, 'node_modules', name);
    if (existsSync(candidate)) return realpath(candidate);
    assert.notEqual(directory, path.dirname(directory), `工作区里没有安装 ${name}（${from} 需要它）`);
  }
};

/** 把一个包和它的依赖摆进使用方的 node_modules；`@aiao/*` 只带发布内容，不带源码。 */
const installPackage = async (nodeModules, name, source) => {
  const target = path.join(nodeModules, name);
  if (existsSync(target)) return;
  const manifest = await readJson(path.join(source, 'package.json'));
  await mkdir(target, { recursive: true });
  const copied = name.startsWith('@aiao/') ? ['package.json', 'dist'] : ['.'];
  for (const entry of copied) {
    await cp(path.join(source, entry), path.join(target, entry), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      filter: file => path.relative(source, file).split(path.sep)[0] !== 'node_modules'
    });
  }
  const optional = manifest.peerDependenciesMeta ?? {};
  const required = Object.keys(manifest.peerDependencies ?? {}).filter(peer => !optional[peer]?.optional);
  for (const dependency of [...Object.keys(manifest.dependencies ?? {}), ...required]) {
    await installPackage(nodeModules, dependency, await findInstalled(source, dependency));
  }
};

/** 在一个浏览器上下文里走完全部场景。 */
const verify = async (browser, mode, origin) => {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const call = (method, ...args) =>
      Promise.race([
        page.evaluate(([name, params]) => globalThis.consumer[name](...params), [method, args]),
        delay(CALL_TIMEOUT, undefined, { ref: false }).then(() => assert.fail(`${mode}: ${method}() 一直没有返回`))
      ]);
    const visit = url => page.goto(url).then(() => page.waitForFunction(() => globalThis.consumer !== undefined));

    await visit(origin);
    for (const file of REQUIRED_FILES) {
      await context.route(file, route => route.fulfill({ status: 404, body: 'Not Found' }));
      const failure = await call('connect');
      assert.equal(failure.code, 'WORKER_START_FAILED', `${mode}: ${file} 404 时的结果是 ${JSON.stringify(failure)}`);
      await context.unroute(file);
    }
    assert.equal(await call('connect'), 'connected', `${mode}: 文件恢复后重试没有连上`);

    for (const url of [origin, `${origin}?own-worker`]) {
      await visit(url);
      assert.deepEqual(await call('writeAndReconnect', mode), [mode], `${mode} ${url}: 断开重连后没有读回写入的行`);
      await visit(url);
      assert.deepEqual(await call('read'), [mode], `${mode} ${url}: 刷新页面后没有读回写入的行`);
    }
  } finally {
    await context.close();
  }
  process.stdout.write(`✅ PGlite OPFS 使用方检查通过：Vite ${mode}\n`);
};

const originOf = server => `http://127.0.0.1:${server.httpServer.address().port}/`;

const adapterIndex = await readFile(path.join(workspaceRoot, 'packages/rx-adapter-pglite/dist/index.js'), 'utf8');
assert.ok(
  adapterIndex.includes(`new Worker(new URL('./pglite.browser.worker.js', import.meta.url), {`),
  'dist/index.js 里没有打包工具认得的 Worker 写法'
);

const root = await realpath(await mkdtemp(path.join(tmpdir(), 'rx-pglite-opfs-consumer-')));
const browser = await chromium.launch();
try {
  await installPackage(
    path.join(root, 'node_modules'),
    ADAPTER,
    path.join(workspaceRoot, 'packages/rx-adapter-pglite')
  );
  for (const [file, content] of Object.entries(APP_FILES)) await writeFile(path.join(root, file), content);
  const config = { ...VITE_CONFIG, root };
  const address = { host: '127.0.0.1', port: 0 };

  const devServer = await createServer({ ...config, server: address });
  await devServer.listen();
  await verify(browser, 'dev', originOf(devServer)).finally(() => devServer.close());

  await build(config);
  const previewServer = await preview({ ...config, preview: address });
  await verify(browser, 'build', originOf(previewServer)).finally(() => previewServer.close());
} finally {
  await browser.close();
  await rm(root, { force: true, recursive: true });
}
