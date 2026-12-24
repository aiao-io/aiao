/**
 * 对部署地址跑 e2e（`e2e-deployed.mjs`，Nx 目标 `rx-admin-template:e2e-local`）的判定逻辑（ADMIN-US-270 AC#5、AC#6、AC#10 的本地口径）：
 * 解析参数、汇总 Playwright 的 JSON 报告、核对运行前后在线的发布、三端比对与「这次运行算不算通过」；回滚演练（`rollback-drill.mjs`）
 * 的浏览器冒烟按同一判定。这里没有 I/O，读数由调用方取好交进来，单测见 `e2e-run.spec.mjs`。
 */
import { compareFrameworks } from '../../../../packages/rx-collaboration/scripts/framework-parity.mjs';
import { frameworks } from './paths.mjs';

const projectFlag = '--project=';

/**
 * 把 `--project <名>` 写成 `--project=<名>`，其余参数原样保留。Playwright 的 `--project <project-name...>` 是可变参数：分开写时它把
 * 后面所有不以 `-` 开头的参数都当成项目名，`--project rls e2e/collaboration.spec.ts` 里的用例文件就成了一个不存在的项目；
 * 写成 `--project=<名>` 只取一个值，用例文件仍是文件过滤。这里的 `--project` 每次只跟一个项目名。
 * @param {string[]} argv
 * @returns {string[]}
 */
function projectFlags(argv) {
  const args = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg !== '--project' && arg !== projectFlag) {
      args.push(arg);
      continue;
    }
    const name = arg === '--project' ? argv[index + 1] : undefined;
    if (!name || name.startsWith('-')) throw new Error('--project 后面要跟一个项目名');
    args.push(`${projectFlag}${name}`);
    index += 1;
  }
  return args;
}

/**
 * 解析 `e2e-deployed.mjs` 的参数：`--otp <秒>`（AC#4 预演，只跑三端的 `otp-<端>` 项目）由脚本自己处理，其余交给 Playwright，
 * 其中 `--project <名>` 写成 `--project=<名>`（见 {@link projectFlags}），所以项目与用例文件可以按任意顺序给，例如 CI 第 5 步的
 * `--project react --project angular --project vue --project rls e2e/collaboration.spec.ts e2e/deployed-rls.spec.ts`。
 * @param {string[]} argv 命令行参数（不含 node 与脚本路径）
 * @returns {{ otpSeconds: number | null, args: string[], projects: string[], kind: 'otp' | 'smoke' | 'e2e' }}
 *   `args` 交给 Playwright（也记进运行记录）；`projects` 是指定的项目（空数组即全部项目）；`kind` 是运行记录的种类
 *   （验证码预演、回滚演练的冒烟或协作 e2e）
 */
export function parseRunArgs(argv) {
  const otpIndex = argv.indexOf('--otp');
  const otpSeconds = otpIndex === -1 ? null : Number(argv[otpIndex + 1]);
  if (otpIndex !== -1 && !(Number.isInteger(otpSeconds) && otpSeconds > 0)) throw new Error('--otp 需要一个正整数秒数');
  const rest = otpIndex === -1 ? argv : argv.filter((_, index) => index !== otpIndex && index !== otpIndex + 1);
  const otpProjects = otpSeconds ? frameworks.map(name => `${projectFlag}otp-${name}`) : [];
  const args = [...otpProjects, ...projectFlags(rest)];
  const projects = args.filter(arg => arg.startsWith(projectFlag)).map(arg => arg.slice(projectFlag.length));
  const kind =
    otpSeconds ? 'otp'
    : projects.some(name => name.startsWith('smoke-')) ? 'smoke'
    : 'e2e';
  return { otpSeconds, args, projects, kind };
}

/**
 * Playwright JSON 报告里的统计（`stats`）与失败、跳过的用例（按「项目 › 标题」）。
 * @param {{ stats?: Record<string, number>, suites?: object[] }} report
 * @returns {{ expected: number, unexpected: number, skipped: number, flaky: number, durationMs: number, failures: string[], skippedTests: string[] }}
 */
export function summarizeReport(report) {
  const failures = [];
  const skippedTests = [];
  const visit = suite => {
    for (const spec of suite.specs ?? [])
      for (const item of spec.tests ?? []) {
        if (item.status === 'unexpected') failures.push(`${item.projectName} › ${spec.title}`);
        if (item.status === 'skipped') skippedTests.push(`${item.projectName} › ${spec.title}`);
      }
    for (const child of suite.suites ?? []) visit(child);
  };
  for (const suite of report.suites ?? []) visit(suite);
  const { expected = 0, unexpected = 0, skipped = 0, flaky = 0, duration = 0 } = report.stats ?? {};
  return { expected, unexpected, skipped, flaky, durationMs: Math.round(duration), failures, skippedTests };
}

/** 一端的读数不是 `current` 指向的发布的地方。 */
function siteProblems(name, site, current) {
  if (!site) return [`${name} 没有读数`];
  if (site.error) return [`${name} 读取失败：${site.error}`];
  const problems = [];
  if (!site.index) problems.push(`${name} 送出的首页不是发布 ${current} 的`);
  if (site.release !== current) problems.push(`${name} 经改写访问的函数报告的发布是 ${site.release ?? '无'}`);
  return problems;
}

