import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { product } from './fixture.testing.mjs';
import { climbLess, hoist, stripPrefix } from './hoist.mjs';
import { writeTree } from './tree.mjs';

// 在 git 钩子里跑时环境里有 GIT_DIR，下面的 git add 与 commit 会落到真实仓库
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

const text = (files, file) => files.get(file);
const read = (files, file) => JSON.parse(files.get(file));

describe('产品根提到仓库根（T31）', () => {
  it('去掉仓库根路径里的产品目录名，不动项目名、单独的目录名与用例里的绝对路径', () => {
    for (const [before, after] of [
      ['"{workspaceRoot}/rx-admin-template/apps/**/*"', '"{workspaceRoot}/apps/**/*"'],
      ['node rx-admin-template/deploy/a.mjs', 'node deploy/a.mjs'],
      ["'../../../coverage/rx-admin-template/apps/x'", "'../../../coverage/apps/x'"],
      ['{{ EDITOR_ROOT }}rx-admin-template/README.md', '{{ EDITOR_ROOT }}README.md'],
      ['vscode://file/work/rx%20product/rx-admin-template/README.md', 'vscode://file/work/rx%20product/README.md'],
      ['"{workspaceRoot}/rx-admin-template/*/README.md"', '"{workspaceRoot}/*/README.md"']
    ])
      assert.equal(stripPrefix(before), after);
    for (const kept of [
      'dist/apps/rx-admin-template-angular',
      'pnpm nx run rx-admin-template:test',
      '产品根 `rx-admin-template/`。',
      "'/repo/rx-admin-template/deploy'"
    ])
      assert.equal(stripPrefix(kept), kept);
  });

  it('正好爬到旧仓库根的相对路径少爬一层；指向平台源码的留给 T32，没爬出产品根的不动', () => {
    for (const [file, before, after] of [
      ['apps/react/a.mjs', "'../../../eslint.config.mjs'", "'../../eslint.config.mjs'"],
      [
        'apps/react/a.json',
        '"node ../../../node_modules/x --outDir ../../../dist/y"',
        '"node ../../node_modules/x --outDir ../../dist/y"'
      ],
      ['apps/react/a.mjs', '`../../../dist/${name}`', '`../../dist/${name}`'],
      ['deploy/scripts/lib/paths.mjs', "resolve(here, '../../../..')", "resolve(here, '../../..')"],
      ['project.json', '"../node_modules/nx"', '"./node_modules/nx"'],
      ['project.json', '--artifact ../dist/apps', '--artifact ./dist/apps']
    ])
      assert.equal(climbLess(before, file), after);
    for (const [file, kept] of [
      ['apps/react/a.mjs', "'../../../packages/rx-admin/src/bootstrap.ts'"],
      ['apps/react/src/a.mjs', "'../../../schema/a.json'"],
      ['apps/react/a.mjs', "'../../packages/orders'"],
      ['scripts/a.spec.mjs', "'见 [D-01](../../decisions.md)'"]
    ])
      assert.equal(climbLess(kept, file), kept);
  });

  it('产品根的命令在仓库根运行，工作流、根文档与只管格式的配置不算产品代码', () => {
    const files = hoist(product());
    const { targets, namedInputs, $schema } = read(files, 'project.json');
    assert.equal($schema, './node_modules/nx/schemas/project-schema.json');
    assert.equal(targets['deploy-test'].options.cwd, '.');
    for (const excluded of [
      '.github/**/*',
      '*.md',
      'vendor/README.md',
      'LICENSE',
      'scripts/ci/**/*',
      '.prettierrc',
      '.prettierignore',
      '.editorconfig',
      '.gitattributes'
    ])
      assert.ok(namedInputs.production.includes(`!{projectRoot}/${excluded}`), excluded);
    assert.equal(read(files, 'apps/angular/tsconfig.app.json').compilerOptions.rootDir, '../..');
    assert.equal(read(files, 'apps/angular/project.json').sourceRoot, 'apps/angular/src');
  });

  it('文档、部署证据与商城旧版文件的来源不在这一步改，只在本仓库有用的检查也不改', () => {
    const [before, after] = [product(), hoist(product())];
    for (const file of [
      'README.md',
      'deploy/evidence/2026/run.json',
      'packages/shop-server/tests/fixtures/shop-releases/releases.json',
      'scripts/boundary/references.mjs',
      'scripts/check-boundary.mjs',
      'scripts/standalone/check.mjs'
    ])
      assert.equal(text(after, file), text(before, file), file);
  });

  it('对同样的内容重跑，结果逐字相同', () => {
    assert.deepEqual(hoist(product()), hoist(product()));
  });

  it('提上去之后 gitState() 查整个仓库：有没提交的改动就是 dirty，不再按目录名查', async () => {
    const files = hoist(product());
    const root = await mkdtemp(path.join(os.tmpdir(), 'standalone-hoist-'));
    const git = (...args) =>
      execFileSync(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@localhost', '-c', 'commit.gpgsign=false', ...args],
        {
          cwd: root
        }
      );
    try {
      await writeTree(root, files);
      git('init', '-q');
      git('add', '.');
      git('commit', '-qm', 'a', '--no-verify');
      const { gitState } = await import(pathToFileURL(path.join(root, 'deploy/scripts/lib/stack.mjs')).href);
      assert.equal((await gitState()).dirty, false);
      await writeFile(path.join(root, 'apps/new.txt'), '');
      const state = await gitState();
      assert.equal(state.dirty, true);
      assert.match(state.commit, /^[0-9a-f]{40}$/);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('补上只在新仓库成立的 gitState() 用例：这一步改了它，漏改时查不到东西也不报错', () => {
    assert.match(text(hoist(product()), 'deploy/scripts/git-state.spec.mjs'), /gitState/);
  });

  it('gitState() 是最后一处用到的导入时一起去掉，lint 不会因为没用到的名字变红', () => {
    const stack = text(hoist(product()), 'deploy/scripts/lib/stack.mjs');
    assert.doesNotMatch(stack, /workspaceRoot|collaborationRoot/);
    assert.match(stack, /shopRoot/);
  });
});
