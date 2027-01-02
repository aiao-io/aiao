/**
 * scripts/ci/plan-test-lanes.mjs
 *
 * 把「本次要跑 test 的项目」分到若干条 CI lane（一条 lane = 一个并行 GitHub job），
 * 输出可直接喂给 `strategy.matrix` 的 JSON。
 *
 * 为什么需要它：
 *   公开仓库的 Actions 分钟数不要钱，稀缺的是墙钟时间。把全部 test 任务塞进
 *   一个 job 串行跑（旧 CI 的做法）要 17 分钟，其中最后 8 分钟只有 pglite 一个
 *   任务在跑。横向铺开成 N 个 job 是唯一免费的加速手段。
 *
 * 为什么是脚本而不是在 workflow 里写死项目名：
 *   写死的清单会在新增包时静默漏测 —— 新包既不在任何 lane 里，CI 也不会报错。
 *   这里从 `nx show projects` 的实际输出分桶，并断言每个项目的 `test` 恰好落在一条 lane；
 *   有内存用例的项目（`--memory-projects`）另在内存 lane 跑它的 `test-memory`，所以会出现两次。
 *
 * 用法：
 *   node scripts/ci/plan-test-lanes.mjs --projects=a,b,c [--lanes=4] [--memory-projects=x]
 *   → {"include":[{"lane":"supabase","label":"supabase","projects":"...","target":"test","supabase":true,"coverage":true},...]}
 *
 * `lane` 与 `label` 是两个东西，别合并：
 *   lane  —— 机器用的稳定 id（`t1`…/`supabase`），进 artifact 名 `coverage-lane-<lane>`，
 *            必须是文件名安全字符。
 *   label —— 人看的 job 名（`test (<label>)`），允许空格和 `+`。
 */

import { pathToFileURL } from 'node:url';

/**
 * 非 Supabase、非分片任务铺开的 lane 上限。
 *
 * PGlite 拆成分片 lane 之后（见 {@link SHARD_PROJECTS}），剩下的项目合计约 2800s（main run 47496181842 / 47485484393 均值），
 * 四条 lane 各约 700s，与两条 PGlite 分片（各约 500~600s）持平。再加 lane 只多占并发位。
 */
export const LANE_COUNT = 4;

/**
 * 按 vitest `--shard` 拆成多条独占 lane 的项目：项目名 → 分片数。
 *
 * PGlite 一个包的 test 占 714~1200s（6 轮 main 实测，随 runner 波动），而其余最重的 lane 只要约 700s：
 * 它单独决定整个 test 阶段的墙钟。vitest 按文件分片，202 个文件拆两半，两条 lane 各跑约一半。
 * Electron 的退回、补列用例逐条开关真实的库，两个 worker 跑了 1960s 还没跑完，
 * 和别的包同一条 lane 超过 job 的 40 分钟上限，被掐断过。
 * 两片的覆盖率由 coverage job 用 scripts/merge-vitest-reports.mjs 合并回 `coverage/packages/<pkg>/`，
 * 所以这里登记的项目必须同时在 ci-template.yml 的 coverage job 里有对应的合并步骤（分片 lane 的覆盖率 artifact 叫 `coverage-shard-<项目>-<i>`，不进 `coverage-lane-*`）。
 */
export const SHARD_PROJECTS = { 'rx-adapter-pglite': 2, 'rx-adapter-electron': 2 };

/**
 * 需要本地 Supabase Docker 栈的项目。
 * 钉死在同一条 lane：起一次 Supabase 约 60s，散在多条 lane 上就要交多次这笔税。
 */
export const SUPABASE_PROJECTS = ['rx-adapter-supabase', 'dev-rx-supabase'];

/**
 * 内存用例的 target 名。有这个 target 的项目（`--memory-projects`）另开一条 lane 跑它。
 *
 * 按子进程常驻内存判「不随库线性增长」的用例要独占整台机器、串行执行（`fileParallelism: false`），
 * 与别的文件并行时操作系统换页会让测量值飘出几百 MiB。放在 `test` 里时它们排在最后，
 * 一个项目就把整条 lane 拖成长尾：PR #101 上 `rx-adapter-electron` 的两份内存用例串行 469s，
 * 那条 lane 的 Test step 跑了 29 分钟。拆成独立 target 后它与常规用例并行，且不带覆盖率——
 * v8 插桩本身就会抬高 RSS。
 */
export const MEMORY_TARGET = 'test-memory';

