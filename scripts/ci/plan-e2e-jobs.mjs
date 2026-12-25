/**
 * scripts/ci/plan-e2e-jobs.mjs
 *
 * 把本次要跑的 e2e 任务（`<项目>:e2e` 与 `<项目>:e2e-remote`）分到 CI job 里，
 * 输出可直接喂给 `strategy.matrix` 的 JSON。
 *
 * 为什么要分组而不是「一个任务一个 job」：
 *   GitHub 免费计划同一时刻最多跑 20 个 Linux job，而一轮 CI 有 14 个 e2e 任务，加上 test lane
 *   等其它 job 一共 30 多个，单个 PR 就会自己排队（main run 47043026314 里 e2e 等了 7 分钟才开跑，
 *   两个 PR 同时跑时排队到 30 分钟）。其中一半任务只跑 1~4 分钟，却要各付约 1 分钟的
 *   checkout + pnpm install + 缓存恢复。把短任务合进同一个 job 串行跑，job 数减半，
 *   每组的总耗时仍短于最慢的 test lane（约 20 分钟），关键路径不变长。
 *
 * 分组规则：
 *   - {@link E2E_GROUPS} 里登记的 (项目, target) 合进同一个 job；本次 affected 里只剩一个时退化成单独 job。
 *   - 没登记的任务各自独占一个 job（重任务 angular / react / vue、新增的 e2e 应用都走这条）。
 *   - {@link DESKTOP_E2E_PROJECT} 永远独占：它的 SUID 沙箱配置步骤在 workflow 里按单项目写死。
 *     桌面链路没变（`--desktop=false`）时整个跳过，它的 dependsOn 里有 electron-builder 打包。
 *
 * 用法：
 *   node scripts/ci/plan-e2e-jobs.mjs --local=a-e2e,b-e2e --remote=c-e2e --desktop=true
 *   → {"include":[{"key":"light","label":"light: a, b","projects":"a-e2e,b-e2e","target":"e2e","supabase":false},...]}
 *
 * 自有 Mac（`--mac-pools`，值来自仓库变量 `MAC_E2E_POOLS`）：只改派机器，给选中的 job 加 `runner` 字段，见 {@link assignMacPools}。
 *
 * `key` 进 artifact 名（`playwright-<key>`），只含文件名安全字符；`label` 是 job 名里给人看的部分。
 */

import { pathToFileURL } from 'node:url';

/** 唯一的桌面 e2e。tauri 的 smoke 不叫 e2e，只进发布链路。 */
export const DESKTOP_E2E_PROJECT = 'dev-rx-electron-e2e';

/**
 * 合并成一个 job 串行跑的 e2e 任务。
 *
 * 分组依据是 main run 47043026314 的 `Run E2E` 实测耗时（秒）：
 *   light   http 150、board 102、supabase 83、devtools-extension 78、p2p 35，合计约 450s
 *   remote  supabase remote 548、p2p remote 226，合计约 770s，且只需拉起一次 Supabase 栈
 * angular 660、react 682、vue 582 与 electron 各自已接近 10 分钟，合并会拉长关键路径，保持独占。
 *
 * 组内任务串行（`--parallel=1`），各 Playwright webServer 的端口互不冲突也不会同时占用。
 */
export const E2E_GROUPS = [
  {
    key: 'light',
    target: 'e2e',
    projects: [
      'dev-rx-http-e2e',
      'dev-rx-board-e2e',
      'dev-rx-supabase-e2e',
      'rx-devtools-extension-e2e',
      'dev-rx-p2p-e2e'
    ]
  },
  {
    key: 'remote',
    target: 'e2e-remote',
    projects: ['dev-rx-supabase-e2e', 'dev-rx-p2p-e2e']
  }
];

/** `no-en`：本次改动与英文界面无关，跳过全部 `-en` 项目（三端英文与用户端英文）。 */
const ADMIN_SCOPES = ['all', 'no-en', 'storefront'];
const ADMIN_FULLSTACK_PROJECT = 'rx-admin-template-fullstack-e2e';
const ADMIN_FULLSTACK_FRAMEWORKS = ['react', 'angular', 'vue'];

