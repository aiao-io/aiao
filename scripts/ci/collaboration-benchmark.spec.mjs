import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

/**
 * 协作包的两项基准（容量与 Edge Function 资源）归基准工作流：报告由它产出、作为制品留存；部署验收与收集证据都不再要它们（US-605）。
 * 两个工作流都只手动触发，接线断了平时没有任何一处会红。
 */
const workflow = name => readFile(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
const benchmarks = ['benchmark-growth', 'benchmark-edge'];

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = (source, name) => {
  const block = source.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};

/** job 里含 `marker` 的那一步（`      - ` 开头的一块）。 */
const stepWith = (job, marker) => {
  const step = job.split(/^ {6}- /m).find(block => block.includes(marker));
  assert.ok(step, `缺少含 ${marker} 的步骤`);
  return step;
};

test('基准工作流跑协作包的两项基准，各写一份报告并作为制品留存', async () => {
  const job = jobBlock(await workflow('admin-benchmark.yml'), 'collaboration');
  const upload = stepWith(job, 'actions/upload-artifact@');
  assert.match(upload, /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
  for (const target of benchmarks) {
    const step = stepWith(job, `nx run rx-collaboration:${target} `);
    const report = `${target}.json`;
    assert.ok(step.includes(`BENCH_OUT: \${{ github.workspace }}/${report}\n`), `${target} 没有写出 ${report}`);
    assert.ok(upload.includes(`            ${report}\n`), `制品里没有 ${report}`);
  }
  // 两份报告互不依赖：容量基准失败时 Edge 基准照跑
  assert.match(stepWith(job, 'rx-collaboration:benchmark-edge'), /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
});

test('只跑协作包的两项基准时不起规模复测，也不取消同一分支上正在跑的规模复测', async () => {
  const source = await workflow('admin-benchmark.yml');
  assert.match(source, /^ {6}job:\n(?: {8}.*\n)*? {8}options: \[all, scale, collaboration\]$/m);
  assert.match(jobBlock(source, 'scale'), /^ {4}if: \$\{\{ inputs\.job != 'collaboration' \}\}$/m);
  assert.match(jobBlock(source, 'collaboration'), /^ {4}if: \$\{\{ inputs\.job != 'scale' \}\}$/m);
  assert.match(source, /^concurrency:\n {2}group: .*\$\{\{ inputs\.job \}\}$/m);
});

test('两项基准的 Nx 目标还在，脚本照 BENCH_OUT 写报告', async () => {
  const root = new URL('../../packages/rx-collaboration/', import.meta.url);
  const { targets } = JSON.parse(await readFile(new URL('project.json', root), 'utf8'));
  for (const target of benchmarks) {
    const script = targets[target]?.options.command.match(/^node (scripts\/[\w-]+\.mjs)$/)?.[1];
    assert.ok(script, `rx-collaboration 没有 ${target}`);
    assert.match(await readFile(new URL(script, root), 'utf8'), /writeFile\(process\.env\['BENCH_OUT'\]/);
  }
});

test('发版检查要求协作包的两项基准在候选提交上跑过，规模复测没跑不算缺', async () => {
  const list = JSON.parse(
    await readFile(new URL('../../requirements/downstream-repositories.json', import.meta.url), 'utf8')
  );
  const check = list.platform.checks.find(({ workflow: name }) => name === 'admin-benchmark.yml');
  assert.ok(check, '发版检查没有要求 admin-benchmark.yml');
  const source = await workflow('admin-benchmark.yml');
  const jobName = job => jobBlock(source, job).match(/^ {4}name: (.+)$/m)?.[1];
  assert.deepEqual(check.jobs, [jobName('collaboration')]);
  assert.deepEqual(check.skippable, [jobName('scale')]);
});

test('部署验收不跑协作包的基准', async () => {
  const source = await workflow('admin-deploy-acceptance.yml');
  for (const target of benchmarks) assert.ok(!source.includes(target), `部署验收里还有 ${target}`);
});