/**
 * test 目标不采集覆盖率的项目：`website` 与 `e2e-parity`（三端对拍的共享归一化）跑的是
 * `node --test` 脚本测，`rx-admin-template` 只聚合治理脚本。三者都不经 vitest，也不在覆盖率门禁的范围里
 * （门禁只看 packages/）。
 *
 * 它和别的包同 lane 时无所谓；但只改 website 的 PR 会让它单独成 lane，此时 lane
 * 一个覆盖率文件都没有，上传步骤的 `if-no-files-found: error` 必红（PR #89）。
 * 所以按 lane 标 `coverage`：整条 lane 都在这张表里才标 false，上传步骤据此跳过；
 * 混进任何一个 vitest 项目就标 true，照旧严格要求产物 —— 不把 error 放宽成 warn。
 */
export const NO_COVERAGE_PROJECTS = ['website', 'e2e-parity', 'rx-admin-template'];

/**
 * 各项目 test 任务的实测耗时（秒），只用于 lane 装箱。
 *
 * 来源：main 成功运行 40493402982、40453820388（2026-10-27），取可用冷测均值向上取整。
 * 2026-12-05 按 main run 47496181842 与全量 run 47485484393 的均值更新了耗时变化超过 20% 的项目。
 * PR #228 的 48989478463、48998849905 两轮实测：校准 Admin 三端、协作包与低估超过一分钟的长任务。
 * main 49443395856 补入管理台治理任务组与用户端的耗时。
 * PR #44 的 51705503080 补入 rx-admin-template-fullstack-e2e 的用例脚本自测。
 * 只量 Test step 内相邻串行任务的起始时间差；最后一个量到 Nx 完成行。
 * 排除缓存回放与 build/typecheck，项目内 test-node/test-env 的实测时间合并进 test 权重。
 * 分片项目（{@link SHARD_PROJECTS}）的权重不参与常规装箱，只用于 summary 与估算。
 * 不要拿缓存命中或本地机器耗时回填。
 */
export const WEIGHTS = {
  'rx-adapter-pglite': 996,
  'rx-collaboration': 658,
  'rx-adapter-electron': 1960,
  'dev-rx-angular': 420,
  'rx-adapter-sqliteai': 125,
  'rx-model-angular': 265,
  'rx-adapter-sqlite': 85,
  'rx-plugin-replay': 83,
  'rx-client-generator': 121,
  'rx-adapter-wa-sqlite': 86,
  'rx-devtools-panel': 83,
  'dev-rx-http-server': 139,
  'rx-adapter-sqlite-wasm': 226,
  'dev-rx-tauri': 59,
  rx: 55,
  'angular-todo': 54,
  'rx-adapter-sqlite-core': 47,
  'rx-adapter-supabase': 72,
  'dev-rx-supabase': 115,
  'rx-devtools-extension': 34,
  'rx-plugin-search': 27,
  'rx-plugin-graph': 24,
  'rx-plugin-working-tree': 24,
  utils: 24,
  'dev-rx-vue': 22,
  'dev-rx-miniprogram-alipay-probe': 21,
  'dev-rx-react': 21,
  'dev-rx-electron': 18,
  'rx-model-react': 18,
  'rx-devtools': 16,
  'rx-plugin-sync': 16,
  'rx-model': 29,
  'rx-plugin-history': 15,
  'rx-angular': 13,
  'rx-model-vue': 12,
  'rx-plugin-replay-angular': 12,
  'rx-plugin-working-tree-angular': 12,
  'rx-plugin-search-angular': 11,
  'dev-rx-http': 10,
  'rx-plugin-tree-angular': 10,
  'rx-plugin-graph-angular': 10,
  'rx-adapter-miniprogram': 9,
  'rx-plugin-querycache': 8,
  'rx-react': 8,
  angular: 7,
  'rx-plugin-workspace': 7,
  'rx-test': 7,
  benchmarks: 6,
  'rx-admin-template-fullstack-e2e': 6,
  'code-editor-angular': 6,
  'dev-rx-miniprogram-douyin-spike': 6,
  'rx-plugin-storage': 6,
  'rx-adapter-encrypted': 5,
  'rx-adapter-http': 5,
  'rx-vue': 5,
  'code-editor-vue': 4,
  'rx-plugin-search-react': 4,
  'rx-plugin-search-vue': 4,
  'rx-plugin-tree': 4,
  'code-editor-react': 3,
  'rx-admin-template-react': 32,
  'recipes-domain': 3,
  'rx-adapter-tauri': 3,
  'rx-plugin-graph-react': 3,
  'rx-plugin-graph-vue': 3,
  'rx-plugin-tree-react': 3,
  'rx-plugin-tree-vue': 3,
  'rx-plugin-working-tree-react': 3,
  'rx-plugin-working-tree-vue': 3,
  'rx-taro': 3,
  'code-editor': 2,
  'dev-rx-miniprogram': 2,
  'rx-plugin-replay-react': 2,
  'rx-plugin-replay-vue': 2,
  'orbit-protocol': 2,
  'e2e-parity': 1,
  website: 1,
  'dev-rx-p2p': 28,
  orbit: 11,
  'rx-admin': 5,
  'rx-admin-angular': 65,
  'rx-admin-react': 11,
  'rx-admin-template': 15,
  'rx-admin-template-angular': 181,
  'rx-admin-template-orders': 30,
  'rx-admin-template-shop-server': 10,
  'rx-admin-template-storefront': 22,
  'rx-admin-template-vue': 38,
  'rx-admin-vue': 13,
  'rx-i18n': 17,
  'rx-i18n-angular': 5,
  'rx-i18n-react': 1,
  'rx-i18n-vue': 1,
  'rx-plugin-board': 148,
  'rx-plugin-board-angular': 33,
  'rx-plugin-board-react': 45,
  'rx-plugin-board-vue': 32,
  'rx-plugin-p2p': 4
};

