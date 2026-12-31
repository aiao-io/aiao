import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { frameworks, productRoot, storefrontPath } from './lib/paths.mjs';
import { checkAdminIsolation, storefrontLeaks, storefrontMarkers } from './lib/stack.mjs';

/** 安装好的协作包的目录。 */
const collaboration = path.dirname(createRequire(import.meta.url).resolve('@aiao/rx-collaboration/package.json'));
/** 管理端外壳的 Service Worker：原样拷进三端产物，注释里提到 `/shop/` 与用户端，干净的产物也带着它。 */
const adminServiceWorker = path.join(collaboration, 'public', 'collaboration-sw.js');

/** 写一个文件（目录按需建好）。 */
async function put(root, file, content) {
  await mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await writeFile(path.join(root, file), content);
}

/** 一个干净的管理端发布目录：首页、脚本、样式、Web 应用清单、外壳的 Service Worker 与 sqlite-wasm。 */
async function adminRoot(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'admin-isolation-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await put(root, 'index.html', '<!doctype html><base href="/" /><script src="main-ABC.js" type="module"></script>');
  await put(
    root,
    'main-ABC.js',
    'fetch("/collaboration-api/config");navigator.serviceWorker.register("collaboration-sw.js");'
  );
  await put(root, 'assets/styles-DEF.css', '.workbench{display:grid}');
  await put(root, 'manifest.webmanifest', '{"name":"管理端"}');
  await put(root, 'sqlite-wasm/wa-sqlite-async.wasm', Buffer.from([0, 97, 115, 109]));
  await copyFile(adminServiceWorker, path.join(root, 'collaboration-sw.js'));
  return root;
}

/** 目录（或单个文件）下的全部文件；`*.spec.*` 不进产物，跳过；`skip` 里的目录整个跳过。 */
async function sourceFiles(entry, skip = []) {
  if ((await stat(entry)).isFile()) return [entry];
  const entries = await readdir(entry, { recursive: true, withFileTypes: true });
  return entries
    .filter(item => item.isFile() && !item.name.includes('.spec.'))
    .map(item => path.join(item.parentPath, item.name))
    .filter(file => !skip.some(dir => file.startsWith(`${dir}${path.sep}`)));
}

/** 一组源码里出现的标记（文件相对产品根）。 */
async function markersIn(files) {
  const found = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const marker of storefrontMarkers)
      if (text.includes(marker)) found.push({ file: path.relative(productRoot, file), marker });
  }
  return found;
}

describe('管理端产物里没有用户端的代码（ADMIN-US-283 AC#11，第 7 步对预览、第 8 步对当前版本）', () => {
  it('干净的管理端发布目录（带着原样拷进来的外壳 Service Worker）：通过，报出扫过的文件数', async t => {
    const root = await adminRoot(t);
    assert.deepEqual(await checkAdminIsolation(root), { files: 5, isolation: 'ok' });
  });

  it('脚本里有用户端的标记：失败，写明文件与标记', async t => {
    const root = await adminRoot(t);
    await put(root, 'assets/chunk-XYZ.js', 'e.rpc("storefront_place_order",{p_order:o})');
    assert.deepEqual((await storefrontLeaks(root)).leaks, [
      { file: path.join('assets', 'chunk-XYZ.js'), marker: 'storefront_place_order' }
    ]);
    await assert.rejects(checkAdminIsolation(root), error => {
      assert.match(error.message, /管理端产物.*里有用户端的代码/);
      assert.ok(error.message.includes(`${path.join('assets', 'chunk-XYZ.js')}（storefront_place_order）`));
      return true;
    });
  });

  it('用户端的文件拷进了管理端产物：按文件名认出', async t => {
    const root = await adminRoot(t);
    await put(root, 'storefront-sw.js', '');
    await assert.rejects(checkAdminIsolation(root), /storefront-sw\.js（storefront-sw\.js）/);
  });

  it('站点根下用户端自己的子路径目录不扫，更深处同名的目录照扫', async t => {
    const root = await adminRoot(t);
    const nested = storefrontPath.replaceAll('/', '');
    await put(root, `${nested}/index.html`, '<base href="/shop/" /><script src="main-SF.js"></script>');
    await put(
      root,
      `${nested}/main-SF.js`,
      'e.rpc("storefront_place_order");localStorage.getItem("aiao.storefront.pending-add")'
    );
    await put(root, `${nested}/storefront-sw.js`, 'const PREFIX = "storefront-shell-v1";');
    assert.deepEqual(await checkAdminIsolation(root), { files: 5, isolation: 'ok' });
    await put(root, `assets/${nested}/chunk.js`, '"storefront_cart_items"');
    assert.deepEqual((await storefrontLeaks(root)).leaks, [
      { file: path.join('assets', nested, 'chunk.js'), marker: 'storefront_cart_items' }
    ]);
  });

  it('wasm、图片、字体等二进制文件不读', async t => {
    const root = await adminRoot(t);
    const marker = Buffer.from('storefront_place_order storefront-shell');
    for (const file of [
      'sqlite-wasm/extra.wasm',
      'media/logo.png',
      'assets/icon.svg',
      'assets/font.woff2',
      'favicon.ico'
    ])
      await put(root, file, marker);
    assert.deepEqual(await checkAdminIsolation(root), { files: 5, isolation: 'ok' });
  });

  it('一个可扫描的文件都没有：失败（空目录证明不了什么）', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'admin-isolation-empty-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await put(root, 'sqlite-wasm/wa-sqlite-async.wasm', Buffer.from([0, 97, 115, 109]));
    await assert.rejects(checkAdminIsolation(root), /没有可核对的文件/);
  });
});

describe('用户端的标记只属于用户端', () => {
  it('管理端三端与订单包的源码、协作包编译后的客户端与共享代码、管理端外壳的 Service Worker 里都没有任何一个标记', async () => {
    const collaborationCode = path.join(collaboration, 'dist');
    // 服务端认得用户端的数据；`package` 与 `tarball` 是本仓库里打包命令的暂存目录，不是这次的构建产物
    const skipped = ['server', 'package', 'tarball'].map(name => path.join(collaborationCode, name));
    const roots = [
      ...frameworks.flatMap(framework =>
        ['src', 'index.html', 'app.config.json'].map(entry => path.join(productRoot, 'apps', framework, entry))
      ),
      path.join(productRoot, 'apps', 'angular', 'public'),
      path.join(productRoot, 'packages', 'orders', 'src'),
      collaborationCode,
      adminServiceWorker
    ];
    const files = [];
    for (const root of roots) files.push(...(await sourceFiles(root, skipped)));
    assert.ok(files.length > 100, `管理端源码的文件太少（${files.length}），路径可能不对`);
    assert.deepEqual(await markersIn(files), []);
  });

  it('每个标记都在用户端打进产物的源码里（src、public 与 app.config.json），标记不会过时', async () => {
    const storefront = path.join(productRoot, 'apps', 'storefront');
    const files = [];
    for (const entry of ['src', 'public', 'app.config.json'])
      files.push(...(await sourceFiles(path.join(storefront, entry))));
    const found = new Set((await markersIn(files)).map(item => item.marker));
    assert.deepEqual(
      storefrontMarkers.filter(marker => !found.has(marker)),
      []
    );
  });
});
