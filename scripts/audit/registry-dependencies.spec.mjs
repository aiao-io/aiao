import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';

import { scanPackages } from './lib/package-discovery.mjs';
import { nonRegistryDependencies } from './lib/package-registry.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const specOf = spec => nonRegistryDependencies({ dependencies: { foo: spec } });

test('registry 的版本范围、workspace: 与 npm: 别名都放行', () => {
  for (const spec of [
    '1.3.1',
    '^4.1.0 || ^5.0.0',
    '>=1.2.0 <2',
    '1.x',
    '*',
    '0.1.0-rc.1',
    'workspace:^',
    'workspace:*',
    'workspace:~',
    'workspace:^0.1.0',
    'npm:foo@1.2.3',
    'npm:@scope/foo@^1.2.3'
  ])
    assert.deepEqual(specOf(spec), [], spec);
});

test('网址、git、本地路径、标签与 catalog: 都报出', () => {
  for (const spec of [
    'https://codeload.github.com/rhashimoto/wa-sqlite/tar.gz/2bf1c59d89eb6497535a4217bc62fec68a0bb994',
    'http://example.com/foo.tgz',
    'git+ssh://git@github.com/a/b.git',
    'git+https://github.com/a/b.git#semver:^1.0.0',
    'github:a/b',
    'a/b',
    'file:../foo',
    'link:../foo',
    '../foo',
    'latest',
    '^',
    'catalog:',
    'npm:foo',
    'npm:foo@latest',
    'workspace:../foo'
  ])
    assert.deepEqual(specOf(spec), [`dependencies.foo: ${spec}`], spec);
});

test('使用方会装的三种依赖都查；devDependencies 不会装到使用方，发布的 tgz 里却照样留着，不查', () => {
  const url = 'https://example.com/foo.tgz';
  assert.deepEqual(
    nonRegistryDependencies({
      dependencies: { a: url },
      optionalDependencies: { b: url },
      peerDependencies: { c: url },
      devDependencies: { d: url }
    }),
    [`dependencies.a: ${url}`, `optionalDependencies.b: ${url}`, `peerDependencies.c: ${url}`]
  );
  assert.deepEqual(nonRegistryDependencies({}), []);
});

test('仓库现状：要发布的包都能只从 registry 装齐', () => {
  const packages = scanPackages(path.join(ROOT, 'packages'));
  assert.ok(packages.length > 0);
  assert.deepEqual(
    packages.flatMap(({ name, manifest }) => nonRegistryDependencies(manifest).map(entry => `${name} ${entry}`)),
    []
  );
});
