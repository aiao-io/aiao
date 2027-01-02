import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { coverageProblems, lostTargets } from './targets.mjs';

const projects = {
  web: { lint: {}, build: {}, serve: {}, 'e2e-ci--a.spec.ts': {} },
  orders: { 'test-integration': {} }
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
        ...projects.web,
        typecheck: {},
        'standalone-check': { options: { command: 'node scripts/standalone/check.mjs' } }
      }
    };
    assert.deepEqual(lostTargets(before, projects), ['web:typecheck 在副本里没有了，不会再跑']);
    assert.deepEqual(lostTargets({ gone: { test: {} } }, projects), ['gone:test 在副本里没有了，不会再跑']);
  });
});
