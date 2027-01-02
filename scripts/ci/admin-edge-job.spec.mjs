import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

/**
 * 管理端全栈用例的 Edge 模式进 PR CI 的接线：setup 按任务级 affected 判断要不要跑 `e2e-edge`，单开的 admin-edge job 跑它，
 * gate 把它算进必过项。哪些文件会选中它，见 affected-inputs.spec.mjs。
 */
const read = file => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/ci-template.yml');
const fullstack = JSON.parse(await read('rx-admin-template/apps/fullstack-e2e/project.json'));

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = name => {
  const block = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};

/** 某个 job 里含 `marker` 的那个 step（`      - ` 开头的一块）。 */
const stepWith = (job, marker) => {
  const step = jobBlock(job)
    .split(/^ {6}- /m)
    .find(block => block.includes(marker));
  assert.ok(step, `${job} 缺少含 ${marker} 的步骤`);
  return step;
};

test('e2e-edge 只用 React 一端、带 @edge 的用例，命令入口是 Edge；只构建它用到的那一端', () => {
  const { options, dependsOn, cache } = fullstack.targets['e2e-edge'];
  assert.equal(cache, false);
  assert.equal(options.command, 'rx-admin-collaboration-e2e run --project=react --grep=@edge');
  assert.deepEqual(options.env, { ADMIN_E2E_APP: 'e2e-app.mjs', ADMIN_E2E_COMMANDS: 'edge' });
  assert.deepEqual(
    dependsOn.map(({ target, projects }) => `${projects}:${target}`),
    [
      'rx-collaboration:build',
      'rx-collaboration:build-edge',
      'rx-admin-template-shop-server:build',
      'rx-admin-template-react:build-e2e'
    ]
  );
});

test('setup 按任务级 affected 判断要不要跑，写进 job 输出与运行摘要', () => {
  const setup = jobBlock('setup');
  const targets = setup.match(/TARGETS=\(([\s\S]*?)\)/)[1].split(/\s+/);
  assert.ok(targets.includes('e2e-edge'));
  assert.match(setup, /ADMIN_EDGE_JSON=\$\(projects_json e2e-edge\)/);
  assert.match(setup, /echo "has_admin_edge=\$\(jq -r 'length > 0' <<<"\$ADMIN_EDGE_JSON"\)"/);
  assert.match(setup, /^ {6}has_admin_edge: \$\{\{ steps\.plan\.outputs\.has_admin_edge \}\}$/m);
  assert.match(setup, /\| e2e-edge \| \$\(jq -r 'length' <<<"\$ADMIN_EDGE_JSON"\) \|/);
});

test('合入 main 的内容已经在 PR 上测过时，与别的 e2e 一样不重跑', () => {
  const reused = jobBlock('setup').match(/if \[ "\$E2E_VERIFIED" = "true" \]; then\n([\s\S]*?)\n {10}fi\n/)?.[1];
  assert.match(reused, /^ {12}ADMIN_EDGE_JSON='\[\]'$/m);
});

test('job 先建前置、拉好镜像再跑，失败时留下用例结果', async () => {
  const job = jobBlock('admin-edge');
  assert.match(job, /^ {4}needs: setup$/m);
  assert.match(job, /^ {4}if: needs\.setup\.outputs\.has_admin_edge == 'true'$/m);
  assert.match(job, /^ {4}runs-on: ubuntu-latest$/m);

  const prerequisites = stepWith('admin-edge', './.github/actions/build-task-prerequisites');
  assert.match(prerequisites, /targets: e2e-edge$/m);
  assert.match(prerequisites, /projects: rx-admin-template-fullstack-e2e$/m);

  const fixture = await read('packages/rx-collaboration/src/server/edge-fixture.ts');
  const image = fixture.match(/edgeRuntimeImage = '([^']+)'/)[1];
  const steps = [
    './.github/actions/build-task-prerequisites',
    `docker pull -q ${image}`,
    'pnpm exec nx run rx-admin-template-fullstack-e2e:e2e-edge --output-style=stream'
  ].map(step => job.indexOf(step));
  assert.ok(!steps.includes(-1), `缺步骤，各步的位置：${steps}`);
  assert.deepEqual(
    steps,
    steps.toSorted((a, b) => a - b)
  );

  const upload = stepWith('admin-edge', 'actions/upload-artifact@');
  assert.match(upload, /^ {8}if: \$\{\{ failure\(\) \}\}$/m);
  assert.match(upload, /^ {10}path: rx-admin-template\/apps\/fullstack-e2e\/test-results$/m);
});

