import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { carriedFiles, rootConfigFiles } from '../../rx-admin-template/scripts/standalone/root-config.mjs';

/**
 * 模板的独立安装检查（`standalone-check`，拆分计划 T26）在 CI 里单开一个 job：setup 按任务级 affected 判断要不要跑，job 准备好浏览器、平台包与
 * 镜像再检查，gate 把它算进必过项（gate 的取值在 admin-edge-job.spec.mjs 里逐种跑过）。
 */
const read = file => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/ci-template.yml');
const project = JSON.parse(await read('rx-admin-template/project.json'));
/** 检查的命令与失败时留下用例结果的目录。 */
const results = '$RUNNER_TEMP/standalone-results';
const check =
  'pnpm exec nx run rx-admin-template:standalone-check --platform="$RUNNER_TEMP/platform" --results="' + results + '"';

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = name => {
  const block = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};

test('setup 按任务级 affected 判断要不要跑，写进 job 输出与运行摘要', () => {
  const setup = jobBlock('setup');
  assert.ok(
    setup
      .match(/TARGETS=\(([\s\S]*?)\)/)[1]
      .split(/\s+/)
      .includes('standalone-check')
  );
  assert.match(setup, /STANDALONE_JSON=\$\(projects_json standalone-check\)/);
  assert.match(setup, /echo "has_standalone=\$\(jq -r 'length > 0' <<<"\$STANDALONE_JSON"\)"/);
  assert.match(setup, /^ {6}has_standalone: \$\{\{ steps\.plan\.outputs\.has_standalone \}\}$/m);
  assert.match(setup, /\| standalone-check \| \$\(jq -r 'length' <<<"\$STANDALONE_JSON"\) \|/);
});

test('合入 main 的内容已经在 PR 上测过时，与 e2e 一样不重跑：在算出来之后、写进输出之前清空', () => {
  const setup = jobBlock('setup');
  const reused = setup.match(/if \[ "\$E2E_VERIFIED" = "true" \]; then\n([\s\S]*?)\n {10}fi\n/);
  assert.match(reused[1], /^ {12}STANDALONE_JSON='\[\]'$/m);
  assert.deepEqual(
    [...setup.matchAll(/^ +STANDALONE_JSON=(.+)$/gm)].map(([, value]) => value),
    ['$(projects_json standalone-check)', "'[]'"]
  );
  const output = setup.indexOf('echo "has_standalone=');
  assert.ok(reused.index < output, '清空要排在写输出之前');
});