/**
 * 三端中文项目的分片数，整轮 CI 的墙钟时间由最慢片决定。一个 worker 时五片平均 36 分钟、最长 47～53 分钟（2026-12-23～24 五轮实测）；
 * 两个 worker 的用时还没有在中文项目上量过，先不减片数。
 * `framework-parity.mjs` 按用例合并所有报告再比对，不依赖分片数。
 */
const ADMIN_ZH_SHARDS = 5;
/** 三端英文项目（`@bilingual` 用例）的分片数：最慢片 45 分钟，其余 27～40 分钟，保持三片。 */
const ADMIN_EN_SHARDS = 3;

/**
 * 管理台全栈之外的用户端（ADMIN-US-283、285、286）：Angular 一端，同一个全栈入口里的 Playwright 项目 `storefront` / `storefront-en`，
 * 不参与三端比对（framework-parity.mjs 只认三端项目）。中文项目近 40 条、英文项目近 30 条（界面文案与无障碍检查两种语言各一遍），
 * 分片数按此排，每片的用例数与三端的分片相当。
 */
const ADMIN_STOREFRONT_SHARDS = { storefront: 3, 'storefront-en': 2 };

/**
 * 三端中英文分片用两个 worker 按文件并行，只跑可并行的用例（工作流按 `tests` 加 `--grep-invert=@exclusive`）。
 * 依据是英文项目：同一轮里同名的 1221 条用例，两个 worker 时单条慢 1.26～1.48 倍，一片的墙钟仍快 1.3～1.5 倍
 * （main run 51335121524、PR run 51476424068）。
 */
const PARALLEL = { workers: 2, tests: 'parallel' };
/**
 * 独占用例（`@exclusive`：接管部署的工作台、调低订单上限）改的是整个栈共用的状态，只能一个 worker。每端合计一两分钟，
 * 单开一个 job 光构建和起栈就更久，所以搭在本来就是一个 worker 的全流程 job 里。
 */
const EXCLUSIVE = { workers: 1, tests: 'exclusive' };

/** 用户端的用例全部要独占部署的工作台：整个项目一个 worker，不分两组。 */
const adminShards = (playwrightProject, total, options = { workers: 1 }) =>
  Array.from({ length: total }, (_, offset) => ({
    key: `admin-fullstack-${playwrightProject}-${offset + 1}`,
    label: `admin ${playwrightProject} ${offset + 1}/${total}`,
    projects: ADMIN_FULLSTACK_PROJECT,
    target: 'e2e',
    supabase: false,
    playwrightProject,
    ...options,
    shard: `${offset + 1}/${total}`
  }));

/**
 * 管理端一端配同一个用户端的全流程（ADMIN-US-286 AC#18，Playwright 项目 `fullflow-<端>`）：一组串行的用例（后一步接着前一步的数据），
 * 不拆片；三端的结果另成一组比对（framework-parity.mjs）。`projects` 是这一端本次在跑的中英文项目，它们的独占用例由这个 job 接着跑。
 */
const fullflowJob = (framework, projects) => {
  const [job] = adminShards(`fullflow-${framework}`, 1, EXCLUSIVE);
  return { ...job, playwrightProject: [job.playwrightProject, ...projects].join(',') };
};

const adminFullstackJobs = scope => {
  const english = scope !== 'no-en';
  const shards = scope === 'storefront' ? {} : { '': ADMIN_ZH_SHARDS, ...(english ? { '-en': ADMIN_EN_SHARDS } : {}) };
  return [
    ...ADMIN_FULLSTACK_FRAMEWORKS.flatMap(framework =>
      Object.entries(shards).flatMap(([suffix, total]) => adminShards(`${framework}${suffix}`, total, PARALLEL))
    ),
    ...Object.entries(ADMIN_STOREFRONT_SHARDS)
      .filter(([playwrightProject]) => english || !playwrightProject.endsWith('-en'))
      .flatMap(([playwrightProject, total]) => adminShards(playwrightProject, total)),
    ...ADMIN_FULLSTACK_FRAMEWORKS.map(framework =>
      fullflowJob(
        framework,
        Object.keys(shards).map(suffix => `${framework}${suffix}`)
      )
    )
  ];
};