/** 一轮各 job 都要跑、也都通过时，gate 读到的取值。 */
const green = {
  'setup.outputs.run_mode': 'affected',
  'setup.outputs.code_changed': 'true',
  'setup.outputs.e2e_verified': 'false'
};

/**
 * 把 gate 的第一个步骤取出来真跑一遍：`${{ needs.… }}` 换成这一轮的取值，没写的 job 结果是 success、`has_*` 是 true。
 *
 * @param {Record<string, string>} [round] 与全绿的一轮不同的取值，键不带 `needs.`
 * @returns {{ ok: boolean, output: string }}
 */
function gate(round = {}) {
  const values = { ...green, ...round };
  const script = stepWith('gate', 'name: Assert all jobs green')
    .split(/^ {8}run: \|\n/m)[1]
    .replace(/\$\{\{ needs\.([\w.-]+) \}\}/g, (_, name) => {
      if (Object.hasOwn(values, name)) return values[name];
      if (name.endsWith('.result')) return 'success';
      assert.match(name, /^setup\.outputs\.has_/, `没有给 ${name} 取值`);
      return 'true';
    });
  assert.ok(!script.includes('${{'), 'gate 的脚本里还有没换掉的表达式');
  const { status, stdout, stderr } = spawnSync('bash', ['-e', '-s'], { input: script, encoding: 'utf8' });
  return { ok: status === 0, output: stdout + stderr };
}

test('gate：全部通过时绿；与这次改动无关、没有要跑时，admin-edge 与 standalone 跳过也绿', () => {
  const passed = gate();
  assert.ok(passed.ok, passed.output);
  for (const job of ['admin-edge', 'standalone']) {
    const skipped = gate({
      [`setup.outputs.has_${job.replace('-', '_')}`]: 'false',
      [`${job}.result`]: 'skipped'
    });
    assert.ok(skipped.ok, skipped.output);
  }
});

for (const job of ['admin-edge', 'integration', 'standalone']) {
  const flag = `setup.outputs.has_${job.replace('-', '_')}`;
  for (const result of ['failure', 'cancelled'])
    test(`gate：${job} 是 ${result} 时红`, () => {
      const { ok, output } = gate({ [`${job}.result`]: result });
      assert.equal(ok, false);
      assert.match(output, new RegExp(`未通过：${job}`));
    });

  test(`gate：${job} 该跑却跳过时红`, () => {
    const { ok, output } = gate({ [flag]: 'true', [`${job}.result`]: 'skipped' });
    assert.equal(ok, false);
    assert.match(output, new RegExp(`未通过：${job}`));
  });

  test(`gate：全量运行时没有算出 ${job} 要跑，红`, () => {
    const { ok, output } = gate({
      'setup.outputs.run_mode': 'run-many',
      [flag]: 'false',
      [`${job}.result`]: 'skipped'
    });
    assert.equal(ok, false);
    assert.match(output, new RegExp(`has_${job.replace('-', '_')}=false`));
  });
}

test('gate：改了代码而只有 e2e-edge 被选中，不算「一个测试都没算出来」；一个都没有时红', () => {
  const tests = ['tests', 'test_browser', 'acceptance', 'integration', 'e2e'];
  const none = Object.fromEntries(tests.map(name => [`setup.outputs.has_${name}`, 'false']));
  const only = gate({ ...none, 'integration.result': 'skipped' });
  assert.ok(only.ok, only.output);
  const empty = {
    'setup.outputs.has_admin_edge': 'false',
    'admin-edge.result': 'skipped',
    'integration.result': 'skipped'
  };
  assert.equal(gate({ ...none, ...empty }).ok, false);
});

test('gate 等 admin-edge，文件头的依赖图里也画出它', () => {
  const needs = jobBlock('gate').match(/^ {4}needs:\s+\[([^\]]+)\]$/m)[1];
  assert.ok(needs.split(/,\s*/).includes('admin-edge'), 'gate 的 needs 里没有 admin-edge');
  assert.match(workflow.slice(0, workflow.indexOf('\non:')), /^# {10}├─ admin-edge\b.*┤$/m);
});
