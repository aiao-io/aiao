/**
 * `model-initial-chunk.mjs` 自己的单测：用几种形态的小产物钉住判据。
 *
 * 夹具在临时目录里现搭，每个用例的模块结构就写在用例里。
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { auditModelPackage } from './model-initial-chunk.mjs';

const root = await mkdtemp(path.join(tmpdir(), 'rx-model-initial-chunk-spec-'));
after(() => rm(root, { force: true, recursive: true }));

const MODULES = {
  'package.json': '{ "type": "module", "sideEffects": false }',
  'cn.js': 'export const cn = value => String(value);\n',
  'messages.js': "export const messages = ['hello'];\n",
  'table.js': "import * as VTable from '@visactor/vtable';\nexport const setup = () => VTable.register;\n",
  'headless.js': "export { messages } from './messages.js';\n"
};
const STAR = "export * from './cn.js';\nexport * from './messages.js';\nexport * from './table.js';\n";

const write = async (name, files) => {
  const dir = path.join(root, name);
  await mkdir(dir);
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(dir, file), content);
  return { entry: path.join(dir, 'index.js'), headlessEntry: path.join(dir, 'headless.js') };
};

const core = await write('core', { ...MODULES, 'index.js': STAR });

const audit = async (name, files) =>
  auditModelPackage({ name, core, ...(await write(name, { ...MODULES, 'index.js': STAR, ...files })) });

test('入口只有 export * 时，首屏只有用到的模块，VTable 留在懒加载分包', async () => {
  assert.ok((await audit('star', {})) > 0);
});

test('入口写成导入再具名导出时，VTable 进首屏，判红', async () => {
  const index =
    "import { cn } from './cn.js';\nimport { messages } from './messages.js';\nimport { setup } from './table.js';\n" +
    'export { cn, messages, setup };\n';
  await assert.rejects(audit('named', { 'index.js': index }), /静态引用了 @visactor\/vtable；.*必须只有 `export \*`/);
});

test('整包合成一个文件时，VTable 进首屏，判红', async () => {
  const index = MODULES['table.js'] + MODULES['cn.js'] + MODULES['messages.js'];
  await assert.rejects(audit('single', { 'index.js': index }), /静态引用了 @visactor\/vtable/);
});

test('VTable 没进首屏、但带上了用不到的模块时，判红', async () => {
  const files = {
    'light.js': "import { cn } from './cn.js';\nimport { messages } from './messages.js';\nexport { cn, messages };\n",
    'index.js': "export * from './light.js';\nexport * from './table.js';\n"
  };
  await assert.rejects(audit('partial', files), /首屏多带了 1 个用不到的模块/);
});

test('VTable 经核心包的产物带进来时，判红', async () => {
  const heavyCore = await write('heavy-core', {
    ...MODULES,
    'index.js': MODULES['table.js'] + MODULES['cn.js'] + MODULES['messages.js']
  });
  const files = await write('binding', {
    ...MODULES,
    'cn.js': "export { cn } from '@aiao/rx-model';\n",
    'table.js': "import { setup } from '@aiao/rx-model';\nexport const Table = () => setup();\n",
    'index.js': STAR
  });
  await assert.rejects(auditModelPackage({ name: 'binding', core: heavyCore, ...files }), /@visactor\/vtable/);
});

test('两个来源公开了同名的不同符号时，判红', async () => {
  await assert.rejects(
    audit('ambiguous', { 'index.js': `${STAR}export * from '@aiao/rx-model';\n` }),
    /Ambiguous import "cn"/
  );
});

test('懒加载一侧不再引用 VTable 时判红，不留空断言', async () => {
  await assert.rejects(audit('unused', { 'table.js': 'export const setup = () => 1;\n' }), /判据已经失效/);
});

test('缺产物时报错，不跳过', async () => {
  const missing = { entry: path.join(root, 'none/index.js'), headlessEntry: path.join(root, 'none/headless.js') };
  await assert.rejects(auditModelPackage({ name: 'missing', core, ...missing }), /请先构建四个模型包/);
});