/**
 * 某一刻在线的发布：`current` 链接（三端当前版本）、函数链接、函数经网关的健康检查报告的发布 ID，以及三端各自送出的首页
 * （与 `current` 指向的发布目录里的那一份逐字节相同）和经 `/collaboration-api/health` 改写访问的函数报告的发布 ID——全部是同一个
 * 发布才算一致。
 * @param {{
 *   current: string | null,
 *   functions: string | null,
 *   health: { status: number | null, release: string | null, error?: string },
 *   sites: Record<string, { index: boolean, release: string | null, error?: string } | undefined>
 * }} observation 调用方读到的各处读数
 * @returns {{ release: string | null, problems: string[] }} 一致时 `release` 是那个发布 ID，否则为 null，`problems` 写明哪一处不对
 */
export function agreedRelease({ current, functions, health, sites }) {
  if (!current) return { release: null, problems: ['current 链接没有指向任何发布'] };
  const problems = [];
  if (functions !== current) problems.push(`函数链接指向 ${functions ?? '无'}，current 指向 ${current}`);
  if (health.release !== current)
    problems.push(
      `函数健康检查报告的发布是 ${health.release ?? '无'}（${health.error ?? `HTTP ${health.status}`}），current 指向 ${current}`
    );
  for (const name of frameworks) problems.push(...siteProblems(name, sites[name], current));
  return { release: problems.length ? null : current, problems };
}

/**
 * 运行与发布的关联（写进运行记录）：运行前、运行后各核对一次在线的发布（{@link agreedRelease}），两次都一致、是同一个非空的发布 ID
 * 才算核对过（`releaseVerified`）——这次运行的结果确实属于这个发布，期间没有切换。
 * @param {{ release: string | null, problems: string[] }} before
 * @param {{ release: string | null, problems: string[] }} after
 * @returns {{ releaseBefore: string | null, releaseAfter: string | null, releaseVerified: boolean, releaseProblems: string[] }}
 */
export function releaseAssociation(before, after) {
  return {
    releaseBefore: before.release,
    releaseAfter: after.release,
    releaseVerified: typeof before.release === 'string' && before.release !== '' && before.release === after.release,
    releaseProblems: [
      ...before.problems.map(problem => `运行前：${problem}`),
      ...after.problems.map(problem => `运行后：${problem}`)
    ]
  };
}

/**
 * 三端比对（`compareFrameworks`，与托管验收同一口径：只有中文三端一组）：三端项目都跑了（指定了 react、angular、vue，或者没有指定
 * 项目）才比对，三端执行的用例集合与结果必须相同；只跑 RLS、验证码、冒烟或单独一端时不比对。
 * @param {{ suites?: object[] }} report Playwright JSON 报告
 * @param {string[]} projects 指定的项目（{@link parseRunArgs} 的 `projects`）
 * @returns {string[] | null} 差异（空数组即一致）；不比对时为 null
 */
export function frameworkParity(report, projects) {
  const allFrameworks = projects.length === 0 || frameworks.every(name => projects.includes(name));
  return allFrameworks ? compareFrameworks(report) : null;
}

/**
 * 一次运行为什么不算通过（空数组即通过）：有失败的用例；有跳过的用例（`deployed-otp.spec.ts`、`deployed-smoke.spec.ts` 缺环境变量时
 * 自行跳过，只看失败数会把它当成通过）；一例都没通过；运行前后在线的发布没有核对一致；三端不一致；AC#4 用例账号清理失败。
 * @param {{
 *   expected?: number, unexpected?: number, skipped?: number,
 *   releaseBefore?: string | null, releaseAfter?: string | null, releaseVerified?: boolean,
 *   parity?: string[] | null, cleanup?: { failures: string[] } | null
 * }} run 运行记录
 * @returns {string[]}
 */
export function runProblems(run) {
  const problems = [];
  if (run.unexpected > 0) problems.push(`失败 ${run.unexpected} 例`);
  if (run.skipped > 0) problems.push(`跳过 ${run.skipped} 例（用例自行跳过不算通过）`);
  if (!(run.expected > 0)) problems.push('没有一例通过');
  if (run.releaseVerified !== true)
    problems.push(
      `运行前后在线的发布没有核对一致（运行前 ${run.releaseBefore ?? '无'}，运行后 ${run.releaseAfter ?? '无'}）`
    );
  if (run.parity?.length) problems.push(`三端不一致 ${run.parity.length} 处`);
  const cleanupFailures = run.cleanup?.failures ?? [];
  if (cleanupFailures.length) problems.push(`清理 AC#4 用例账号失败 ${cleanupFailures.length} 个`);
  return problems;
}

/**
 * 回滚演练里浏览器冒烟的结论（ADMIN-US-270 AC#10）：`e2e-deployed.mjs` 正常退出还不够——这次冒烟新追加的运行记录里恰好一条冒烟，
 * 它跑在回滚的目标发布上（`releaseBefore`），按 {@link runProblems} 没有问题。
 * @param {{ error: Error | null, runs: { kind: string, releaseBefore?: string | null }[], release: string }} input
 *   `error` 是冒烟进程的失败（正常退出为 null），`runs` 是冒烟期间追加进 `acceptance.jsonl` 的记录，`release` 是回滚的目标发布
 * @returns {string} `passed`，或 `failed: <原因>`
 */
export function smokeOutcome({ error, runs, release }) {
  const problems = error ? [`冒烟进程失败：${error.message}`] : [];
  const smoke = runs.filter(run => run.kind === 'smoke');
  if (smoke.length !== 1) problems.push(`这次冒烟应追加 1 条运行记录，实际 ${smoke.length} 条`);
  else if (smoke[0].releaseBefore !== release)
    problems.push(`冒烟跑在发布 ${smoke[0].releaseBefore ?? '无'} 上，应是 ${release}`);
  else problems.push(...runProblems(smoke[0]));
  return problems.length ? `failed: ${problems.join('；')}` : 'passed';
}
