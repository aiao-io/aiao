import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { composeProject } from '../../rx-admin-template/deploy/scripts/lib/paths.mjs';
import { addedText } from '../../rx-admin-template/scripts/standalone/hoist.mjs';
import { planE2eJobs } from './plan-e2e-jobs.mjs';

/**
 * 管理台模板搬家的整体预演（拆分计划 T27）：一个任务打平台包，其余任务各自用它准备一份搬出去的副本，在里面跑部署验收、误授权演练、
 * React 一端的全部全栈用例，与照 README 起一次开发环境。它只由推送 rehearse/** 或手动触发，接线断了平时没有任何一处会红。
 */
const root = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFile(path.join(root, file), 'utf8');
const rehearsalFile = '.github/workflows/standalone-rehearsal.yml';
const rehearsal = await read(rehearsalFile);
const acceptance = await read('.github/workflows/admin-deploy-acceptance.yml');
const ci = await read('.github/workflows/ci-template.yml');
const action = await read('.github/actions/standalone-copy/action.yml');
const fullstack = 'rx-admin-template-fullstack-e2e';

/** 顶层 job 的正文：从 `  <name>:` 到下一个顶层 job 之前。 */
const jobBlock = (workflow, name) => {
  const block = workflow.match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-zA-Z][\\w-]*:\\n|$)`))?.[1];
  assert.ok(block, `缺少 ${name} job`);
  return block;
};
const stepNamed = (block, name) => {
  const step = block.split(/^ {6}- /m).find(item => item.startsWith(`name: ${name}\n`));
  assert.ok(step, `缺少「${name}」`);
  return step;
};
/** `run: |` 下面的脚本，去掉缩进。 */
const scriptOf = step => step.match(/^ {8}run: \|\n((?: {10}.*\n|\n)+)/m)[1].replace(/^ {10}/gm, '');
const jobs = [...rehearsal.slice(rehearsal.indexOf('\njobs:\n')).matchAll(/^ {2}([\w-]+):$/gm)].map(([, name]) => name);
const options = rehearsal.match(/^ {6}part:\n(?: {8}.*\n)*? {8}default: all\n {8}options: \[(.+)\]$/m)[1].split(', ');

test('推送 rehearse/** 就跑，合入 main 之前与在 fork 里都能用；PR 与 main 上不跑', () => {
  const on = rehearsal.match(/\non:\n([\s\S]*?)\n(?=\w)/)[1];
  assert.deepEqual(
    [...on.matchAll(/^ {2}(\w+):$/gm)].map(([, event]) => event),
    ['push', 'workflow_dispatch']
  );
  assert.match(on, /^ {2}push:\n {4}branches: \['rehearse\/\*\*'\]$/m);
});

test('手动触发可以只跑其中一类，推送与不选时全部都跑；平台包哪一类都要打', () => {
  const condition = /^ {4}if: \$\{\{ contains\(fromJSON\('(\[.+\])'\), inputs\.part \|\| 'all'\) \}\}$/m;
  const consumers = jobs.filter(name => name !== 'platform');
  const parts = new Map(
    consumers.map(name => [name, JSON.parse(jobBlock(rehearsal, name).match(condition)?.[1] ?? '[]')])
  );
  const ran = part => consumers.filter(name => parts.get(name).includes(part));
  assert.deepEqual(Object.fromEntries(options.map(part => [part, ran(part)])), {
    all: consumers,
    deploy: ['deploy'],
    guard: ['deploy'],
    react: ['react'],
    dev: ['dev']
  });
  assert.doesNotMatch(jobBlock(rehearsal, 'platform'), /^ {4}if:/m);
  for (const name of consumers) assert.match(jobBlock(rehearsal, name), /^ {4}needs: platform$/m);
});

test('部署验收与误授权演练直接调用它们自己的工作流，只跑其中一个时把选择传下去', () => {
  const deploy = jobBlock(rehearsal, 'deploy');
  assert.match(deploy, /^ {4}uses: \.\/\.github\/workflows\/admin-deploy-acceptance\.yml$/m);
  assert.match(deploy, /^ {6}job: \$\{\{ inputs\.part \|\| 'all' \}\}$/m);
  const accepted = acceptance.match(/^ {8}options: \[(.+)\]$/m)[1].split(', ');
  for (const part of JSON.parse(deploy.match(/fromJSON\('(.+?)'\)/)[1])) assert.ok(accepted.includes(part), part);
});

test('并发组与被调用的工作流不同名：同名时两边互相取消', () => {
  const name = rehearsal.match(/^name: (.+)$/m)[1];
  // 被调用的工作流里，github.workflow 也是调用方的名字；组名不分大小写
  const groupOf = (workflow, part) =>
    workflow
      .match(/^concurrency:\n {2}group: (.+)$/m)[1]
      .replaceAll('${{ github.workflow }}', name)
      .replace(/\$\{\{ inputs\.(?:job|part)(?: \|\| 'all')? \}\}/, part)
      .toLowerCase();
  for (const part of options) assert.notEqual(groupOf(rehearsal, part), groupOf(acceptance, part));
  assert.match(rehearsal, /^concurrency:\n {2}group: .*\$\{\{ github\.ref \}\}.*\n {2}cancel-in-progress: true$/m);
});

test('只读权限；占机器的 job 都有时限', () => {
  assert.match(rehearsal, /^permissions:\n {2}contents: read\n\n/m);
  assert.doesNotMatch(rehearsal, /^ {4}permissions:/m);
  assert.doesNotMatch(rehearsal, /secrets/);
  for (const name of jobs.filter(job => jobBlock(rehearsal, job).includes('\n    runs-on:')))
    assert.match(jobBlock(rehearsal, name), /^ {4}timeout-minutes: \d+$/m, name);
});

test('平台包只打一次：取发布标签、打包、上传，用它的动作按同一个制品名下载', () => {
  const platform = jobBlock(rehearsal, 'platform');
  const steps = [
    "git fetch --no-tags --no-filter --depth=1 origin '+refs/tags/v*:refs/tags/v*'",
    'run: pnpm pack:platform --out="$RUNNER_TEMP/platform"',
    'uses: actions/upload-artifact@'
  ].map(step => platform.indexOf(step));
  assert.ok(!steps.includes(-1), `缺步骤，各步的位置：${steps}`);
  assert.deepEqual(
    steps,
    steps.toSorted((a, b) => a - b)
  );
  assert.equal(rehearsal.match(/pack:platform/g).length, 1);
  assert.doesNotMatch(action, /pack:platform/);

  const upload = platform.slice(steps[2]);
  const download = action.slice(action.indexOf('uses: actions/download-artifact@'));
  const artifact = upload.match(/^ {10}name: (.+)$/m)[1];
  assert.equal(download.match(/^ {8}name: (.+)$/m)[1], artifact);
  assert.match(upload, /^ {10}path: \$\{\{ runner\.temp \}\}\/platform$/m);
  assert.match(upload, /^ {10}if-no-files-found: error$/m);
  assert.match(download, /^ {8}path: \$\{\{ runner\.temp \}\}\/platform$/m);
});

test('准备副本的动作用下载的平台包写出、克隆并装好，不跑检查', () => {
  assert.match(
    action,
    /^ {6}run: pnpm exec nx run rx-admin-template:standalone-check --platform="\$RUNNER_TEMP\/platform" --prepare="\$\(dirname "\$DIRECTORY"\)"$/m
  );
  assert.match(action, /^ {8}DIRECTORY: \$\{\{ inputs\.directory \}\}$/m);
});

test('各任务说的是同一个副本目录，检查脚本的克隆就放在那里', async () => {
  const copy = rehearsal.match(/^ {2}COPY: (.+)$/m)[1];
  assert.match(await read('rx-admin-template/scripts/standalone/prepare.mjs'), /path\.join\(directory, 'copy'\)/);
  assert.equal(path.posix.basename(copy), 'copy');
  assert.ok(path.posix.isAbsolute(copy), '准备副本的命令在产品目录里跑，相对路径会落到仓库里');
  // 调用工作流时的 with 里读不到 env，只能再写一遍
  assert.equal(jobBlock(rehearsal, 'deploy').match(/^ {6}directory: (.+)$/m)[1], copy);
  const prepared = /uses: \.\/\.github\/actions\/standalone-copy\n {8}with:\n {10}directory: \$\{\{ env\.COPY \}\}\n/;
  for (const name of ['react', 'dev']) assert.match(jobBlock(rehearsal, name), prepared, name);
});

/** 把排分片的那一步真跑一遍，读它写进 `GITHUB_OUTPUT` 的矩阵。 */
async function plannedMatrix() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rehearsal-plan-'));
  try {
    const output = path.join(directory, 'output');
    const input = scriptOf(stepNamed(jobBlock(rehearsal, 'platform'), 'Plan React shards'));
    const env = { ...process.env, GITHUB_OUTPUT: output.replaceAll('\\', '/') };
    const { status, stderr } = spawnSync('bash', ['-e', '-s'], { cwd: root, env, input, encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    const [, matrix] = (await readFile(output, 'utf8')).match(/^react_matrix=(.+)$/m);
    return JSON.parse(matrix);
  } finally {
    await rm(directory, { recursive: true });
  }
}

test('React 一端一片不少：中英文的每一片，加上跑它们的独占用例与全流程的那一个，别的端一片不带', async () => {
  const { include } = planE2eJobs({ local: [fullstack], remote: [], desktopChanged: false });
  const own = ['react', 'react-en', 'fullflow-react'];
  const expected = include.filter(job => job.playwrightProject.split(',').every(name => own.includes(name)));
  const covered = tests =>
    new Set(expected.filter(job => job.tests === tests).flatMap(job => job.playwrightProject.split(',')));
  assert.deepEqual(covered('parallel'), new Set(['react', 'react-en']));
  assert.deepEqual(covered('exclusive'), new Set(['fullflow-react', 'react', 'react-en']));

  assert.deepEqual(await plannedMatrix(), { include: expected });
  assert.match(
    jobBlock(rehearsal, 'react'),
    /^ {4}strategy:\n {6}fail-fast: false\n {6}matrix: \$\{\{ fromJSON\(needs\.platform\.outputs\.react_matrix\) \}\}$/m
  );
  assert.match(jobBlock(rehearsal, 'platform'), /^ {6}react_matrix: \$\{\{ steps\.plan\.outputs\.react_matrix \}\}$/m);
});

test('每一片的命令与参数和 PR 上的相同，只是在副本里跑', () => {
  const name = 'Run admin fullstack E2E shard';
  const mine = stepNamed(jobBlock(rehearsal, 'react'), name);
  const original = stepNamed(jobBlock(ci, 'e2e'), name);
  assert.equal(scriptOf(mine), scriptOf(original));
  const envOf = step =>
    step
      .match(/^ {8}env:\n((?: {10}.+\n)+)/m)[1]
      .trimEnd()
      .split('\n');
  // 重试报告只有 PR 的汇总读
  const reporting = /^ {10}(?:PW_TEST_REPORTER|E2E_REPORT_DIR):/;
  assert.deepEqual(
    envOf(mine),
    envOf(original).filter(line => !reporting.test(line))
  );
  assert.match(mine, /^ {8}working-directory: \$\{\{ env\.COPY \}\}$/m);
});

test('每一片都留下用例报告，好与 PR 上同名的那份对数目；失败时另外留下截图与 trace', () => {
  const react = jobBlock(rehearsal, 'react');
  const report = stepNamed(react, 'Upload admin fullstack E2E result');
  const original = stepNamed(jobBlock(ci, 'e2e'), 'Upload admin fullstack E2E result');
  const inputsOf = step => step.match(/^ {8}with:\n((?: {10}.+\n)+)/m)[1];
  assert.match(report, /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m);
  assert.equal(inputsOf(report), inputsOf(original));
  const results = stepNamed(react, 'Upload results on failure');
  assert.match(results, /^ {8}if: \$\{\{ failure\(\) \}\}$/m);
  assert.match(results, /^ {10}name: playwright-\$\{\{ matrix\.key \}\}$/m);
  assert.match(results, /^ {10}path: \$\{\{ env\.COPY \}\}\/apps\/fullstack-e2e\/test-results$/m);
});

const devStart = 'Start the development environment and use it';
const devStop = 'Stop the local stack';

test('开发环境：脚本在副本里照 README 起它、用它，停栈的命令也逐字出自 README', () => {
  const dev = jobBlock(rehearsal, 'dev');
  const start = stepNamed(dev, devStart);
  assert.match(
    start,
    /^ {8}run: node rx-admin-template\/scripts\/standalone\/dev-smoke\.mjs --copy="\$COPY" --results="\$RUNNER_TEMP\/dev-smoke"$/m
  );
  const stop = stepNamed(dev, devStop);
  assert.match(stop, /^ {8}working-directory: \$\{\{ env\.COPY \}\}$/m);
  const [command, flag] = stop.match(/^ {8}run: (.+)$/m)[1].split(/ (?=-- )/);
  const readme = addedText('README.md');
  assert.ok(readme.includes(`停栈用 \`${command}\`，加 \`${flag}\` 连数据一起清空`), `${command} ${flag}`);
  assert.ok(dev.indexOf(start) < dev.indexOf(stop));
});

