import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { coverageProblems, danglingDependencies, lostTargets } from './targets.mjs';

const projects = {
  web: { targets: { lint: {}, build: {}, serve: {}, 'e2e-ci--a.spec.ts': {} } },
  orders: { targets: { 'test-integration': {} } }
};
const ran = new Set(['web:lint', 'web:build']);
const pending = {
  targets: [{ target: 'orders:test-integration', task: 'T14', reason: '要装商城的表' }],
  excluded: [{ targets: ['serve', 'e2e-ci*'], reason: '不是检查' }]
};

describe('副本里的每个 Nx 目标都有下落', () => {
  it('跑了、登记在等别的任务，或者写明不在这一步，就没有问题', () => {
    assert.deepEqual(coverageProblems(projects, ran, pending), []);
  });

  it('没有跑也没有登记的目标报出来，不默默略过', () => {
    assert.deepEqual(coverageProblems(projects, new Set(['web:lint']), pending), [
      'web:build 没有跑，也没有在 pending.json 里写明为什么'
    ]);
  });

  it('登记的目标改了名或者已经在跑，登记就过时了', () => {
    const renamed = { ...pending, targets: [...pending.targets, { target: 'orders:gone', task: 'T14', reason: 'x' }] };
    assert.deepEqual(coverageProblems(projects, ran, renamed), [
      'pending.json：没有 orders:gone 这个目标，或者它已经在跑'
    ]);
    const idle = { ...pending, excluded: [...pending.excluded, { targets: ['preview'], reason: '不是检查' }] };
    assert.deepEqual(coverageProblems(projects, ran, idle), ['pending.json：没有 preview 这个目标，或者它已经在跑']);
  });

  it('拆出来之后少了的目标报出来，跑的是不带走的脚本的除外：Nx 对不存在的目标不报错，只是不跑', () => {
    const before = {
      ...projects,
      web: {
        targets: {
          ...projects.web.targets,
          typecheck: {},
          'standalone-check': { options: { command: 'node scripts/standalone/check.mjs' } }
        }
      }
    };
    assert.deepEqual(lostTargets(before, projects), ['web:typecheck 在副本里没有了，不会再跑']);
    assert.deepEqual(lostTargets({ gone: { targets: { test: {} } } }, projects), [
      'gone:test 在副本里没有了，不会再跑'
    ]);
  });
});

describe('点了名的前置都在：只要点名的项目还剩一个，Nx 就不说话，少的那个前置悄悄不跑', () => {
  /** web 的 build 写着这些前置，另外有三个项目可以点名。 */
  const withDependencies = (...dependsOn) => ({
    web: { targets: { build: { dependsOn }, lint: {}, 'e2e:react': {} }, implicitDependencies: ['root'] },
    orders: { targets: { build: {}, test: {} } },
    shop: { targets: { build: {} } },
    root: { targets: { 'requirements-check': {} } }
  });

  it('每一种写法点的名都找得到时没有问题；`^` 按依赖关系找，没有点名', () => {
    const graph = withDependencies(
      '^gone',
      { target: 'gone', dependencies: true },
      'lint',
      'e2e:react',
      'orders:build',
      { target: 'lint', params: 'forward' },
      { target: 'requirements-check', projects: 'root' },
      { target: 'build', projects: ['orders', 'shop'] }
    );
    assert.deepEqual(danglingDependencies(graph), []);
  });

  it('点名两个项目，少一个也报：项目没有了，或者它没有这个目标', () => {
    assert.deepEqual(danglingDependencies(withDependencies({ target: 'build', projects: ['orders', 'gone'] })), [
      'web:build 的 dependsOn 点名了 gone:build，副本里没有'
    ]);
    assert.deepEqual(danglingDependencies(withDependencies({ target: 'test', projects: ['orders', 'shop'] })), [
      'web:build 的 dependsOn 点名了 shop:test，副本里没有'
    ]);
  });

  it('自己的目标与写成一串的任务，没有了也报', () => {
    const graph = withDependencies('typecheck', { target: 'prepare' }, 'orders:gone', 'gone:build');
    assert.deepEqual(danglingDependencies(graph), [
      'web:build 的 dependsOn 点名了 typecheck，副本里没有',
      'web:build 的 dependsOn 点名了 prepare，副本里没有',
      'web:build 的 dependsOn 点名了 orders:gone，副本里没有',
      'web:build 的 dependsOn 点名了 gone:build，副本里没有'
    ]);
  });

  it('implicitDependencies 里的项目没有了也报', () => {
    const graph = withDependencies();
    delete graph.root;
    assert.deepEqual(danglingDependencies(graph), ['web 的 implicitDependencies 点名了 root，副本里没有']);
  });
});
