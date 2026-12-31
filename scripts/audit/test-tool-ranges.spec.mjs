/**
 * 发布包声明测试工具（vitest、Playwright、DOM 模拟库等）时不许锁死一个版本。
 *
 * 使用方的测试工具版本归使用方定。锁死之后有两种坏法：
 * - 写在 `peerDependencies` 里（哪怕标了可选）：装着别的版本的应用，npm 与开了严格 peer 的 pnpm 直接拒绝安装，
 *   即使它从不导入 `/testing` 入口；
 * - 写在 `dependencies` 里：多装出一份，共享套件的 `expect` 登记到那一份上，不在使用方正在跑的那一份里。
 *
 * `@nx/dependency-checks` 只要求范围包含工作区装的版本，它的自动修复却照抄根 package.json 的精确版本号，
 * 所以 lint 是绿的也可能又锁死，要单独查。范围能不能用由发布消费门禁的 `testing-vitest-*` 组合实装实跑。
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import semver from 'semver';
import { scanPackages } from './lib/package-discovery.mjs';

const TEST_TOOL = /^(?:vitest|@vitest\/.+|playwright(?:-core)?|@playwright\/.+|happy-dom|jsdom|@testing-library\/.+)$/;

/** 使用方安装时会生效的依赖字段；`devDependencies` 只在本仓库里装，锁死没有影响。 */
const INSTALLED_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];

/** `||` 隔开的任何一段只认一个版本，就算锁死。 */
const pinsOneVersion = range =>
  new semver.Range(range).set.some(comparators =>
    comparators.every(comparator => comparator.operator === '' && comparator.value !== '')
  );

const testToolRanges = manifest =>
  INSTALLED_FIELDS.flatMap(field =>
    Object.entries(manifest[field] ?? {})
      .filter(([name]) => TEST_TOOL.test(name))
      .map(([name, range]) => ({ label: `${manifest.name} ${field}.${name}`, range }))
  );

test('只认一个版本的范围判得出来', () => {
  for (const range of ['4.1.11', '=4.1.11', 'v4.1.11', '4.1.11 || 5.1.2', '^4.1.0 || 5.1.2'])
    assert.ok(pinsOneVersion(range), `${range} 应判为锁死`);
  for (const range of ['^4.1.0 || ^5.0.0', '~4.1.0', '4.x', '>=4.1.0 <6', '*'])
    assert.ok(!pinsOneVersion(range), `${range} 不该判为锁死`);
});

test('发布包不把测试工具锁死在一个版本', () => {
  const declared = scanPackages(new URL('../../packages/', import.meta.url)).flatMap(({ manifest }) =>
    testToolRanges(manifest)
  );
  assert.ok(declared.length > 0, '没有扫到任何测试工具声明，检查的字段或名字写错了');
  assert.deepEqual(
    declared.filter(({ range }) => pinsOneVersion(range)).map(({ label, range }) => `${label}: ${range}`),
    []
  );
});