test('PR 上红了时不留「测过」的记录：gate 先核对各 job 的结果，都通过才写', () => {
  const gate = jobBlock('gate');
  const steps = gate.split(/^ {6}- /m).slice(1);
  assert.match(steps[0], /^name: Assert all jobs green\n/);
  assert.match(steps[0], /^ {10}check standalone +"\$\{\{ needs\.standalone\.result \}\}"/m);
  const records = steps.filter(step => step.includes('e2e_verified_name'));
  assert.equal(records.length, 2, '写记录与上传记录');
  for (const record of records) assert.match(record, /^ {8}if: \$\{\{ success\(\) && /m);
});

/** 某个 step（`      - ` 开头的一块）里含 `marker` 的那一个。 */
const stepWith = (job, marker) => {
  const step = job.split(/^ {6}- /m).find(block => block.includes(marker));
  assert.ok(step, `缺少含 ${marker} 的步骤`);
  return step;
};

test('job 先装浏览器、取发布标签、打平台包、拉镜像，再拿打好的包检查', () => {
  const job = jobBlock('standalone');
  assert.match(job, /^ {4}if: needs\.setup\.outputs\.has_standalone == 'true'$/m);
  assert.match(job, /^ {4}runs-on: ubuntu-latest$/m, '集成用例与冒烟要 Docker');
  const steps = [
    'uses: ./.github/actions/playwright-chromium',
    "git fetch --no-tags --no-filter --depth=1 origin '+refs/tags/v*:refs/tags/v*'",
    'pnpm pack:platform --out="$RUNNER_TEMP/platform"',
    'docker pull -q',
    check
  ].map(step => job.indexOf(step));
  assert.ok(!steps.includes(-1), `缺步骤，各步的位置：${steps}`);
  assert.deepEqual(
    steps,
    steps.toSorted((a, b) => a - b)
  );
  assert.doesNotMatch(job, /--without-docker/, 'CI 上要跑全部');
});

test('副本里的用例要的镜像都先拉好：测试服务与起库的用例各有时限，拉镜像的时间不能算进去', async () => {
  const pull = stepWith(jobBlock('standalone'), 'docker pull -q');
  const sources = await Promise.all(
    ['test-database.testing.ts', 'edge-fixture.ts'].map(file => read(`packages/rx-collaboration/src/server/${file}`))
  );
  const images = sources.map(source => source.match(/\b\w*[iI]mage = '([^']+)'/)[1]);
  for (const image of images) assert.ok(pull.includes(`docker pull -q ${image}`), `没有预拉 ${image}`);
  assert.match(pull, /docker compose -f docker\/docker-compose\.ci\.yml pull -q$/m);
});

test('失败时留下冒烟的用例结果：副本跑完就删', () => {
  const upload = stepWith(jobBlock('standalone'), 'actions/upload-artifact@');
  assert.match(upload, /^ {8}if: \$\{\{ failure\(\) \}\}$/m);
  assert.match(upload, /^ {10}path: \$\{\{ runner\.temp \}\}\/standalone-results$/m);
  assert.match(upload, /^ {10}if-no-files-found: ignore$/m, '没跑到冒烟就红时，目录还没有');
});

test('是必过项：红了让整轮失败，gate 等它，文件头的依赖图里也画出它', () => {
  assert.doesNotMatch(jobBlock('standalone'), /continue-on-error/);
  const needs = jobBlock('gate').match(/^ {4}needs:\s+\[([^\]]+)\]$/m)[1];
  assert.ok(needs.split(/,\s*/).includes('standalone'), 'gate 的 needs 里没有 standalone');
  const header = workflow.slice(0, workflow.indexOf('\non:'));
  assert.match(header, /^# {10}├─ standalone\b.*┤$/m);
  assert.doesNotMatch(header, /例外是 standalone|不是必过项/);
});

test('从仓库根带走的文件、照着改写的根配置，改了都会触发这项检查', () => {
  const { inputs } = project.targets['standalone-check'];
  const missing = [...carriedFiles.map(({ file }) => file), ...rootConfigFiles].filter(
    file => !inputs.includes(`{workspaceRoot}/${file}`)
  );
  assert.deepEqual(missing, []);
});

test('模板用到的平台包都在 inputs 里：漏一个，只改它的 PR 不会检查模板还装不装得上', async () => {
  const { projects } = project.targets['standalone-check'].inputs.find(input => input.projects);
  const manifestOf = async file => JSON.parse(await read(file));
  const cwd = new URL('../..', import.meta.url).pathname;
  const templates = await Array.fromAsync(glob('rx-admin-template/{.,apps/*,packages/*}/package.json', { cwd }));
  assert.ok(templates.length >= 6, `只找到 ${templates.length} 份 package.json`);
  const manifests = await Promise.all(templates.map(manifestOf));
  const platformNames = ({ dependencies, devDependencies, peerDependencies }) =>
    Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies })
      .filter(name => name.startsWith('@aiao/') && !name.startsWith('@aiao/rx-admin-template'))
      .map(name => name.slice('@aiao/'.length));

  const used = new Set();
  let pending = manifests.flatMap(platformNames);
  while (pending.length) {
    for (const name of pending) used.add(name);
    const found = await Promise.all(pending.map(name => manifestOf(`packages/${name}/package.json`)));
    const next = found.flatMap(({ dependencies, peerDependencies }) =>
      platformNames({ dependencies, peerDependencies })
    );
    pending = [...new Set(next)].filter(name => !used.has(name));
  }
  assert.ok(used.size > 20, `只找到 ${used.size} 个平台包`);
  assert.deepEqual(
    [...used].filter(name => !projects.includes(name)),
    []
  );
});
