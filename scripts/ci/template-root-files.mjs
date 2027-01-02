/**
 * 管理台模板（`rx-admin-template/`）要搬到自己的仓库，模板目录之外的每个已提交文件到时去哪里，都写在这里：带走、照着改写、留给后面的任务在
 * 新仓库里写，或者不带。少登记一个，搬完才发现新仓库缺东西。任务号见 `rx-admin-template/requirements/plans/standalone-repository-tasks.md`。
 *
 * **在仓库根、`scripts/`、`scripts/ci/`、`.github/`、`patches/` 或 `tools/` 新增文件时**，没登记的会报出来。多半和模板无关，在
 * {@link notCarried} 里加一行，写明它是做什么的。
 *
 * 登记的是一整个目录、或者结尾是 `*` 的，里面新增的不会报。`scripts/audit/`、`.github/workflows/` 与 `.github/actions/` 都是整个登记的：
 * 给模板的 CI 加在这三处的文件，要自己登记到 {@link writtenLater}。
 *
 * 清单放在 `scripts/` 而不是模板目录里：加一行不用跑模板的检查，冻结模板（T30）之后别处也照样能加文件。核对由 `pnpm test-scripts` 跑，
 * 每个 PR 都有，没登记的当场就会报出来。
 */
import { carriedFiles, rootConfigFiles } from '../../rx-admin-template/scripts/standalone/root-config.mjs';

/**
 * @typedef {object} Destination 一个去向
 * @property {string} path 文件或目录，相对仓库根；结尾的 `*` 管同一开头的一批
 * @property {string} listedIn 写在哪份清单里
 * @property {string} reason
 * @property {string} [task] 由拆分计划的哪个任务在新仓库里写
 */

/** 新仓库里照着写一份。 */
const writtenLater = [
  {
    task: 'T29',
    paths: ['scripts/commit-lint*', 'scripts/commitizen.mjs', 'scripts/workspace.mjs'],
    reason: 'PR 标题检查，与它引用的类型、scope、分支名单'
  },
  {
    task: 'T33',
    paths: ['requirements/reviews/review.template.md'],
    reason: 'Review 记录的模板，新仓库自己存 Review'
  },
  {
    task: 'T34',
    paths: ['.github/ISSUE_TEMPLATE', '.github/PULL_REQUEST_TEMPLATE.md'],
    reason: 'issue 与 PR 的模板'
  },
  {
    task: 'T34',
    paths: [
      '.github/actions/build-task-prerequisites',
      '.github/actions/configure-apt',
      '.github/actions/nx-cache-restore',
      '.github/actions/playwright-chromium',
      '.github/actions/setup-workspace'
    ],
    reason: '全栈用例、集成用例与部署验收的任务用到的组合动作'
  },
  {
    task: 'T34',
    paths: ['.github/workflows/ci-template.yml'],
    reason: '分片、三端比对、重试报告与受影响范围的判断都在里面，新的 ci.yml 照着另写'
  },
  {
    task: 'T34',
    paths: ['.github/workflows/admin-deploy-acceptance.yml', 'scripts/ci/admin-*'],
    reason: '部署验收与误授权演练，Edge 模式的一组用例，与它们的接线用例'
  },
  {
    task: 'T34',
    paths: ['scripts/ci/integration-job.spec.mjs'],
    reason: '集成用例的任务的接线用例：夹具镜像都预先拉好，并入 gate'
  },
  {
    task: 'T34',
    paths: [
      '.github/dependabot.yml',
      '.github/workflows/codeql.yml',
      '.github/workflows/dependency-review.yml',
      'scripts/audit/workflow-action-pins*'
    ],
    reason: '依赖更新、代码扫描、依赖审查，与第三方动作固定到提交号的检查'
  },
  {
    task: 'T34',
    paths: [
      'scripts/ci/affected-inputs.spec.mjs',
      'scripts/ci/plan-e2e-jobs*',
      'scripts/ci/projects-by-target.mjs',
      'scripts/ci/select-run-mode*',
      'scripts/ci/test-prereq-tasks*',
      'scripts/ci/verified-e2e*'
    ],
    reason: '给用例分片，只跑受影响的，PR 上跑过的同样内容不重跑'
  },
  {
    task: 'T34',
    paths: ['scripts/ci/flaky-*', 'scripts/ci/__fixtures__/flaky-e2e'],
    reason: '靠重试才通过的用例的报告，与它的用例要跑的一组假用例'
  }
];

