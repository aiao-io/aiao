import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { DESKTOP_E2E_PROJECT, E2E_GROUPS, MAC_DOCKER_JOBS, MAC_PLAIN_JOBS, planE2eJobs } from './plan-e2e-jobs.mjs';

const cliPath = fileURLToPath(new URL('./plan-e2e-jobs.mjs', import.meta.url));
const runCli = (...args) => spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' });

/** 测试用分组表：与真实 E2E_GROUPS 解耦，真实分组调整时用例不跟着抖。 */
const groups = [
  { key: 'light', target: 'e2e', projects: ['a-e2e', 'b-e2e'] },
  { key: 'remote', target: 'e2e-remote', projects: ['a-e2e', 'c-e2e'] }
];

const plan = (local, remote = [], options = {}) =>
  planE2eJobs({ local, remote, desktopChanged: true, groups, ...options });

const scheduled = result =>
  result.include.flatMap(job => job.projects.split(',').map(project => `${project}:${job.target}`));

test('空输入产出空矩阵', () => {
  assert.deepEqual(plan([]), { include: [] });
});

test('每个 (项目, target) 恰好进一个 job，不丢不重', () => {
  const local = ['a-e2e', 'b-e2e', 'solo-e2e'];
  const remote = ['a-e2e', 'c-e2e'];
  const result = scheduled(plan(local, remote));

  assert.deepEqual(
    [...result].sort(),
    ['a-e2e:e2e', 'b-e2e:e2e', 'solo-e2e:e2e', 'a-e2e:e2e-remote', 'c-e2e:e2e-remote'].sort()
  );
});

test('分组内的项目合并成一个 job，未登记的项目各自独占一个 job', () => {
  const result = plan(['a-e2e', 'b-e2e', 'solo-e2e']);

  assert.deepEqual(
    result.include.map(job => job.projects),
    ['a-e2e,b-e2e', 'solo-e2e']
  );
});

test('分组只收本次 affected 里的项目；只剩一个时 label 用短名，不再显示组名', () => {
  const result = plan(['b-e2e']);

  assert.deepEqual(result.include, [
    { key: 'b-e2e-e2e', label: 'b', projects: 'b-e2e', target: 'e2e', supabase: false }
  ]);
});

test('分组的 label 列出组内的短名，checks 列表里看得出这个 job 在跑哪几个应用', () => {
  const [job] = plan(['a-e2e', 'b-e2e']).include;

  assert.equal(job.label, 'light: a, b');
  assert.equal(job.key, 'light');
});

test('e2e-remote 打上 supabase 标记，本地 e2e 不打', () => {
  const result = plan(['solo-e2e'], ['a-e2e', 'c-e2e']);

  assert.deepEqual(
    result.include.map(job => [job.target, job.supabase]),
    [
      ['e2e', false],
      ['e2e-remote', true]
    ]
  );
});

test('未登记的 e2e-remote 项目单独成 job，label 带 remote 后缀', () => {
  const [job] = plan([], ['z-e2e']).include;

  assert.equal(job.label, 'z remote');
  assert.equal(job.key, 'z-e2e-e2e-remote');
});

test('组内短名的共有前缀被剥掉', () => {
  const [job] = plan(['x-admin-a-e2e', 'x-admin-b-e2e'], [], {
    groups: [{ key: 'admin', target: 'e2e', projects: ['x-admin-a-e2e', 'x-admin-b-e2e'] }]
  }).include;

  assert.equal(job.label, 'admin: a, b');
});

test('dev-rx-* 前缀与 -e2e 后缀从短名里剥掉', () => {
  const [job] = plan(['dev-rx-angular-e2e']).include;

  assert.equal(job.label, 'angular');
});

test('桌面链路没变时不跑 Electron e2e', () => {
  const result = plan([DESKTOP_E2E_PROJECT, 'solo-e2e'], [], { desktopChanged: false });

  assert.deepEqual(scheduled(result), ['solo-e2e:e2e']);
});

