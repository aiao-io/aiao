import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { e2eFixtureMarker, exampleMarker, leaks } from './audit-example-bundle.mjs';

async function build(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'admin-example-bundle-'));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), content);
  }
  return dir;
}

test('产物里没有示例标记：通过', async () => {
  const dir = await build({ 'assets/app.js': 'console.log("workbench-sync-group")', 'index.html': exampleMarker });
  assert.deepEqual(leaks(dir), []);
});

test('任一脚本产物含示例标记（含子目录、单引号写法）：列出该文件', async () => {
  const dir = await build({
    'assets/app.js': 'ok',
    'assets/chunks/late.mjs': `h("div",{"data-example":"sync-group-example"})`,
    'assets/other.js': `x='data-example="sync-group-example"'`
  });
  assert.deepEqual(
    leaks(dir)
      .map(file => path.relative(dir, file))
      .sort(),
    ['assets/chunks/late.mjs', 'assets/other.js']
  );
});

test('脚本产物含全栈用例夹具的开关键（ADMIN-US-242 AC#6，夹具只在用例构建里）：列出该文件', async () => {
  const dir = await build({ 'assets/app.js': 'ok', 'assets/index.js': `localStorage.getItem("${e2eFixtureMarker}")` });
  assert.deepEqual(
    leaks(dir).map(file => path.relative(dir, file)),
    ['assets/index.js']
  );
});

test('构建产物里没有脚本：抛错，不当作通过', async () => {
  const dir = await build({ 'index.html': '<html></html>' });
  assert.throws(() => leaks(dir), /先构建/);
});
