// ADMIN-US-226 测试专用页的打包：入口 rx-admin-template/apps/fullstack-e2e/e2e/validation/page/main.ts（与 build-edge.mjs 同一个工具），输出到 dist/validation-page/，
// 连同 index.html 与 sqlite-wasm 的异步构建（IndexedDB 文件系统要用它）。只给验证项目用：browser-server.mjs 在
// ADMIN_E2E_VALIDATION=1 时另开端口托管，不进三端产物。工作区包按包的 exports 解析到各自的 dist（与三端构建一致）。
import { build } from 'esbuild';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pageRoot = path.join(here, '../../../rx-admin-template/apps/fullstack-e2e/e2e/validation/page');
export const validationPage = path.join(here, '../dist/validation-page');

await rm(validationPage, { recursive: true, force: true });
await mkdir(validationPage, { recursive: true });
const result = await build({
  entryPoints: [path.join(pageRoot, 'main.ts')],
  outdir: validationPage,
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
await copyFile(path.join(pageRoot, 'index.html'), path.join(validationPage, 'index.html'));
const sqliteRequire = createRequire(createRequire(import.meta.url).resolve('@aiao/rx-adapter-sqlite-wasm'));
const wasm = path.join(path.dirname(sqliteRequire.resolve('@subframe7536/sqlite-wasm')), 'wa-sqlite-async.wasm');
await copyFile(wasm, path.join(validationPage, 'wa-sqlite-async.wasm'));
const bytes = Object.values(result.metafile.outputs).reduce((total, output) => total + output.bytes, 0);
console.info(
  `Validation page: ${path.relative(process.cwd(), validationPage)} (${(bytes / 1024).toFixed(0)} KiB, ` +
    `${Object.keys(result.metafile.inputs).length} modules)`
);