test('Electron e2e 永远独占一个 job —— 它的 SUID 沙箱步骤只认单项目', () => {
  const result = plan([DESKTOP_E2E_PROJECT, 'solo-e2e'], [], {
    groups: [{ key: 'bad', target: 'e2e', projects: [DESKTOP_E2E_PROJECT, 'solo-e2e'] }]
  });

  const withElectron = result.include.filter(job => job.projects.split(',').includes(DESKTOP_E2E_PROJECT));

  assert.equal(withElectron.length, 1);
  assert.equal(withElectron[0].projects, DESKTOP_E2E_PROJECT);
});

test('同样的输入产出同样的结果，输入顺序不影响矩阵', () => {
  const local = ['solo-e2e', 'b-e2e', 'a-e2e'];

  assert.deepEqual(plan(local), plan([...local].reverse()));
});

test('job key 唯一，可直接拼进 artifact 名', () => {
  const keys = plan(['a-e2e', 'b-e2e', 'solo-e2e'], ['a-e2e', 'z-e2e']).include.map(job => job.key);

  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.every(key => /^[\w.-]+$/.test(key)));
});

test('真实分组表：一个 (项目, target) 不会同时登记在两个组里', () => {
  const entries = E2E_GROUPS.flatMap(group => group.projects.map(project => `${project}:${group.target}`));

  assert.equal(new Set(entries).size, entries.length);
  assert.ok(E2E_GROUPS.every(group => !group.projects.includes(DESKTOP_E2E_PROJECT)));
});

test('真实分组表：轻量 E2E 合并成一个 job', () => {
  const { include } = plan(['dev-rx-http-e2e', 'dev-rx-board-e2e'], [], { groups: E2E_GROUPS });

  assert.deepEqual(include, [
    {
      key: 'light',
      label: 'light: board, http',
      projects: 'dev-rx-board-e2e,dev-rx-http-e2e',
      target: 'e2e',
      supabase: false
    }
  ]);
});

test('CLI 输出可直接喂给 strategy.matrix 的 JSON，e2e-remote 带上 supabase 标记', () => {
  const result = runCli(
    '--local=dev-rx-angular-e2e,dev-rx-electron-e2e',
    '--remote=dev-rx-supabase-e2e,dev-rx-p2p-e2e',
    '--desktop=false'
  );

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    include: [
      {
        key: 'dev-rx-angular-e2e-e2e',
        label: 'angular',
        projects: 'dev-rx-angular-e2e',
        target: 'e2e',
        supabase: false
      },
      {
        key: 'remote',
        label: 'remote: p2p, supabase',
        projects: 'dev-rx-p2p-e2e,dev-rx-supabase-e2e',
        target: 'e2e-remote',
        supabase: true
      }
    ]
  });
});

test('CLI 拒绝不是 true/false 的 --desktop —— 打错字不能静默跳过 Electron', () => {
  const result = runCli('--local=a-e2e', '--remote=', '--desktop=yes');

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /--desktop/);
});

test('管理台全栈为三端中英文、用户端与三端各配用户端的全流程各排齐分片，其他 E2E 保持独立', () => {
  const fullstack = 'rx-admin-template-fullstack-e2e';
  const { include } = plan([fullstack, 'solo-e2e']);
  const jobs = include.filter(job => job.projects === fullstack);
  assert.equal(jobs.length, 32);
  assert.equal(new Set(jobs.map(job => job.key)).size, 32);
  assert.deepEqual(
    jobs.filter(job => job.playwrightProject === 'storefront').map(job => job.shard),
    ['1/3', '2/3', '3/3']
  );
  assert.deepEqual(
    jobs.filter(job => job.playwrightProject === 'storefront-en').map(job => job.shard),
    ['1/2', '2/2']
  );
  for (const framework of ['react', 'angular', 'vue']) {
    assert.deepEqual(
      jobs.filter(job => job.playwrightProject === framework).map(job => job.shard),
      ['1/5', '2/5', '3/5', '4/5', '5/5']
    );
    // 英文项目带着中英双语的用例（@bilingual），一片 200 条上下时在忙的 runner 上会撞到 job 的 65 分钟上限：分三片
    assert.deepEqual(
      jobs.filter(job => job.playwrightProject === `${framework}-en`).map(job => job.shard),
      ['1/3', '2/3', '3/3']
    );
    // ADMIN-US-286 AC#18：管理端每一端配同一个用户端跑全流程，一端一片（串行的一组用例不拆片）
    assert.deepEqual(
      jobs.filter(job => job.key.startsWith(`admin-fullstack-fullflow-${framework}`)).map(job => [job.key, job.shard]),
      [[`admin-fullstack-fullflow-${framework}-1`, '1/1']]
    );
  }
  assert.ok(jobs.every(job => job.target === 'e2e' && !job.supabase));
  assert.equal(include.filter(job => job.projects === 'solo-e2e').length, 1);
});