const TARGETS = ['e2e', 'e2e-remote'];

/**
 * 派给有 Docker 的自有 Mac 的管理台分片，最长的在前。
 * 顺序是估算：按 2026-12-23～24 三轮单 worker 的逐条实测时长加总，再折成两个 worker（分钟）：33、31、29、28、27、26、26、25，
 * 其余都在 22 以内。有了两个 worker 的实测之后按实测重排。
 * 2026-12-24 试跑：同一片在两台 Mac 上与 GitHub 托管机器用时相当（22 条用例 3.0、3.2 分钟对 3.2 分钟），
 * 省下的是排队时间，所以先派决定整轮时长的长分片。
 */
export const MAC_DOCKER_JOBS = [
  'admin-fullstack-react-3',
  'admin-fullstack-vue-3',
  'admin-fullstack-angular-2',
  'admin-fullstack-angular-3',
  'admin-fullstack-react-4',
  'admin-fullstack-react-2',
  'admin-fullstack-vue-2',
  'admin-fullstack-angular-4'
];

/** 派给没有 Docker 的自有 Mac 的 e2e：不起 Supabase 栈，各约 15 分钟。 */
export const MAC_PLAIN_JOBS = ['dev-rx-angular-e2e-e2e', 'dev-rx-vue-e2e-e2e', 'dev-rx-react-e2e-e2e'];

/**
 * 按池的顺序把 job 改派给自有 Mac：每个池从自己那份清单里依次领 `jobs` 个还没派出去的。
 * 只加 `runner` 字段，不增减 job；清单里的 job 本次不跑时跳过。
 * @param {{ key: string }[]} include
 * @param {{ runner: string[], docker: boolean, jobs: number }[]} pools
 */
const assignMacPools = (include, pools) => {
  const runners = new Map();
  for (const { runner, docker, jobs } of pools) {
    (docker ? MAC_DOCKER_JOBS : MAC_PLAIN_JOBS)
      .filter(key => !runners.has(key) && include.some(job => job.key === key))
      .slice(0, jobs)
      .forEach(key => runners.set(key, runner));
  }
  return include.map(job => (runners.has(job.key) ? { ...job, runner: runners.get(job.key) } : job));
};

/** 剥掉共有的 `dev-rx-` 前缀和 `-e2e` 后缀，只留区分彼此的那一段。不匹配的名字原样保留。 */
const shortName = project => project.replace(/^dev-rx-/, '').replace(/-e2e$/, '');

/**
 * 组内各短名再剥掉共有的 `xxx-` 前缀：admin 组显示成 `angular, react, vue`，
 * 而不是三遍 `rx-admin-template-`。没有共有前缀时原样返回。
 * @param {string[]} names
 * @returns {string[]}
 */
const stripCommonPrefix = names => {
  const [first, ...rest] = names;
  let prefix = first.slice(0, first.lastIndexOf('-') + 1);
  while (prefix && !rest.every(name => name.startsWith(prefix))) {
    prefix = prefix.slice(0, prefix.slice(0, -1).lastIndexOf('-') + 1);
  }
  return names.map(name => name.slice(prefix.length));
};

const soloJob = (project, target) => ({
  key: `${project}-${target}`,
  label: target === 'e2e' ? shortName(project) : `${shortName(project)} remote`,
  projects: project,
  target,
  supabase: target === 'e2e-remote'
});

/**
 * 把 e2e 任务分到 job 上，产出 GitHub Actions matrix。
 *
 * @param {object} options
 * @param {string[]} options.local 本次有 `e2e` target 且受影响的项目
 * @param {string[]} options.remote 本次有 `e2e-remote` target 且受影响的项目
 * @param {boolean} options.desktopChanged 桌面链路是否被本次改动触碰；false 时不跑 {@link DESKTOP_E2E_PROJECT}
 * @param {'all' | 'no-en' | 'storefront'} [options.adminScope] `no-en` 跳过全部英文项目；`storefront` 用户端增量保留用户端中英文和三端全流程
 * @param {{ key: string, target: string, projects: string[] }[]} [options.groups] 分组表
 * @param {{ runner: string[], docker: boolean, jobs: number }[]} [options.macPools] 自有 Mac 的池；空数组表示全部用 GitHub 托管机器
 * @returns {{ include: { key: string, label: string, projects: string, target: string, supabase: boolean, runner?: string[] }[] }}
 */
