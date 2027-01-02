import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanPackages } from './package-discovery.mjs';
import {
  inexactSiblings,
  install,
  nextVersion,
  platformClosure,
  resolveReleaseProjects,
  run,
  writePnpmWorkspace
} from './release-tarballs.mjs';

const workspace = fileURLToPath(new URL('../../../', import.meta.url));

/** 一个临时工作区：`files` 是相对路径到 JSON 内容。 */
async function fixture(t, files) {
  const root = await mkdtemp(path.join(tmpdir(), 'release-tarballs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), JSON.stringify(content));
  }
  return root;
}

test('发布项目按 nx.json 的写法解析：`!` 开头的按项目名排除，发布根取自 nx-release-publish', async t => {
  const root = await fixture(t, {
    'nx.json': { release: { projects: ['packages/*', '!private-one'] } },
    'packages/a/package.json': { name: '@aiao/a', version: '1.0.0' },
    'packages/b/package.json': { name: '@aiao/b', version: '1.0.0' },
    'packages/b/project.json': {
      name: 'b',
      targets: { 'nx-release-publish': { options: { packageRoot: 'dist/{projectRoot}' } } }
    },
    'packages/c/package.json': { name: '@aiao/c', version: '0.0.1', private: true },
    'packages/c/project.json': { name: 'private-one' }
  });
  assert.deepEqual(resolveReleaseProjects(root), [
    { directory: 'packages/a', name: '@aiao/a', version: '1.0.0', packageRoot: 'packages/a' },
    { directory: 'packages/b', name: '@aiao/b', version: '1.0.0', packageRoot: 'dist/packages/b' }
  ]);
});

test('排除了一个不存在的项目就报错：多半是改名之后漏改 nx.json，那个包会被悄悄发出去', async t => {
  const root = await fixture(t, {
    'nx.json': { release: { projects: ['packages/*', '!gone'] } },
    'packages/a/package.json': { name: '@aiao/a', version: '1.0.0' }
  });
  assert.throws(() => resolveReleaseProjects(root), /!gone/);
});

test('本仓库的发布项目正好是 packages/ 下全部不私有的包，协作包不在里面', () => {
  const names = resolveReleaseProjects(workspace).map(project => project.name);
  const published = scanPackages(path.join(workspace, 'packages')).map(record => record.name);
  assert.deepEqual(names.toSorted(), published.toSorted());
  assert.ok(!names.includes('@aiao/rx-collaboration'));
});

test('平台闭包沿依赖与必需的 peer 走到底，可选 peer 不算', async t => {
  const root = await fixture(t, {
    'nx.json': { release: { projects: ['packages/*'] } },
    'packages/a/package.json': {
      name: '@aiao/a',
      version: '1.0.0',
      dependencies: { '@aiao/b': 'workspace:*', pg: '^8.0.0' },
      peerDependencies: { '@aiao/c': 'workspace:*', '@aiao/d': 'workspace:*', rxjs: '^7.0.0' },
      peerDependenciesMeta: { '@aiao/d': { optional: true } }
    },
    'packages/b/package.json': { name: '@aiao/b', version: '1.0.0', peerDependencies: { '@aiao/c': 'workspace:*' } },
    'packages/c/package.json': { name: '@aiao/c', version: '1.0.0' },
    'packages/d/package.json': { name: '@aiao/d', version: '1.0.0' }
  });
  const names = roots => platformClosure(root, roots).map(project => project.name);
  assert.deepEqual(names(['@aiao/a']), ['@aiao/a', '@aiao/b', '@aiao/c']);
  assert.throws(() => names(['@aiao/missing']), /@aiao\/missing/);
});

test('紧挨着的下一个版本：候选版加候选号，正式版加补丁号', () => {
  const expected = { '0.0.33': '0.0.34', '0.1.0-rc.1': '0.1.0-rc.2', '0.1.0': '0.1.1', '1.2.3': '1.2.4' };
  for (const [version, next] of Object.entries(expected)) assert.equal(nextVersion(version), next, version);
});

test('产物里 @aiao/* 的安装边只认本次发布的精确版本，第三方依赖与开发依赖不管', () => {
  const manifest = {
    name: '@aiao/a',
    version: '0.1.0',
    dependencies: { '@aiao/b': '0.1.0', pg: '^8.0.0' },
    optionalDependencies: { '@aiao/c': '0.1.0' },
    peerDependencies: { '@aiao/rx': '0.1.0', rxjs: '^7.0.0' },
    devDependencies: { '@aiao/rx-test': '^0.0.1' }
  };
  assert.deepEqual(inexactSiblings(manifest), []);
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies'])
    for (const range of ['^0.1.0', '~0.1.0', '>=0.1.0', '*', '0.1.1'])
      assert.deepEqual(inexactSiblings({ ...manifest, [field]: { '@aiao/d': range } }), [`${field}.@aiao/d: ${range}`]);
});

/** 打一个最小的包：`source` 是它唯一的模块。 */
async function tinyPackage(root, name, source, dependencies = {}) {
  await mkdir(path.join(root, name, 'package'), { recursive: true });
  const manifest = { name: `@aiao/${name}`, version: '1.0.0', type: 'module', exports: './index.js', dependencies };
  await writeFile(path.join(root, name, 'package/package.json'), JSON.stringify(manifest));
  await writeFile(path.join(root, name, 'package/index.js'), source);
  await run('tar', ['-czf', `${name}.tgz`, '-C', name, 'package'], root, false);
  return `file:${path.join(root, `${name}.tgz`)}`;
}

test('给了 store 时每个包只看得见自己声明的依赖：项目直接装的、别的包带来的都不算', async t => {
  const root = await fixture(t, { 'project/package.json': {} });
  const project = path.join(root, 'project');
  const overrides = {
    '@aiao/carried': await tinyPackage(root, 'carried', 'export default 1;'),
    '@aiao/direct': await tinyPackage(root, 'direct', "export * from '@aiao/carried';", { '@aiao/carried': '^1.0.0' }),
    '@aiao/declared': await tinyPackage(root, 'declared', "export * from '@aiao/direct';", {
      '@aiao/direct': '^1.0.0'
    }),
    '@aiao/uses-direct': await tinyPackage(root, 'uses-direct', "export * from '@aiao/direct';"),
    '@aiao/uses-carried': await tinyPackage(root, 'uses-carried', "export * from '@aiao/carried';")
  };
  // carried 只由 direct 带来；undefined 的字段不会写进 package.json
  const dependencies = { ...overrides, '@aiao/carried': undefined };
  await writeFile(path.join(project, 'package.json'), JSON.stringify({ private: true, dependencies }));
  await writePnpmWorkspace(project, overrides, { store: path.join(root, 'store') });
  assert.deepEqual(await install('pnpm', project), { failed: false, output: '' });

  const load = name =>
    run(process.execPath, ['--input-type=module', '-e', `await import('@aiao/${name}')`], project, false);
  await load('declared');
  await assert.rejects(load('uses-direct'), /Cannot find package '@aiao\/direct'/);
  await assert.rejects(load('uses-carried'), /Cannot find package '@aiao\/carried'/);
});
