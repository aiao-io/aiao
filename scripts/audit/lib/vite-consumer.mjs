/**
 * 在工作区外的临时目录里摆一个 Vite 应用，用构建产物在 Chromium 里跑：`pglite-opfs-consumer.mjs` 与
 * `sqliteai-worker-consumer.mjs` 共用。
 *
 * 工作区里的应用经 tsconfig paths 直接吃源码，看不出产物里的 Worker 地址与依赖引用对不对，所以要在外面查。
 * `@aiao/*` 复制构建产物，第三方依赖复制工作区已装的版本，不下载。
 */

import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { constants, existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { build, createServer, preview } from 'vite';

/** `page.evaluate` 自己没有时限：页面里的调用若一直等待，靠它让检查失败，不拖到整个 job 超时。 */
const CALL_TIMEOUT = 60_000;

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

/**
 * 调用页面里 `globalThis.consumer` 上的一个方法。
 *
 * @param {import('@playwright/test').Page} page 已经打开应用的页面
 * @param {string} mode 出错时写在前面的模式名
 * @param {string} method 方法名
 * @param {unknown[]} args 参数，要能序列化
 * @returns {Promise<any>} 方法的返回值
 */
export const callConsumer = (page, mode, method, ...args) =>
  Promise.race([
    page.evaluate(([name, params]) => globalThis.consumer[name](...params), [method, args]),
    delay(CALL_TIMEOUT, undefined, { ref: false }).then(() => assert.fail(`${mode}: ${method}() 一直没有返回`))
  ]);

/**
 * 打开一个地址，等应用把 `globalThis.consumer` 挂好。
 *
 * @param {import('@playwright/test').Page} page 页面
 * @param {string} url 地址
 */
export const openConsumer = (page, url) =>
  page.goto(url).then(() => page.waitForFunction(() => globalThis.consumer !== undefined));

const originOf = server => `http://127.0.0.1:${server.httpServer.address().port}/`;

/**
 * 摆好应用，在 Vite 开发与生产两种模式下各验一遍。
 *
 * @param {object} options
 * @param {string} options.name 应用名，也是临时目录的前缀
 * @param {Record<string, string>} options.packages 应用直接装的包：包名 → 它在工作区里的目录，依赖与必装 peer 一并带上
 * @param {Record<string, string>} options.files 应用的文件：相对路径 → 内容
 * @param {import('vite').InlineConfig} options.config 应用的 Vite 配置，照文档里写的那一份
 * @param {(context: import('@playwright/test').BrowserContext, mode: string, origin: string) => Promise<void>} options.verify
 *   一种模式里的全部场景，每种模式各给一个新的浏览器上下文
 */
export const verifyViteConsumer = async ({ name, packages, files, config: viteConfig, verify }) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), `rx-${name}-`)));
  const browser = await chromium.launch();
  const verifyMode = async (mode, server) => {
    const context = await browser.newContext();
    await verify(context, mode, originOf(server)).finally(() => context.close());
    process.stdout.write(`✅ ${name} 检查通过：Vite ${mode}\n`);
  };
  try {
    for (const [dependency, directory] of Object.entries(packages))
      await installPackage(path.join(root, 'node_modules'), dependency, await realpath(directory));
    const appFiles = { 'package.json': JSON.stringify({ name, private: true, type: 'module' }), ...files };
    for (const [file, content] of Object.entries(appFiles)) await writeFile(path.join(root, file), content);
    const config = { configFile: false, logLevel: 'error', ...viteConfig, root };
    const address = { host: '127.0.0.1', port: 0 };

    // 不监听文件：应用的文件刚写完，迟到的文件事件会让开发服务器刷新页面，打断正在跑的调用
    const devServer = await createServer({ ...config, server: { ...config.server, ...address, watch: null } });
    await devServer.listen();
    await verifyMode('dev', devServer).finally(() => devServer.close());

    await build(config);
    const previewServer = await preview({ ...config, preview: { ...config.preview, ...address } });
    await verifyMode('build', previewServer).finally(() => previewServer.close());
  } finally {
    await browser.close();
    await rm(root, { force: true, recursive: true });
  }
};