export function planE2eJobs({ local, remote, desktopChanged, groups = E2E_GROUPS, adminScope = 'all', macPools = [] }) {
  if (!ADMIN_SCOPES.includes(adminScope)) throw new Error(`无法识别的 --admin-scope=${adminScope}`);
  const byTarget = { e2e: local, 'e2e-remote': remote };
  const include = [];

  for (const target of TARGETS) {
    const pending = new Set(
      byTarget[target].filter(project => project && (project !== DESKTOP_E2E_PROJECT || desktopChanged))
    );

    if (target === 'e2e' && pending.delete(ADMIN_FULLSTACK_PROJECT)) include.push(...adminFullstackJobs(adminScope));

    for (const group of groups.filter(entry => entry.target === target)) {
      const members = group.projects.filter(project => pending.has(project) && project !== DESKTOP_E2E_PROJECT);
      members.forEach(project => pending.delete(project));
      if (members.length === 1) include.push(soloJob(members[0], target));
      if (members.length < 2) continue;
      const sorted = [...members].sort();
      include.push({
        key: group.key,
        label: `${group.key}: ${stripCommonPrefix(sorted.map(shortName)).join(', ')}`,
        projects: sorted.join(','),
        target,
        supabase: target === 'e2e-remote'
      });
    }

    [...pending].sort().forEach(project => include.push(soloJob(project, target)));
  }

  return { include: assignMacPools(include, macPools) };
}

const readFlag = (argv, name) => {
  const hit = argv.find(arg => arg.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
};

const splitList = raw =>
  raw
    .split(',')
    .map(name => name.trim())
    .filter(Boolean);

const fail = message => {
  console.error(message);
  process.exit(1);
};

const isMacPool = pool =>
  Array.isArray(pool?.runner) &&
  pool.runner[0] === 'self-hosted' &&
  pool.runner.every(label => typeof label === 'string') &&
  typeof pool.docker === 'boolean' &&
  Number.isInteger(pool.jobs) &&
  pool.jobs >= 0;

/** 空串（变量没设，或本次不许用自有机器）等于没有 Mac；写错格式要报错，否则看起来接上了、实际没用上。 */
const parseMacPools = raw => {
  if (!raw) return [];
  let pools;
  try {
    pools = JSON.parse(raw);
  } catch {
    fail(`--mac-pools 不是合法的 JSON：${raw}`);
  }
  if (!Array.isArray(pools) || !pools.every(isMacPool)) {
    fail(`--mac-pools 要写成 [{"runner":["self-hosted",…],"docker":true,"jobs":1}]，收到 ${raw}`);
  }
  return pools;
};

const main = argv => {
  const local = readFlag(argv, 'local');
  const remote = readFlag(argv, 'remote');
  const desktop = readFlag(argv, 'desktop');
  if (local === undefined || remote === undefined) {
    fail('用法: node scripts/ci/plan-e2e-jobs.mjs --local=a,b --remote=c --desktop=true|false');
  }
  // 打错一个字不能静默变成 false：那会让桌面改动跳过 Electron e2e。
  if (desktop !== 'true' && desktop !== 'false') {
    fail(`--desktop 必须是 true 或 false，收到 ${JSON.stringify(desktop)}`);
  }

  const plan = planE2eJobs({
    local: splitList(local),
    remote: splitList(remote),
    desktopChanged: desktop === 'true',
    adminScope: readFlag(argv, 'admin-scope'),
    macPools: parseMacPools(readFlag(argv, 'mac-pools'))
  });
  process.stdout.write(`${JSON.stringify(plan)}\n`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