/** 不带走，写明原因。 */
const notCarried = [
  {
    paths: ['apps', 'benchmarks', 'modules', 'packages', 'website'],
    reason: '平台的公共包、演示应用、基准与官网；模板用到的平台包按包安装'
  },
  { paths: ['docker'], reason: '平台 SQL 与本仓库的 Supabase 栈；模板用的那几份随协作包带来' },
  { paths: ['requirements', 'CHANGELOG.md'], reason: '平台自己的需求与版本记录；模板的需求在它自己的目录里' },
  {
    paths: ['README*', 'CONTRIBUTING*', 'AGENTS.md', 'CLAUDE.md'],
    reason: '写给本仓库的使用者与贡献者；模板有自己的 README 与 AGENTS，要沿用的规则已经写进成品'
  },
  {
    paths: [
      '.agents',
      '.claude',
      '.codex',
      '.mcp.json',
      '.specify',
      'opencode.json',
      '.github/agents',
      '.github/copilot-instructions.md',
      '.github/instructions',
      '.github/prompts',
      '.github/skills',
      'scripts/affected-ci-skill.spec.mjs',
      'scripts/ai-review',
      'scripts/speckit-scripts.spec.mjs'
    ],
    reason: 'AI 助手的设置、技能与它们的用例，写的是本仓库的流程'
  },
  { paths: ['.vscode'], reason: '编辑器的推荐扩展与调试配置，已经拆出去的几个仓库都没有带' },
  { paths: ['.husky'], reason: '本地提交钩子，现在不校验任何分支；新仓库由 CI 查 PR 标题' },
  { paths: ['.dockerignore'], reason: '构建镜像时跳过的文件，模板不构建镜像' },
  {
    paths: [
      'patches/@easyops-cn__docusaurus-search-local@*',
      'patches/@tarojs__vite-runner@*',
      'patches/@vitest__browser-playwright@*',
      'patches/typedoc@*'
    ],
    reason: '官网、小程序、浏览器模式的单测与 API 文档用的补丁，模板用不到'
  },
  { paths: ['tools/ai-migrations'], reason: '升级 Nx 时的说明' },
  { paths: ['migrations.json'], reason: '升级 Nx 时自动生成的迁移清单' },
  {
    paths: ['project.json'],
    reason:
      '本仓库根项目的目标；模板产品根的 project.json 就是新仓库根上的那一份，跑 scripts/ 里用例的 test-scripts 由 T34 在那里另写一个'
  },
  { paths: ['tsconfig.typedoc.json', 'tsdoc.json'], reason: '公共包的 API 文档' },
  { paths: ['vitest.workspace.ts'], reason: 'Vitest 旧版的写法，内容与带走的 vitest.config.mts 相同' },
  {
    paths: ['.github/actions', '.github/workflows'],
    reason: '发布、官网、桌面、基准与 Windows 的工作流，只负责触发的 main.yml 与 pr.yml，和只给它们用的组合动作'
  },
  {
    paths: ['.github/actions/standalone-copy', '.github/workflows/standalone-rehearsal.yml', 'scripts/ci/standalone-*'],
    reason: '搬走之前在仓库外的副本里做的检查与整体预演，搬完就用不到，随模板一起删'
  },
  { paths: ['.github/codecov.yml'], reason: '只统计公共包的覆盖率' },
  { paths: ['scripts/README.md'], reason: 'scripts/ 的索引' },
  { paths: ['scripts/audit'], reason: '平台的门禁脚本；模板要用的单独登记' },
  {
    paths: [
      'scripts/ci/build-writes-own-dist.spec.mjs',
      'scripts/ci/plan-test-lanes*',
      'scripts/ci/run-coverage-suites.spec.mjs',
      'scripts/ci/run-test-lane*',
      'scripts/ci/spec-typecheck-dependencies.spec.mjs'
    ],
    reason: '单测按耗时分组、公共包的覆盖率，和构建与类型检查不互相重写 dist/ 的核对，都按本仓库的包写的'
  },
  {
    paths: [
      'scripts/ci/benchmark-isolation.spec.mjs',
      'scripts/ci/collaboration-benchmark.spec.mjs',
      'scripts/ci/extras-job.spec.mjs',
      'scripts/ci/publish-workflow.spec.mjs',
      'scripts/ci/sql-job.spec.mjs',
      'scripts/ci/standalone-job.spec.mjs',
      'scripts/ci/website-pages.spec.mjs'
    ],
    reason: '基准、文档与产物、发布、平台 SQL、独立安装检查、官网这几个任务的接线用例，任务本身只在本仓库跑'
  },
  { paths: ['scripts/ci/probe-nx-cloud*'], reason: '探测 Nx Cloud，新仓库不连' },
  { paths: ['scripts/ci/template-root-files*'], reason: '这份清单与它的用例' },
  {
    paths: [
      '.verdaccio',
      'scripts/check-externals.mjs',
      'scripts/check-migration-release-gate*',
      'scripts/npm-*',
      'scripts/pack-platform*',
      'scripts/publish-*',
      'scripts/release-*'
    ],
    reason: '公共包的打包、发布与发版前检查'
  },
  {
    paths: [
      'scripts/__fixtures__',
      'scripts/docker-supabase-scripts.spec.mjs',
      'scripts/supabase-*',
      'scripts/test-database.testkit.mjs'
    ],
    reason: '平台 SQL 与本仓库 Supabase 栈的用例'
  },
  {
    paths: [
      'scripts/check-workspace*',
      'scripts/clean.mjs',
      'scripts/preinstall.mjs',
      'scripts/runner*',
      'scripts/test-all*'
    ],
    reason: '本仓库装依赖、清理与全量验证的命令，按它自己的包写的'
  },
  {
    paths: [
      'scripts/coverage-*',
      'scripts/merge-vitest-reports*',
      'scripts/runtimes',
      'scripts/spawn-with-deadline*',
      'scripts/vitest-mock-interception.spec.mjs'
    ],
    reason: '公共包的测试与覆盖率用的工具'
  },
  {
    paths: [
      'scripts/check-doc-code.mjs',
      'scripts/e2e-static-server*',
      'scripts/esbuild',
      'scripts/examples',
      'scripts/git-stats*'
    ],
    reason: '官网、演示应用与样例的工具，和提交统计'
  },
  { paths: ['scripts/gitignore.spec.mjs'], reason: '模板有自己的一份' }
];