test('开发环境没起来或用不了时，留下那几页的 trace，停栈与上传都跑得到', () => {
  const dev = jobBlock(rehearsal, 'dev');
  const results = stepNamed(dev, 'Upload results on failure');
  assert.match(results, /^ {8}if: \$\{\{ failure\(\) \}\}$/m);
  assert.match(results, /^ {10}path: \$\{\{ runner\.temp \}\}\/dev-smoke$/m);
  // 卡住时由步骤的时限收掉，这两步才跑得到；到了任务的时限，它们不会跑
  const limitOf = (text, indent) => Number(text.match(new RegExp(`^ {${indent}}timeout-minutes: (\\d+)$`, 'm'))[1]);
  assert.ok(limitOf(stepNamed(dev, devStart), 8) < limitOf(dev, 4));
});

test('部署验收与开发环境失败时打印各容器的日志', () => {
  for (const block of [jobBlock(acceptance, 'deploy'), jobBlock(rehearsal, 'dev')]) {
    const logs = stepNamed(block, 'Stack logs on failure');
    assert.match(logs, /^ {8}if: \$\{\{ failure\(\) \}\}$/m);
    // 给了 -f 就要解析 compose 文件，里面必填的变量在这一步里没有，只会报错
    assert.ok(logs.includes(`docker compose -p ${composeProject} logs --tail=200`));
    assert.ok(!logs.includes('|| true'), '取不到日志时要看得出来');
  }
});