/** 权重表里没登记的新包按这个值估算。宁可高估，避免新包把一条 lane 拖成长尾。 */
const DEFAULT_WEIGHT = 60;

const warnUnweighted = names => {
  console.error(`⚠️  以下项目不在 scripts/ci/plan-test-lanes.mjs 的 WEIGHTS 里，按 ${DEFAULT_WEIGHT}s 估算：`);
  console.error(`   ${names.join(', ')}`);
  console.error('   分桶可能失衡。跑一轮 CI 后把实测耗时补进 WEIGHTS。');
};

/**
 * LPT（longest processing time）装箱：重的先放，每个都放进当前最轻的 lane。
 * 先按 (权重降序, 名字升序) 排序，保证输入顺序不影响结果 —— matrix 必须可复现。
 */
const packLanes = (projects, laneCount, weightOf) => {
  const lanes = Array.from({ length: laneCount }, () => ({ names: [], load: 0 }));
  const ordered = [...projects].sort((a, b) => weightOf(b) - weightOf(a) || a.localeCompare(b));

  for (const name of ordered) {
    const target = lanes.reduce((lightest, lane) => (lane.load < lightest.load ? lane : lightest));
    target.names.push(name);
    target.load += weightOf(name);
  }

  return lanes.filter(lane => lane.names.length > 0);
};

/**
 * lane 的展示名：最重的那个项目 + 「还有几个」，例如 `rx-adapter-pglite +8`。
 *
 * 为什么不直接用 `t1`：序号在 PR 的 checks 列表里等于没说 —— 红了必须点进去
 * 才知道是哪个包。最重的项目既是这条 lane 的耗时主因，也是它最可能红的地方。
 * 序号仍留在 `lane` 字段里（artifact 名要用），两者的映射写进 job summary。
 *
 * @param {string[]} names 按权重降序排列的项目名（packLanes 的插入顺序）
 * @returns {string}
 */
const laneLabel = names => (names.length > 1 ? `${names[0]} +${names.length - 1}` : names[0]);

/**
 * 把项目分到 lane 上，产出 GitHub Actions matrix。
 *
 * @param {object} options
 * @param {string[]} options.projects 本次要跑 test 的项目名
 * @param {number} [options.laneCount] 非 Supabase lane 的上限
 * @param {Record<string, number>} [options.weights] 项目名 → 实测耗时（秒）
 * @param {string[]} [options.supabaseProjects] 需要 Supabase 栈、钉在独立 lane 的项目
 * @param {string[]} [options.noCoverageProjects] test 目标不采集覆盖率的项目
 * @param {string[]} [options.memoryProjects] 有 {@link MEMORY_TARGET} target 的项目，另开一条 lane 跑它
 * @param {Record<string, number>} [options.shardProjects] 按 vitest `--shard` 拆成多条独占 lane 的项目 → 分片数
 * @param {(names: string[]) => void} [options.warn] 权重缺失时的告警出口（测试里可替换）
 * @returns {{ include: { lane: string, label: string, projects: string, target: string, supabase: boolean, coverage: boolean, shard: string }[] }}
 *   `shard` 是传给 vitest 的 `<index>/<count>`，非分片 lane 为空串
 */
