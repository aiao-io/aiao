import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { packages } from './fixture.testing.mjs';
import { compiledProblems, installedProblems, lockProblems, styleProblems } from './installed.mjs';

const lock = (...keys) => `---
lockfileVersion: "9.0"
packages:
  "@pnpm/exe.darwin-arm64@12.16.1":
    os: [darwin]
snapshots:
---
lockfileVersion: '9.0'

importers:

  .:
    devDependencies: {}

packages:

${keys.map(key => `  ${key}:\n    resolution: {integrity: sha512-x}\n`).join('\n')}
snapshots:

  zod@4.0.0: {}
`;
const tarball = name => `'${name}@${packages.get(name).spec}'`;
const root = lock('zod@4.0.0', "'@angular/core@22.3.3'");

describe('锁文件', () => {
  it('平台包都从 tgz 装、第三方依赖与本仓库同版本时没有问题', () => {
    const good = lock(tarball('@aiao/rx'), "'@angular/core@22.3.3'", 'zod@4.0.0');
    assert.deepEqual(lockProblems(good, { packages, root }), []);
  });

  it('同号的平台包从 npm 装到、或者装的是另一份 tgz，都报出来', () => {
    const [npm] = lockProblems(lock("'@aiao/rx@0.0.33'"), { packages, root });
    assert.match(npm, /@aiao\/rx@0\.0\.33 不是平台打出来的那一份/);
    assert.equal(lockProblems(lock("'@aiao/rx@file:../old/aiao-rx-0.0.33.tgz'"), { packages, root }).length, 1);
  });

  it('第三方依赖装到了本仓库没有的版本，报出来', () => {
    assert.deepEqual(lockProblems(lock(tarball('@aiao/rx'), 'zod@4.0.1'), { packages, root }), [
      'pnpm-lock.yaml：zod@4.0.1 在本仓库的锁文件里没有'
    ]);
  });

  it('锁文件里一个平台包都没有，说明没读到东西，不当成通过', () => {
    assert.match(lockProblems(lock('zod@4.0.0'), { packages, root })[0], /没有平台包/);
  });
});

describe('装好的副本', () => {
  /** @type {string} */
  let directory;
  const store = 'copy/node_modules/.pnpm';
  const install = async (key, name) => {
    await mkdir(path.join(directory, store, key, 'node_modules', name), { recursive: true });
    return path.join(directory, store, key, 'node_modules', name);
  };
  before(async () => {
    directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'standalone-installed-')));
  });
  after(() => rm(directory, { recursive: true, force: true }));

  it('同一个平台包装出两份、有链接指到副本外面，都报出来', async () => {
    const copy = path.join(directory, 'copy');
    const rx = await install('@aiao+rx@file+a.tgz_1', '@aiao/rx');
    await mkdir(path.join(copy, 'node_modules/@aiao'), { recursive: true });
    await symlink(rx, path.join(copy, 'node_modules/@aiao/rx'));
    assert.deepEqual(await installedProblems(copy), []);

    await install('@aiao+rx@file+a.tgz_2', '@aiao/rx');
    await mkdir(path.join(directory, 'aiao/packages/rx-admin'), { recursive: true });
    await symlink(path.join(directory, 'aiao/packages/rx-admin'), path.join(copy, 'node_modules/@aiao/rx-admin'));
    const problems = await installedProblems(copy);
    assert.equal(problems.length, 2, problems.join('\n'));
    assert.match(problems[0], /@aiao\/rx 装了 2 份/);
    assert.match(problems[1], /node_modules\/@aiao\/rx-admin 指到副本外面.*packages\/rx-admin/);
  });

  it('应用用到的平台包带着样式而应用没有引入，报出来：构建产物里不引用它，界面会错位，别的检查都看不出', async () => {
    const copy = path.join(directory, 'styled');
    const write = async (file, content) => {
      await mkdir(path.dirname(path.join(copy, file)), { recursive: true });
      await writeFile(path.join(copy, file), typeof content === 'string' ? content : JSON.stringify(content));
    };
    const exported = { '.': './dist/index.js', './index.css': './dist/index.css', './tailwind.css': './tailwind.css' };
    await write('apps/react/package.json', { dependencies: { '@aiao/rx-model-react': '1.0.0', react: '19.0.0' } });
    await write('apps/react/node_modules/@aiao/rx-model-react/package.json', { exports: exported });
    await write('apps/react/src/main.tsx', "import './styles.css';\n");
    await write('apps/react/src/styles.css', "@import '@aiao/rx-model-react/tailwind.css';\n");
    const [missing, ...others] = await styleProblems(copy);
    assert.match(missing, /^apps\/react 没有引入 @aiao\/rx-model-react\/index\.css/);
    assert.deepEqual(others, []);

    await write('apps/react/src/main.tsx', "import '@aiao/rx-model-react/index.css';\nimport './styles.css';\n");
    assert.deepEqual(await styleProblems(copy), []);
  });

  it('类型检查读到了副本外面的文件，报出来；一份记录都没有时不当成通过', async () => {
    const copy = path.join(directory, 'compiled');
    await mkdir(path.join(copy, 'dist/out-tsc'), { recursive: true });
    assert.match((await compiledProblems(copy))[0], /没有找到/);
    const record = fileNames => JSON.stringify({ fileNames });
    const published = path.join(copy, 'node_modules/cliui');
    await mkdir(published, { recursive: true });
    await writeFile(path.join(published, 'a.tsbuildinfo'), record(['../../../../author/a.ts']));
    assert.match((await compiledProblems(copy))[0], /没有找到/, '第三方包随包发出的记录不算');
    await writeFile(
      path.join(copy, 'dist/out-tsc/a.tsbuildinfo'),
      record(['../../src/a.ts', '../../node_modules/b.d.ts'])
    );
    assert.deepEqual(await compiledProblems(copy), []);
    await writeFile(path.join(copy, 'dist/out-tsc/b.tsbuildinfo'), record(['../../../aiao/packages/rx/src/index.ts']));
    const problems = await compiledProblems(copy);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /b\.tsbuildinfo.*aiao\/packages\/rx\/src\/index\.ts/);
  });
});
