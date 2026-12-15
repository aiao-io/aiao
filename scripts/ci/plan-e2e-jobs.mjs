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
 * 三端中文项目的分片数。串行（`--workers=1`）一片 35～51 分钟（2026-12-15 main 一次完整运行实测，angular 与 vue 的最慢片 50、51 分钟），
 * 整轮 CI 的墙钟时间由最慢片决定；排成五片后每片的用例少约五分之一，最慢片预计降到 40 分钟上下。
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
 * 管理端三端各配同一个用户端的全流程（ADMIN-US-286 AC#18）：Playwright 项目 `fullflow-<端>`，同一个全栈入口。
 * 一端只有一组串行的用例（后一步接着前一步的数据），一端一片；三端的结果另成一组比对（framework-parity.mjs）。
 */
const ADMIN_FULLFLOW_SHARDS = Object.fromEntries(
  ADMIN_FULLSTACK_FRAMEWORKS.map(framework => [`fullflow-${framework}`, 1])
);

/** 一个 Playwright 项目按 `total` 片排成的分片 job。 */
const adminShards = (playwrightProject, total) =>
  Array.from({ length: total }, (_, offset) => ({
    key: `admin-fullstack-${playwrightProject}-${offset + 1}`,
    label: `admin ${playwrightProject} ${offset + 1}/${total}`,
    projects: ADMIN_FULLSTACK_PROJECT,
    target: 'e2e',
    supabase: false,
    playwrightProject,
    shard: `${offset + 1}/${total}`
  }));

const adminFullstackJobs = scope => {
  const english = scope !== 'no-en';
  return [
    ...(scope === 'storefront' ? [] : ADMIN_FULLSTACK_FRAMEWORKS).flatMap(framework =>
      [framework, ...(english ? [`${framework}-en`] : [])].flatMap(playwrightProject =>
        adminShards(playwrightProject, playwrightProject.endsWith('-en') ? ADMIN_EN_SHARDS : ADMIN_ZH_SHARDS)
      )
    ),
    ...Object.entries(ADMIN_STOREFRONT_SHARDS)
      .filter(([playwrightProject]) => english || !playwrightProject.endsWith('-en'))
      .flatMap(([playwrightProject, total]) => adminShards(playwrightProject, total)),
    ...Object.entries(ADMIN_FULLFLOW_SHARDS).flatMap(([playwrightProject, total]) =>
      adminShards(playwrightProject, total)
    )
  ];
};

const TARGETS = ['e2e', 'e2e-remote'];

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
 * @returns {{ include: { key: string, label: string, projects: string, target: string, supabase: boolean }[] }}
 */
export function planE2eJobs({ local, remote, desktopChanged, groups = E2E_GROUPS, adminScope = 'all' }) {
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

  return { include };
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
    adminScope: readFlag(argv, 'admin-scope')
  });
  process.stdout.write(`${JSON.stringify(plan)}\n`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
