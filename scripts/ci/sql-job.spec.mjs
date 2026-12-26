import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

/**
 * docker/sql 的用例（`scripts/supabase-*.spec.mjs`）在真 PostgreSQL 上再跑一遍的接线：lint job 的 `pnpm test-scripts`
 * 用 PGlite 跑它们，PGlite 只有一个大版本，Supabase 的项目还有 15 与 17。setup 按任务级 affected 判断要不要跑，
 * 单开的 sql job 在两个版本上先后跑，gate 把它算进必过项。
 */
const workflowFile = new URL('../../.github/workflows/ci-template.yml', import.meta.url);
const workflow = await readFile(workflowFile, 'utf8');

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = name => {
  const block = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};

test('setup 按任务级 affected 判断要不要跑 test-sql，作为 job 输出与运行摘要', () => {
  const setup = jobBlock('setup');
  assert.match(setup, /^ {6}has_sql: \$\{\{ steps\.plan\.outputs\.has_sql \}\}$/m);
  assert.match(setup, /TARGETS=\([^)]*\btest-sql\b[^)]*\)/);
  assert.match(setup, /SQL_JSON=\$\(projects_json test-sql\)/);
  assert.match(setup, /echo "has_sql=\$\(jq -r 'length > 0' <<<"\$SQL_JSON"\)"/);
  assert.match(setup, /echo "\| test-sql \| \$\(jq -r 'length' <<<"\$SQL_JSON"\) \|/);
});

test('sql job 取来发布标签，在 PostgreSQL 15 与 17 上各跑一遍，前一个红了照跑后一个', () => {
  const job = jobBlock('sql');
  assert.match(job, /^ {4}needs: setup$/m);
  assert.match(job, /^ {4}if: needs\.setup\.outputs\.has_sql == 'true'$/m);
  const steps = job.split(/^ {6}- /m);
  const at = marker => {
    const index = steps.findIndex(step => step.includes(marker));
    assert.ok(index > 0, `缺少含 ${marker} 的步骤`);
    return index;
  };
  assert.match(steps[at('git fetch')], /git fetch --no-tags --depth=1 origin '\+refs\/tags\/v\*:refs\/tags\/v\*'$/m);
  for (const [version, port] of [
    [15, 5415],
    [17, 5417]
  ]) {
    assert.match(
      job,
      new RegExp(`^ {6}postgres-${version}:\\n {8}image: postgres:${version}-alpine\\n[\\s\\S]*?'${port}:5432'`, 'm')
    );
    const run = steps[at(`127.0.0.1:${port}/postgres`)];
    assert.match(run, /^ {10}RX_TEST_POSTGRES_URL: postgres:\/\/postgres:postgres@127\.0\.0\.1:\d+\/postgres$/m);
    assert.match(run, /^ {8}run: pnpm exec nx run @aiao\/source:test-sql$/m);
    assert.ok(at('git fetch') < at(`127.0.0.1:${port}/postgres`), '先取标签，再跑用例');
  }
  assert.match(steps[at('127.0.0.1:5417/postgres')], /^ {8}if: success\(\) \|\| failure\(\)$/m);
});

test('test job 跑用例之前也取来发布标签：真客户端的升级用例从已发布的脚本起步', () => {
  const steps = jobBlock('test').split(/^ {6}- /m);
  const fetched = steps.findIndex(step => step.includes('git fetch'));
  const run = steps.findIndex(step => step.includes('scripts/ci/run-test-lane.mjs'));
  assert.ok(fetched > 0 && fetched < run, '先取标签，再跑用例');
  assert.match(steps[fetched], /git fetch --no-tags --depth=1 origin '\+refs\/tags\/v\*:refs\/tags\/v\*'$/m);
});

test('test-sql 跑全部 supabase 用例，不缓存；输入列全了被测的脚本与用例', async () => {
  const { targets } = JSON.parse(await readFile(new URL('../../project.json', import.meta.url), 'utf8'));
  const target = targets['test-sql'];
  assert.equal(target?.options.command, 'node --test "scripts/supabase-*.spec.mjs"');
  assert.equal(target.cache, false);
  assert.deepEqual(target.inputs, [
    '{workspaceRoot}/docker/sql/**/*.sql',
    '{workspaceRoot}/scripts/supabase-*.mjs',
    '{workspaceRoot}/scripts/test-database.testkit.mjs',
    '{workspaceRoot}/scripts/__fixtures__/*.sql'
  ]);
});

test('gate 把 sql 算进必过项，全量模式下必须有它', () => {
  const gate = jobBlock('gate');
  const needs = gate
    .match(/^ {4}needs:\s+\[([^\]]+)\]$/m)?.[1]
    .split(',')
    .map(name => name.trim());
  assert.ok(needs?.includes('sql'), 'gate 的 needs 里没有 sql');
  assert.match(gate, /check sql +"\$\{\{ needs\.sql\.result \}\}"/);
  assert.match(gate, /for flag in [^;]*\bhas_sql\b[^;]*; do/);
  assert.match(gate, /has_sql\) value="\$\{\{ needs\.setup\.outputs\.has_sql \}\}" ;;/);
});

test('文件头的依赖图里画出 sql，与 job 列表一致', () => {
  assert.match(workflow.slice(0, workflow.indexOf('\non:')), /^# {10}├─ sql\b.*┤$/m);
});