test('三端中英文两个 worker、只跑可并行的用例；用户端与全流程一个 worker', () => {
  const parallel = new Set(['react', 'angular', 'vue', 'react-en', 'angular-en', 'vue-en']);
  for (const adminScope of ['all', 'no-en', 'storefront']) {
    const { include } = plan(['rx-admin-template-fullstack-e2e'], [], { adminScope });
    for (const job of include) {
      const expected =
        parallel.has(job.playwrightProject) ? [2, 'parallel']
        : job.key.includes('-fullflow-') ? [1, 'exclusive']
        : [1, undefined];
      assert.deepEqual([job.workers, job.tests], expected, `${adminScope} ${job.label}`);
    }
  }
});

test('从分片里拿掉的独占用例由同一端的全流程任务跑：分片跑哪些项目，全流程任务就带哪些', () => {
  for (const adminScope of ['all', 'no-en', 'storefront']) {
    const { include } = plan(['rx-admin-template-fullstack-e2e'], [], { adminScope });
    const projects = tests =>
      include.filter(job => job.tests === tests).flatMap(job => job.playwrightProject.split(','));
    const fullflow = ['fullflow-react', 'fullflow-angular', 'fullflow-vue'];
    assert.deepEqual(
      projects('exclusive').sort(),
      [...fullflow, ...new Set(projects('parallel'))].sort(),
      `${adminScope} 的独占用例不能漏跑，也不能重复跑`
    );
  }
});

test('工作流按 tests 字段筛用例，标签与用例里写的一致', () => {
  const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  const [, tag] = read('packages/rx-collaboration/src/e2e/fixtures.testing.ts').match(
    /export const exclusive = '(@\w+)'/
  );
  const ci = read('.github/workflows/ci-template.yml');
  assert.match(ci, /TESTS: \$\{\{ matrix\.tests \}\}/);
  assert.ok(ci.includes(`parallel) args+=(--grep-invert=${tag}) ;;`));
  assert.ok(ci.includes(`exclusive) args+=(--grep=${tag}) ;;`));
});

test('一台机器同时跑几条，单条就慢几倍：默认时限按 worker 数放宽', () => {
  const config = readFileSync(
    new URL('../../rx-admin-template/apps/fullstack-e2e/playwright.config.ts', import.meta.url),
    'utf8'
  );
  assert.match(config, /\n {2}workers: configuredWorkers,/);
  assert.match(config, /\n {2}timeout: 90000 \* configuredWorkers,/);
  assert.match(config, /\n {2}expect: \{ timeout: 5000 \* configuredWorkers \},/);
  assert.match(config, /\n {4}actionTimeout: 10000 \* configuredWorkers,/);
  assert.match(config, /\n {4}navigationTimeout: 20000 \* configuredWorkers,/);
});

test('仅用户端受影响时仍排齐中英文五片和三端全流程，其他 E2E 照常跑', () => {
  const args = ['--local=rx-admin-template-fullstack-e2e,solo-e2e', '--remote=', '--desktop=false'];
  const result = runCli(...args, '--admin-scope=storefront');
  assert.equal(result.status, 0, result.stderr);
  const { include } = JSON.parse(result.stdout);
  assert.deepEqual(
    include.map(job => job.playwrightProject ?? job.projects),
    [
      'storefront',
      'storefront',
      'storefront',
      'storefront-en',
      'storefront-en',
      'fullflow-react',
      'fullflow-angular',
      'fullflow-vue',
      'solo-e2e'
    ]
  );
  assert.notEqual(runCli(...args, '--admin-scope=typo').status, 0);
  // no-en：跳过三端英文与用户端英文，中文三端（各五片）、用户端中文、三端全流程照跑
  const noEn = JSON.parse(runCli(...args, '--admin-scope=no-en').stdout).include;
  assert.ok(noEn.every(job => !String(job.playwrightProject).endsWith('-en')));
  assert.equal(noEn.filter(job => job.projects === 'rx-admin-template-fullstack-e2e').length, 3 * 5 + 3 + 3);
  assert.equal(JSON.parse(runCli(...args, '--admin-scope=all').stdout).include.length, 33);
});

