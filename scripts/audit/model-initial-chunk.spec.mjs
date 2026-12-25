/**
 * `model-initial-chunk.mjs` 自己的单测：用两种形态的小产物钉住判据。
 *
 * 夹具在临时目录里现搭，每个用例的模块结构就写在用例里。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { analyzeInitialChunk, assertVtableStaysLazy } from './model-initial-chunk.mjs';

const root = await mkdtemp(path.join(tmpdir(), 'rx-model-initial-chunk-spec-'));
after(() => rm(root, { force: true, recursive: true }));

const MODULES = {
  'package.json': '{ "type": "module", "sideEffects": false }',
  'messages.js': "export const messages = ['hello'];\n",
  'table.js': "import * as VTable from '@visactor/vtable';\nexport const setup = () => VTable.register;\n",
  'headless.js': "export { messages } from './messages.js';\n"
};

const analyze = async (name, files) => {
  const dir = path.join(root, name);
  await mkdir(dir);
  for (const [file, content] of Object.entries({ ...MODULES, ...files }))
    await writeFile(path.join(dir, file), content);
  return analyzeInitialChunk({
    entry: path.join(dir, 'index.js'),
    headlessEntry: path.join(dir, 'headless.js'),
    lazySymbol: 'setup'
  });
};

test('入口只有 export * 时，VTable 留在懒加载分包', async () => {
  const result = await analyze('star', { 'index.js': "export * from './messages.js';\nexport * from './table.js';\n" });
  assert.deepEqual(result.initialVtable, []);
  assert.deepEqual(result.lazyVtable, ['@visactor/vtable']);
  assertVtableStaysLazy(result);
});

test('入口写成导入再具名导出时，VTable 进首屏，门禁判红', async () => {
  const result = await analyze('named', {
    'index.js':
      "import { messages } from './messages.js';\nimport { setup } from './table.js';\nexport { messages, setup };\n"
  });
  assert.deepEqual(result.initialVtable, ['@visactor/vtable']);
  assert.throws(() => assertVtableStaysLazy(result), /必须只有 `export \*`/);
});

test('整包合成一个文件时，VTable 进首屏，门禁判红', async () => {
  const result = await analyze('single', {
    'index.js': MODULES['table.js'] + MODULES['messages.js'],
    'headless.js': MODULES['messages.js']
  });
  assert.throws(() => assertVtableStaysLazy(result), /@visactor\/vtable/);
});

test('懒加载一侧不再引用 VTable 时判红，不留空断言', async () => {
  const result = await analyze('unused', {
    'index.js': "export * from './messages.js';\nexport * from './table.js';\n",
    'table.js': 'export const setup = () => 1;\n'
  });
  assert.throws(() => assertVtableStaysLazy(result), /判据已经失效/);
});

test('缺产物时报错，不跳过', async () => {
  await assert.rejects(analyze('missing', {}), /请先执行 pnpm nx build rx-model/);
});
