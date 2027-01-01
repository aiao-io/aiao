import assert from 'node:assert/strict';
import { glob, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { carriedFiles, rootConfigFiles } from '../../rx-admin-template/scripts/standalone/root-config.mjs';

/**
 * 模板的独立安装检查（`standalone-check`，拆分计划 T26）在 CI 里单开一个 job：setup 按任务级 affected 判断要不要跑，job 先打平台包再检查。
 * 它还不是必过项，漏接一处不会让任何检查变红，只是再也不跑。
 */
const read = file => readFile(new URL(`../../${file}`, import.meta.url), 'utf8');
const workflow = await read('.github/workflows/ci-template.yml');
const project = JSON.parse(await read('rx-admin-template/project.json'));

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

test('job 先取发布标签、打平台包，再拿打好的包检查', () => {
  const job = jobBlock('standalone');
  assert.match(job, /^ {4}if: needs\.setup\.outputs\.has_standalone == 'true'$/m);
  const steps = [
    "git fetch --no-tags --no-filter --depth=1 origin '+refs/tags/v*:refs/tags/v*'",
    'pnpm pack:platform --out="$RUNNER_TEMP/platform"',
    'pnpm exec nx run rx-admin-template:standalone-check --platform="$RUNNER_TEMP/platform"'
  ].map(step => job.indexOf(step));
  assert.ok(!steps.includes(-1), `缺步骤，各步的位置：${steps}`);
  assert.deepEqual(
    steps,
    steps.toSorted((a, b) => a - b)
  );
});

test('还不是必过项：红了看得见，但不让整轮运行失败，gate 也不等它', () => {
  assert.match(jobBlock('standalone'), /^ {4}continue-on-error: true$/m);
  assert.doesNotMatch(jobBlock('gate'), /standalone/);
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
