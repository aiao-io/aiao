import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

/**
 * `test-integration`（要 Docker 的集成用例：rx-collaboration 与模板的订单包、商城服务）进 PR CI 的接线：setup 按任务级 affected 算出项目集，
 * 单开的 integration job 跑它，gate 把它算进必过项。此前没有任何 CI 入口，ADMIN-US-280～287 的集成证据只靠手跑。
 * 协作包的 `test-deno`（身份核对的用例在 Deno 与 Edge Runtime 里各跑一遍）也在这个 job 里：它要的镜像这里本来就拉。
 */
const workflowFile = new URL('../../.github/workflows/ci-template.yml', import.meta.url);
const collaboration = new URL('../../packages/rx-collaboration/', import.meta.url);

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = (source, name) => {
  const block = source.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};

/** 某个 step（`      - ` 开头的一块）里含 `marker` 的那一个。 */
const stepWith = (job, marker) => {
  const step = job.split(/^ {6}- /m).find(block => block.includes(marker));
  assert.ok(step, `缺少含 ${marker} 的步骤`);
  return step;
};

/** 协作包测试夹具里写死的容器镜像（`xxxImage = '<镜像>'`）。 */
const fixtureImages = async () => {
  const files = [
    'src/server/test-database.testing.ts',
    'src/server/edge-fixture.ts',
    'src/server/contract-stack.testing.ts'
  ];
  const sources = await Promise.all(files.map(file => readFile(new URL(file, collaboration), 'utf8')));
  const images = sources.flatMap(source => [...source.matchAll(/\b\w*[iI]mage = '([^']+)'/g)].map(match => match[1]));
  assert.ok(images.length >= 3, '没在测试夹具里找到镜像常量');
  return [...new Set(images)];
};

/** `supabase/edge-runtime` 镜像里的 Deno 版本：该仓库同一个标签的 `.env` 里的 `DENO_VERSION`。换镜像时重新查，两个一起改。 */
const edgeDeno = { image: 'supabase/edge-runtime:v1.74.0', version: '2.1.4' };

test('setup 按任务级 affected 算出有 test-integration 或 test-deno 的项目，作为 job 输出与运行摘要', async () => {
  const workflow = await readFile(workflowFile, 'utf8');
  const setup = jobBlock(workflow, 'setup');
  assert.match(setup, /^ {6}integration_projects: \$\{\{ steps\.plan\.outputs\.integration_projects \}\}$/m);
  assert.match(setup, /^ {6}has_integration: \$\{\{ steps\.plan\.outputs\.has_integration \}\}$/m);
  const plan = stepWith(setup, 'id: plan');
  assert.match(plan, /INTEGRATION_JSON=\$\(projects_json test-integration,test-deno\)/);
  assert.match(plan, /INTEGRATION=\$\(jq -r 'sort \| join\(","\)' <<<"\$INTEGRATION_JSON"\)/);
  assert.match(plan, /echo "integration_projects=\$INTEGRATION"/);
  assert.match(plan, /echo "has_integration=\$\(nonempty "\$INTEGRATION"\)"/);
  assert.match(
    plan,
    /\| test-integration \/ test-deno \| \$\(jq -r 'length' <<<"\$INTEGRATION_JSON"\) \| \\`\$INTEGRATION\\` \|/
  );
});

test('integration job 在有 Docker 的 runner 上先取发布标签、建前置、预拉夹具镜像，再串行跑 test-integration 与 test-deno', async () => {
  const workflow = await readFile(workflowFile, 'utf8');
  const job = jobBlock(workflow, 'integration');
  assert.match(job, /^ {4}needs: setup$/m);
  assert.match(job, /^ {4}if: needs\.setup\.outputs\.has_integration == 'true'$/m);
  assert.match(job, /^ {4}runs-on: ubuntu-latest$/m);
  assert.match(job, /^ {6}NX_NO_CLOUD: \$\{\{ needs\.setup\.outputs\.nx_no_cloud \}\}$/m);

  const prerequisites = stepWith(job, './.github/actions/build-task-prerequisites');
  assert.match(prerequisites, /targets: test-integration,test-deno$/m);
  assert.match(prerequisites, /projects: \$\{\{ needs\.setup\.outputs\.integration_projects \}\}$/m);

  const pull = stepWith(job, 'docker pull');
  for (const image of await fixtureImages()) assert.ok(pull.includes(`docker pull -q ${image}`), `没有预拉 ${image}`);

  // 升级的用例从已发布的版本起步，那时的脚本从发布标签里取
  const tags = stepWith(job, 'git fetch');
  assert.match(tags, /git fetch --no-tags --depth=1 origin '\+refs\/tags\/v\*:refs\/tags\/v\*'$/m);

  const run = stepWith(job, 'run-many -t test-integration');
  assert.match(run, /PROJECTS: \$\{\{ needs\.setup\.outputs\.integration_projects \}\}/);
  assert.match(
    run,
    /pnpm exec nx run-many -t test-integration test-deno -p "\$PROJECTS" --output-style=stream --parallel=1$/m
  );
  assert.ok(
    job.indexOf('git fetch') < job.indexOf('run-many -t test-integration') &&
      job.indexOf('build-task-prerequisites') < job.indexOf('docker pull') &&
      job.indexOf('docker pull') < job.indexOf('run-many -t test-integration'),
    '顺序应是：取标签、建前置 → 拉镜像 → 跑用例'
  );
});

test('integration job 装的 Deno 固定在 Edge Runtime 镜像里的那个版本', async () => {
  assert.ok(
    (await fixtureImages()).includes(edgeDeno.image),
    `夹具换了 Edge Runtime 镜像：查它的 Deno 版本，改 edgeDeno`
  );
  const job = jobBlock(await readFile(workflowFile, 'utf8'), 'integration');
  const setup = stepWith(job, 'denoland/setup-deno@');
  assert.equal(setup.match(/^ {10}deno-version: (.+)$/m)?.[1], edgeDeno.version);
  assert.ok(job.indexOf('denoland/setup-deno@') < job.indexOf('run-many -t test-integration'), '跑用例之前要装好');
});

test('test-integration 依赖 Edge Function 产物与协作包的构建产物：契约用例起的函数容器加载前者，夹具脚本经开发种子导入后者', async () => {
  const project = JSON.parse(await readFile(new URL('project.json', collaboration), 'utf8'));
  assert.deepEqual(project.targets['test-integration'].dependsOn, ['build-edge', 'build']);
  assert.deepEqual(project.targets['build-edge'].dependsOn, ['^build']);
  assert.deepEqual(project.targets['build'].dependsOn, ['^build']);
});

test('gate 把 integration 算进必过项：needs、结果断言、全量模式的 has_* 与改了代码却没测的兜底断言', async () => {
  const workflow = await readFile(workflowFile, 'utf8');
  const gate = jobBlock(workflow, 'gate');
  const needs = gate
    .match(/^ {4}needs:\s+\[([^\]]+)\]$/m)?.[1]
    .split(',')
    .map(name => name.trim());
  assert.ok(needs?.includes('integration'), 'gate 的 needs 里没有 integration');
  assert.match(gate, /check integration +"\$\{\{ needs\.integration\.result \}\}"/);
  assert.match(gate, /for flag in [^;]*\bhas_integration\b[^;]*; do/);
  assert.match(gate, /has_integration\) value="\$\{\{ needs\.setup\.outputs\.has_integration \}\}" ;;/);
  assert.match(gate, /&& \[ "\$\{\{ needs\.setup\.outputs\.has_integration \}\}" != "true" \]/);
});

test('文件头的依赖图里画出 integration，与 job 列表一致', async () => {
  const workflow = await readFile(workflowFile, 'utf8');
  const header = workflow.slice(0, workflow.indexOf('\non:'));
  assert.match(header, /^# {10}├─ integration\b.*┤$/m);
});
