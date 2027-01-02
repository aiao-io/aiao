import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { productRoot, workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { addedText } from './hoist.mjs';
import { assertStandalone, cleanEnvironment, commitAll, createRepository } from './sandbox.mjs';
import { writeTree } from './tree.mjs';

const script = 'scripts/check-boundary.mjs';
const spec = 'scripts/check-boundary.spec.mjs';
/** 越界检查要用的、随模板带走的脚本。 */
const carried = [
  'scripts/boundary/path-expressions.mjs',
  'scripts/boundary/references.mjs',
  'scripts/requirements-consistency.mjs'
];
const target = command => ({ cache: false, options: { command } });
const project = {
  targets: {
    'boundary-check': target(`node ${script}`),
    'boundary-test': target(`node --test ${spec}`),
    test: { dependsOn: ['boundary-check', 'boundary-test'] }
  }
};
const files = new Map([
  ...carried.map(file => [file, readFileSync(path.join(productRoot, file), 'utf8')]),
  ...[script, spec].map(file => [file, addedText(file)]),
  ['project.json', JSON.stringify(project)],
  ['README.md', '# 说明\n\n见[检查](scripts/check-boundary.mjs)。\n'],
  ['deploy/a.mjs', "import '../scripts/check-boundary.mjs';\n"]
]);

/** 一个只有越界检查的新仓库，旁边放着别的文件；依赖只接上扫描要的 TypeScript。 */
async function newRepository(use) {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-boundary-')));
  try {
    assertStandalone(directory);
    const root = path.join(directory, 'work/repository');
    const env = { ...cleanEnvironment(workspaceRoot, root, process.env), NODE_TEST_CONTEXT: undefined };
    await mkdir(path.join(root, 'node_modules'), { recursive: true });
    createRepository(root, env);
    await writeTree(root, new Map([...files, ['.gitignore', 'node_modules\n']]));
    await symlink(
      await realpath(path.join(workspaceRoot, 'node_modules/typescript')),
      path.join(root, 'node_modules/typescript')
    );
    await writeFile(path.join(directory, 'outside.md'), '# 别的仓库\n');
    commitAll(root, env, '新仓库');
    const node = (...args) => spawnSync(process.execPath, args, { cwd: root, env, encoding: 'utf8' });
    await use({ root, node });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

it('随新仓库走的越界检查，自己的用例在新仓库里通过', () =>
  newRepository(async ({ node }) => {
    const { status, stdout } = node('--test', '--test-reporter=tap', spec);
    assert.equal(status, 0, stdout);
    assert.match(stdout, /^# pass [1-9]\d*$/m);
    assert.match(stdout, /^# skipped 0$/m);
  }));

it('加一条离开仓库的引用就变红，目标文件存在也一样：Markdown 链接与代码里的导入', () =>
  newRepository(async ({ root, node }) => {
    const cases = [
      ['README.md', '[数据](../../outside.md)\n', /README\.md:1 指向 \.\.\/\.\.\/outside\.md/],
      ['deploy/a.mjs', "import '../../../outside.md';\n", /deploy\/a\.mjs:1 指向 \.\.\/\.\.\/outside\.md/]
    ];
    for (const [file, text, pattern] of cases) {
      await writeFile(path.join(root, file), text);
      const { status, stderr } = node(script);
      assert.equal(status, 1, file);
      assert.match(stderr, pattern);
      await writeFile(path.join(root, file), files.get(file));
    }
  }));