export function planTestLanes({
  projects,
  laneCount = LANE_COUNT,
  weights = WEIGHTS,
  supabaseProjects = SUPABASE_PROJECTS,
  noCoverageProjects = NO_COVERAGE_PROJECTS,
  memoryProjects = [],
  shardProjects = SHARD_PROJECTS,
  warn = warnUnweighted
}) {
  const unique = [...new Set(projects)].filter(Boolean);
  const unweighted = unique.filter(name => weights[name] === undefined).sort();
  if (unweighted.length > 0) warn(unweighted);

  const weightOf = name => weights[name] ?? DEFAULT_WEIGHT;
  const needsSupabase = unique.filter(name => supabaseProjects.includes(name)).sort();
  const sharded = unique.filter(name => shardProjects[name] !== undefined).sort();
  const rest = unique.filter(name => !supabaseProjects.includes(name) && shardProjects[name] === undefined);
  const collectsCoverage = names => names.some(name => !noCoverageProjects.includes(name));

  const include = packLanes(rest, laneCount, weightOf).map((lane, index) => ({
    lane: `t${index + 1}`,
    label: laneLabel(lane.names),
    projects: [...lane.names].sort().join(','),
    target: 'test',
    supabase: false,
    coverage: collectsCoverage(lane.names),
    shard: ''
  }));

  // 分片 lane 排在常规 lane 前面：它们是整个 test 阶段最长的几条，先拿到 runner。
  const shardLanes = sharded.flatMap(name =>
    Array.from({ length: shardProjects[name] }, (_, index) => ({
      lane: `${name}-${index + 1}`,
      label: `${name} ${index + 1}/${shardProjects[name]}`,
      projects: name,
      target: 'test',
      supabase: false,
      coverage: collectsCoverage([name]),
      shard: `${index + 1}/${shardProjects[name]}`
    }))
  );
  include.unshift(...shardLanes);

  // Supabase lane 不套 laneLabel：它的看点不是最重的包，而是「这条要起 Docker」。
  if (needsSupabase.length > 0) {
    include.unshift({
      lane: 'supabase',
      label: 'supabase',
      projects: needsSupabase.join(','),
      target: 'test',
      supabase: true,
      coverage: collectsCoverage(needsSupabase),
      shard: ''
    });
  }

  // 内存 lane 只收本次 test 集里的项目：affected 没算到的项目，它的内存用例也不该跑。
  const memory = [...new Set(memoryProjects)].filter(name => unique.includes(name)).sort();
  if (memory.length > 0) {
    const byWeight = [...memory].sort((a, b) => weightOf(b) - weightOf(a) || a.localeCompare(b));
    include.push({
      lane: 'memory',
      label: `${laneLabel(byWeight)} (${MEMORY_TARGET})`,
      projects: memory.join(','),
      target: MEMORY_TARGET,
      supabase: false,
      coverage: false,
      shard: ''
    });
  }

  return { include };
}

const readFlag = (argv, name) => {
  const hit = argv.find(arg => arg.startsWith(`--${name}=`));
  return hit === undefined ? undefined : hit.slice(name.length + 3);
};

/**
 * 解析 `--lanes`。必须显式校验：`Number('abc')` 是 NaN，
 * `Array.from({ length: NaN })` 是空数组 —— 打错一个字就会静默产出空 matrix，
 * CI 上表现为「test job 一个都没起，但全绿」。
 * @param {string | undefined} raw
 * @returns {number}
 */
const parseLaneCount = raw => {
  if (raw === undefined) return LANE_COUNT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    console.error(`--lanes 必须是正整数，收到 ${JSON.stringify(raw)}`);
    process.exit(1);
  }
  return value;
};

const main = argv => {
  const raw = readFlag(argv, 'projects');
  if (raw === undefined) {
    console.error('用法: node scripts/ci/plan-test-lanes.mjs --projects=a,b,c [--lanes=4] [--memory-projects=x]');
    process.exit(1);
  }

  const plan = planTestLanes({
    projects: raw.split(',').map(name => name.trim()),
    laneCount: parseLaneCount(readFlag(argv, 'lanes')),
    memoryProjects: (readFlag(argv, 'memory-projects') ?? '')
      .split(',')
      .map(name => name.trim())
      .filter(Boolean)
  });

  process.stdout.write(`${JSON.stringify(plan)}\n`);
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
