/**
 * 打包两张测试专用的页面到 `dist/`，由协作包的 `browser-server.mjs` 按 `e2e-app.mjs` 托管，不发布：
 * - `workbench`：不带框架的协作测试页（`page/`），样式经 Tailwind 命令行生成，另带离线外壳脚本；
 * - `validation`：ADMIN-US-226 的技术验证页（`e2e/validation/page/`）。
 *
 * 两页都带上 sqlite-wasm 的异步构建（IndexedDB 文件系统要用它）。工作区包按包的 exports 解析到各自的 dist，与应用的构建一致。
 */
import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const project = fileURLToPath(new URL('..', import.meta.url));
const collaboration = fileURLToPath(new URL('../../../packages/rx-collaboration/', import.meta.url));
const require = createRequire(import.meta.url);
const sqliteRequire = createRequire(require.resolve('@aiao/rx-adapter-sqlite-wasm'));
const wasm = path.join(path.dirname(sqliteRequire.resolve('@subframe7536/sqlite-wasm')), 'wa-sqlite-async.wasm');

/**
 * 打包一张页面。
 *
 * @param {string} name 产物目录名
 * @param {string} source 页面源码目录，含 `main.ts` 与 `index.html`
 * @returns {Promise<string>} 产物目录
 */
async function page(name, source) {
  const outdir = path.join(project, 'dist', name);
  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });
  const result = await build({
    entryPoints: [path.join(source, 'main.ts')],
    outdir,
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    // 实体类用 TypeScript 的旧式装饰器（工作区 tsconfig.base.json 的 experimentalDecorators）
    tsconfigRaw: { compilerOptions: { experimentalDecorators: true } },
    define: { 'process.env.NODE_ENV': '"production"' },
    metafile: true,
    logLevel: 'warning'
  });
  await copyFile(path.join(source, 'index.html'), path.join(outdir, 'index.html'));
  await copyFile(wasm, path.join(outdir, 'wa-sqlite-async.wasm'));
  const bytes = Object.values(result.metafile.outputs).reduce((total, output) => total + output.bytes, 0);
  const modules = Object.keys(result.metafile.inputs).length;
  console.info(`${name} page: dist/${name} (${(bytes / 1024).toFixed(0)} KiB, ${modules} modules)`);
  return outdir;
}

await page('validation', path.join(project, 'e2e/validation/page'));
const workbench = await page('workbench', path.join(project, 'page'));
await copyFile(path.join(collaboration, 'public/collaboration-sw.js'), path.join(workbench, 'collaboration-sw.js'));
const tailwind = path.join(path.dirname(require.resolve('@tailwindcss/cli/package.json')), 'dist/index.mjs');
await promisify(execFile)(process.execPath, [
  tailwind,
  '--input',
  path.join(project, 'page/styles.css'),
  '--output',
  path.join(workbench, 'styles.css'),
  '--minify'
]);