const MAC_POOLS = [
  { runner: ['self-hosted', 'macOS', 'X64'], docker: true, jobs: 1 },
  { runner: ['self-hosted', 'macOS', 'ARM64'], docker: false, jobs: 2 }
];
const FULLSTACK = 'rx-admin-template-fullstack-e2e';
const WEB_E2E = ['dev-rx-angular-e2e', 'dev-rx-react-e2e', 'dev-rx-vue-e2e'];
const onMac = result => result.include.filter(job => job.runner).map(job => [job.label, job.runner.at(-1)]);

test('没有配置自有 Mac 时，任何 job 都不带 runner', () => {
  assert.deepEqual(onMac(plan([FULLSTACK, ...WEB_E2E])), []);
});

test('自有 Mac：有 Docker 的池接最长的管理台分片，没有 Docker 的池只接不用 Docker 的 e2e', () => {
  const result = plan([FULLSTACK, ...WEB_E2E, 'solo-e2e'], ['c-e2e'], { macPools: MAC_POOLS });

  assert.deepEqual(onMac(result), [
    ['admin react 3/5', 'X64'],
    ['angular', 'ARM64'],
    ['vue', 'ARM64']
  ]);
});

test('自有 Mac：只改派机器，不增减 job，也不改 job 的其他字段', () => {
  const projects = [FULLSTACK, ...WEB_E2E, 'solo-e2e'];
  const withoutRunner = plan(projects, ['c-e2e'], { macPools: MAC_POOLS }).include.map(job =>
    Object.fromEntries(Object.entries(job).filter(([field]) => field !== 'runner'))
  );

  assert.deepEqual(withoutRunner, plan(projects, ['c-e2e']).include);
});

test('自有 Mac：两个有 Docker 的池不会领到同一片，没有合适的 job 时留空', () => {
  const pools = [MAC_POOLS[0], { ...MAC_POOLS[0], runner: ['self-hosted', 'docker'] }, MAC_POOLS[1]];

  assert.deepEqual(onMac(plan([FULLSTACK], [], { macPools: pools })), [
    ['admin react 3/5', 'X64'],
    ['admin vue 3/5', 'docker']
  ]);
  assert.deepEqual(onMac(plan(['solo-e2e'], [], { macPools: pools })), []);
});

test('自有 Mac：真实清单里的 key 都是计划里真有的 job，改分片数后不会静默失效', () => {
  const keys = new Set(plan([FULLSTACK, ...WEB_E2E]).include.map(job => job.key));

  for (const key of [...MAC_DOCKER_JOBS, ...MAC_PLAIN_JOBS]) assert.ok(keys.has(key), key);
});

test('CLI 的 --mac-pools：空串等于没有 Mac，写错格式直接报错', () => {
  const args = [`--local=${WEB_E2E.join(',')}`, '--remote=', '--desktop=false'];
  const pools = value => runCli(...args, `--mac-pools=${value}`);

  assert.deepEqual(onMac(JSON.parse(pools('').stdout)), []);
  assert.equal(onMac(JSON.parse(pools(JSON.stringify(MAC_POOLS)).stdout)).length, 2);
  for (const bad of [
    'yes',
    '{}',
    '[{"runner":"macos","docker":true,"jobs":1}]',
    '[{"runner":["macOS"],"docker":true,"jobs":1}]',
    '[{"runner":["self-hosted"],"docker":"no","jobs":1}]',
    '[{"runner":["self-hosted"],"docker":true,"jobs":-1}]'
  ]) {
    const result = pools(bad);
    assert.notEqual(result.status, 0, bad);
    assert.match(result.stderr, /mac-pools/, bad);
  }
});
