import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { findVerifiedRun, verifiedName } from './verified-e2e.mjs';

const TREE = 'a'.repeat(40);
const BASE = 'b'.repeat(40);
const NAME = verifiedName(TREE, BASE);
const REPOSITORY = 1;

const artifact = (run, overrides = {}) => ({
  name: NAME,
  expired: false,
  workflow_run: { id: run, repository_id: REPOSITORY, head_repository_id: REPOSITORY },
  ...overrides
});
const run = overrides => ({
  path: '.github/workflows/pr.yml',
  event: 'pull_request',
  conclusion: 'success',
  repository: { id: REPOSITORY },
  head_repository: { id: REPOSITORY },
  ...overrides
});
/** 假的 GitHub API：产物列表加各轮的详情。 */
const api = (artifacts, runs) => async path => {
  if (path === `actions/artifacts?name=${NAME}&per_page=100`) return { artifacts };
  const id = /^actions\/runs\/(\d+)$/.exec(path)?.[1];
  assert.ok(id && runs[id], `没有预期到的请求 ${path}`);
  return runs[id];
};

test('记录名同时带内容与比较基线，任何一个不同都是另一条记录', () => {
  assert.equal(NAME, `e2e-verified-${TREE}-${BASE}`);
  assert.throws(() => verifiedName('main', BASE), /不是完整的 Git 对象号/);
  assert.throws(() => verifiedName(TREE, ''), /不是完整的 Git 对象号/);
});

test('本仓库 PR 流程全绿的那一轮可以复用', async () => {
  assert.equal(await findVerifiedRun(NAME, api([artifact(7)], { 7: run() })), 7);
});

test('没有记录、记录过期或名字对不上时不复用', async () => {
  assert.equal(await findVerifiedRun(NAME, api([], {})), undefined);
  assert.equal(await findVerifiedRun(NAME, api([artifact(7, { expired: true })], {})), undefined);
  assert.equal(await findVerifiedRun(NAME, api([artifact(7, { name: `${NAME}-x` })], {})), undefined);
});

test('fork 上传的同名记录不算，不去读那一轮', async () => {
  const forged = artifact(7, { workflow_run: { id: 7, repository_id: REPOSITORY, head_repository_id: 2 } });
  assert.equal(await findVerifiedRun(NAME, api([forged], {})), undefined);
});

for (const [why, overrides] of [
  ['那一轮后来失败或还没结束', { conclusion: 'failure' }],
  ['还没结束', { conclusion: null }],
  ['不是 PR 流程', { path: '.github/workflows/codeql.yml' }],
  ['不是 PR 事件', { event: 'workflow_dispatch' }],
  ['代码来自 fork', { head_repository: { id: 2 } }],
  ['来源仓库已删除', { head_repository: null }]
])
  test(`${why}时不复用`, async () => {
    assert.equal(await findVerifiedRun(NAME, api([artifact(7)], { 7: run(overrides) })), undefined);
  });

test('前一条不合格时继续看下一条', async () => {
  const runs = { 7: run({ conclusion: 'failure' }), 8: run() };
  assert.equal(await findVerifiedRun(NAME, api([artifact(7), artifact(8)], runs)), 8);
});

test('流程：PR 在 gate 全部通过之后才留记录，main 只在增量运行时查，跳过的只有 e2e', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci-template.yml', import.meta.url), 'utf8');
  const gate = ci.slice(ci.indexOf('\n  gate:\n'));
  const parity = gate.indexOf('framework-parity.mjs');
  const record = gate.indexOf('name: ${{ needs.setup.outputs.e2e_verified_name }}');
  assert.ok(parity > 0 && record > parity, '留记录要排在三端比对之后');
  assert.match(gate, /if: \$\{\{ success\(\) && inputs\.is_pr && needs\.setup\.outputs\.e2e_verified_name != '' \}\}/);
  assert.match(ci, /E2E_VERIFIED=\$\(node scripts\/ci\/verified-e2e\.mjs --find\)/);
  assert.match(ci, /if \[ "\$IS_PR" != "true" \] && \[ "\$RUN_MODE" = "affected" \]; then\n +E2E_VERIFIED=/);
  // 整仓运行必须真的有 e2e；增量运行跳过 e2e 之后，「一个测试都没算出来」的断言要认得这种情况
  assert.match(gate, /has_e2e\) value="\$\{\{ needs\.setup\.outputs\.has_e2e \}\}"/);
  assert.match(gate, /&& \[ "\$\{\{ needs\.setup\.outputs\.e2e_verified \}\}" != "true" \]/);
});
