import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allowlist } from './fixture.testing.mjs';
import { applyPending, describePending, evidenceGates, pendingProblems } from './pending.mjs';

const files = () =>
  new Map([
    ['a.spec.ts', "it('读 34 份迁移的说明', () => {});\nit('不看说明', () => {});\n"],
    ['b.spec.mjs', "import './gone.mjs';\n"],
    ['project.json', JSON.stringify({ targets: { test: { dependsOn: [...evidenceGates, 'boundary-test'] } } })]
  ]);
const pending = {
  tests: [
    { file: 'a.spec.ts', test: '份迁移的说明', task: 'T14', reason: '商城目录不随包发布' },
    { file: 'b.spec.mjs', task: 'T14', reason: '引用的脚本不随包发布' }
  ],
  targets: [{ target: 'orders:test-integration', task: 'T14', reason: '要装商城的表' }],
  excluded: [{ targets: ['serve', 'preview'], reason: '启动用的，不是检查' }]
};

describe('因为别的任务没合而跳过的', () => {
  it('逐条跳过写明的用例，整份加载不了的文件从副本里去掉，其余照跑', () => {
    const after = applyPending(files(), pending);
    assert.equal(after.get('a.spec.ts'), "it.skip('读 34 份迁移的说明', () => {});\nit('不看说明', () => {});\n");
    assert.equal(after.has('b.spec.mjs'), false);
  });

  it('AC 证据表的门禁不收跳过的用例，它和核对接线的用例在跳过之前单独跑：跳过之后的 test 不再带，没有跳过的就照旧带着', () => {
    const gatesOf = tests =>
      JSON.parse(applyPending(files(), { ...pending, tests }).get('project.json')).targets.test.dependsOn;
    assert.deepEqual(gatesOf(pending.tests), ['boundary-test']);
    assert.deepEqual(gatesOf([]), [...evidenceGates, 'boundary-test']);

    const renamed = files().set(
      'project.json',
      JSON.stringify({ targets: { test: { dependsOn: ['boundary-test'] } } })
    );
    assert.throws(() => applyPending(renamed, pending), /ac-continuity-check/);
  });

  it('用例改了名、认出不止一条、文件不在了时停下，不会悄悄跳过别的或者什么都没跳过', () => {
    const naming = test => ({ ...pending, tests: [{ ...pending.tests[0], test }] });
    assert.throws(() => applyPending(files(), naming('改了名')), /a\.spec\.ts 里有 0 条.*改了名/);
    assert.throws(() => applyPending(files(), naming('说明')), /有 2 条/);
    assert.throws(() => applyPending(new Map(), pending), /a\.spec\.ts/);
  });

  it('任务在允许清单里已经没有条目，跳过就该去掉', () => {
    assert.deepEqual(pendingProblems(pending, allowlist), []);
    const problems = pendingProblems(pending, []);
    assert.equal(problems.length, 3);
    assert.match(problems[0], /T14 已经做完.*份迁移的说明/);
  });

  it('每一条都要写明任务与原因', () => {
    const tests = [{ file: 'a.spec.ts', test: '份迁移的说明', task: 'T14' }];
    assert.match(pendingProblems({ ...pending, tests }, allowlist)[0], /原因/);
    const excluded = [{ targets: ['serve'] }];
    assert.match(pendingProblems({ ...pending, excluded }, allowlist)[0], /serve：要写明原因/);
  });

  it('列出全部跳过的，按任务分组，连同副本里还缺的文件', () => {
    const text = describePending(pending, allowlist);
    for (const part of [
      '### T14',
      '份迁移的说明',
      '整个文件',
      'orders:test-integration',
      'packages/rx-collaboration/shop',
      '### 不在这一步',
      'serve、preview。启动用的，不是检查'
    ])
      assert.ok(text.includes(part), part);
  });
});