const listFile = 'scripts/ci/template-root-files.mjs';
const carriedFile = 'rx-admin-template/scripts/standalone/root-config.mjs';

/** 展开成一个路径一条。 */
const flatten = groups =>
  groups.flatMap(({ paths, ...rest }) => paths.map(path => ({ path, listedIn: listFile, ...rest })));

/** @type {Destination[]} */
export const destinations = [
  ...carriedFiles.map(({ file, reason }) => ({ path: file, listedIn: carriedFile, reason })),
  ...rootConfigFiles.map(path => ({ path, listedIn: carriedFile, reason: '按模板改写的根配置' })),
  ...flatten(writtenLater),
  ...flatten(notCarried)
];

const covers = (path, file) =>
  path.endsWith('*') ? file.startsWith(path.slice(0, -1)) : file === path || file.startsWith(`${path}/`);
const depth = ({ path }) => path.split('/').length;

/** 一个文件归谁管：写得更深的优先，所以能从一个目录里单独挑出几个文件。返回的正好是一条才对。 */
function destinationsOf(file, listed) {
  const found = listed.filter(({ path }) => covers(path, file));
  const deepest = Math.max(...found.map(depth));
  return found.filter(destination => depth(destination) === deepest);
}

/** 该登记的是哪一级：从上往下，第一个里面还没有单独登记过东西的。 */
function unlistedPath(file, listed) {
  const names = file.split('/');
  const levels = names.map((_, index) => names.slice(0, index + 1).join('/'));
  return levels.find(level => !listed.some(({ path }) => path.startsWith(`${level}/`)));
}

function missingProblem(files, listed) {
  const paths = [...new Set(files.map(file => unlistedPath(file, listed)))];
  const entry = `paths: [${paths.map(path => `'${path}'`).join(', ')}], reason: '写它是做什么的'`;
  return [
    `管理台模板（rx-admin-template/）要搬到自己的仓库，没有写明 ${paths.join('、')} 到时去哪里。`,
    `多半和模板无关，在 ${listFile} 的 notCarried 里加一行：`,
    `  { ${entry} }`,
    `模板自己的构建或检查要用到它时（补丁看模板用不用它改的那个包），改为登记在 ${carriedFile} 的 carriedFiles，一个文件一条。`,
    `只有模板的 CI 要用到它时，登记在 ${listFile} 的 writtenLater，T34 是在新仓库里写 CI 的那个任务：`,
    `  { task: 'T34', ${entry} }`
  ].join('\n');
}

/** 同样几条管着的文件只举一个：登记重了一个目录时，里面的每个文件都会撞上。 */
function doubledProblems(managed) {
  const names = ({ found }) => found.map(({ path, listedIn }) => `${path}（${listedIn}）`).join('、');
  const doubled = managed.filter(({ found }) => found.length > 1);
  return [...Map.groupBy(doubled, names)].map(([listed, [{ file }]]) => `${listed} 都管着 ${file}，只留一条`);
}

/**
 * 核对每个文件正好有一个去向，每个去向都还有文件。
 *
 * @param {string[]} files 模板目录之外由 git 跟踪的全部文件，相对仓库根
 * @param {Destination[]} [listed]
 * @returns {string[]} 逐条的问题
 */
export function rootFileProblems(files, listed = destinations) {
  const managed = files.map(file => ({ file, found: destinationsOf(file, listed) }));
  const missing = managed.filter(({ found }) => !found.length).map(({ file }) => file);
  const used = new Set(managed.flatMap(({ found }) => found));
  const idle = listed.filter(destination => !used.has(destination));
  return [
    ...(missing.length ? [missingProblem(missing, listed)] : []),
    ...doubledProblems(managed),
    ...idle.map(({ path, listedIn }) => `${listedIn} 登记的 ${path} 已经没有文件归它管，删掉或者换成新的名字`)
  ];
}