/** 模板产品根上的一个目标，连同它依赖的、也在产品根上的目标；应用的 `serve` 在别的项目里，只记名字。 */
function startedBy(targets, target) {
  const own = targets[target].dependsOn ?? [];
  const names = own.filter(item => !item.projects).map(item => item.target ?? item);
  const serves = own.filter(item => item.target === 'serve').map(item => item.target);
  return new Set([target, ...serves, ...names.flatMap(name => [...startedBy(targets, name)])]);
}

test('独立安装检查登记成「由预演起一次」的启动命令，就是 README 的启动命令带起来的那些与停栈', async () => {
  const { excluded } = JSON.parse(await read('rx-admin-template/scripts/standalone/pending.json'));
  const { targets } = JSON.parse(await read('rx-admin-template/project.json'));
  const registered = excluded.filter(({ reason }) => reason.includes(`${rehearsalFile} 的 dev `));
  assert.equal(registered.length, 1);
  assert.deepEqual(new Set(registered[0].targets), new Set([...startedBy(targets, 'dev'), 'local-down']));
});

test('独立安装检查登记成「由预演跑」的检查，预演里真的有；不在这一步的条目都不再等别的任务', async () => {
  const { excluded } = JSON.parse(await read('rx-admin-template/scripts/standalone/pending.json'));
  const waiting = excluded.filter(({ reason }) => /\bT\d+\b/.test(reason));
  assert.deepEqual(waiting, [], '等别的任务的写在 tests 与 targets 里，做完会提醒删掉');

  const rehearsed = excluded
    .filter(({ reason }) => reason.includes(rehearsalFile) && !reason.includes(`${rehearsalFile} 的 dev `))
    .flatMap(({ targets }) => targets);
  assert.ok(rehearsed.includes('deploy-local'), '部署验收的目标没有写明在哪里跑');
  // 工作流里没有单独一步，由另一个目标的脚本调用
  const calledBy = { 'rollback-local': 'rollback-drill', 'e2e-deployed': 'e2e-local' };
  const commands = jobBlock(acceptance, 'deploy');
  const absent = rehearsed.filter(
    target => !commands.includes(`nx run rx-admin-template:${calledBy[target] ?? target} `)
  );
  assert.deepEqual(absent, []);
});
