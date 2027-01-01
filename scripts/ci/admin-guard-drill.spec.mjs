import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

/**
 * 误授权演练（ADMIN-US-279）只在部署验收工作流里跑：它对整个栈误授权，不能并进 PR 的全栈用例。工作流只手动触发，
 * 接线断了平时没有任何一处会红。
 */
const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/admin-deploy-acceptance.yml');

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = name => {
  const block = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};
const jobName = name => jobBlock(name).match(/^ {4}name: (.+)$/m)?.[1];

test('部署验收工作流有一个单独的 job 跑误授权演练，失败时留下用例结果', () => {
  const steps = jobBlock('guard').split(/^ {6}- /m);
  assert.ok(steps.some(step => step.includes('nx run rx-admin-template-fullstack-e2e:e2e:guard ')));
  const upload = steps.find(step => step.includes('actions/upload-artifact@'));
  assert.match(upload, /^ {8}if: \$\{\{ failure\(\) \}\}$/m);
  assert.match(upload, /^ {10}path: rx-admin-template\/apps\/fullstack-e2e\/test-results$/m);
});

test('演练与部署验收各用各的 runner，谁也不等谁', () => {
  for (const name of ['deploy', 'guard']) assert.doesNotMatch(jobBlock(name), /^ {4}needs:/m);
  assert.ok(!jobBlock('deploy').includes('e2e:guard'), '演练对整个栈误授权，不能跟部署验收共用一台机器');
});

test('可以只跑演练或只跑部署验收，两种触发互不取消；不选时两个都跑', () => {
  assert.match(workflow, /^ {6}job:\n(?: {8}.*\n)*? {8}default: all\n {8}options: \[all, deploy, guard\]$/m);
  assert.match(jobBlock('deploy'), /^ {4}if: \$\{\{ inputs\.job != 'guard' \}\}$/m);
  assert.match(jobBlock('guard'), /^ {4}if: \$\{\{ inputs\.job != 'deploy' \}\}$/m);
  assert.match(workflow, /^concurrency:\n {2}group: .*\$\{\{ inputs\.job \}\}$/m);
});

test('演练的 Nx 目标打开误授权开关，只跑 guard 项目', async () => {
  const { targets } = JSON.parse(await read('rx-admin-template/apps/fullstack-e2e/project.json'));
  const { guard } = targets.e2e.configurations;
  assert.equal(guard.env.ADMIN_E2E_GUARD, '1');
  assert.equal(guard.command, 'rx-admin-collaboration-e2e run --project=guard');
});

test('发版检查要求部署验收与误授权演练都在候选提交上跑过，少跑一个也算缺', async () => {
  const { platform } = JSON.parse(await read('requirements/downstream-repositories.json'));
  const check = platform.checks.find(item => item.workflow === 'admin-deploy-acceptance.yml');
  assert.deepEqual(check.jobs, [jobName('deploy'), jobName('guard')]);
  assert.equal(check.skippable, undefined);
});
