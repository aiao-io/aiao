/**
 * 三端全栈用例的结果比对（ADMIN-US-225 AC#7）：读 Playwright 的 JSON 报告，按组比较三端项目——中文一组
 * （react、angular、vue）、英文一组（react-en、angular-en、vue-en，只跑带 @bilingual 标签的用例）与全流程一组
 * （fullflow-react、fullflow-angular、fullflow-vue：管理端每一端配同一个用户端跑 ADMIN-US-286 AC#18 的全流程，每一步是一条用例，
 * 所以逐步比对）。同一组里三端执行的用例（文件 › 套件 › 标题）集合必须相同、结果一致，按端跳过的用例与某端独有或缺少的用例都使比对失败。
 * 只在已部署目标下运行的项目（`rls`、`otp-*`、`smoke-*`）、用户端自己的项目（`storefront`、`storefront-en`）与 ADMIN-US-226 的验证项目
 * 不参与比较。
 *
 * 完整拓扑下两组都必须有用例：各故事 AC 承诺「界面语言中文与英文各一遍」，三个 -en 项目一条都没跑（`@bilingual` 标签被批量误删、-en 项目的
 * grep 配置改坏）时，英文一遍的覆盖就静默消失了，比对必须因此失败，不能把「英文一组没有用例」当成常态放行。已部署
 * 目标（托管验收，见 `deploy/scripts/e2e-hosted.mjs`）的 Playwright 配置里没有 -en 项目，调用显式写明口径的
 * {@link compareFrameworks}。命令行入口（`e2e-own-stack.mjs` 的完整入口与 CI 的三端比对）默认就要求英文一组；只跑了部分用例的本机调试
 * （`--grep`、某个不带 `@bilingual` 的新用例文件）英文项目本来就可能没有用例，用环境变量 `ADMIN_E2E_PARITY_ENGLISH=optional` 明示，
 * 取值只认 `required` / `optional`，写错直接报错。全流程一组同理：完整入口与 CI 都要求它有用例（已部署目标没有用户端，也就没有这一组），
 * 只跑了部分用例的本机调试用 `ADMIN_E2E_PARITY_FULLFLOW=optional` 明示。
 *
 * CI 只改用户端时显式指定 `ADMIN_E2E_SCOPE=storefront`，只要求全流程一组，三端必须逐步一致。
 * 用法：`node scripts/framework-parity.mjs <report.json> [<report.json> ...]`；有差异时逐条列出并以非零状态退出。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 参与比对的三端项目（中文一组）。 */
export const frameworks = ['react', 'angular', 'vue'];
/** 英文一组：同一组三端，项目名带 `-en`。 */
export const englishFrameworks = frameworks.map(name => `${name}-en`);
/** 全流程一组（ADMIN-US-286 AC#18）：管理端每一端配同一个用户端，项目名带 `fullflow-` 前缀。 */
export const fullflowFrameworks = frameworks.map(name => `fullflow-${name}`);
const comparedProjects = new Set([...frameworks, ...englishFrameworks, ...fullflowFrameworks]);

/** 把报告里的套件树展开成「用例键 → 项目 → 结果」。 */
function collect(suites, trail, outcomes, duplicates) {
  for (const suite of suites ?? []) {
    const here = trail.length ? [...trail, suite.title] : [suite.file ?? suite.title];
    for (const spec of suite.specs ?? []) {
      const key = [...here, spec.title].join(' › ');
      const byProject = outcomes.get(key) ?? new Map();
      for (const test of spec.tests ?? []) {
        if (!comparedProjects.has(test.projectName)) continue;
        if (byProject.has(test.projectName)) duplicates.push(`${test.projectName} 重复执行了用例：${key}`);
        byProject.set(test.projectName, test.status);
      }
      outcomes.set(key, byProject);
    }
    collect(suite.suites, here, outcomes, duplicates);
  }
  return outcomes;
}

/**
 * 比较一组三端项目的用例集合与结果。
 * @param {Map<string, Map<string, string>>} outcomes 用例键 → 项目 → 结果
 * @param {string[]} group 这一组的三个项目名
 * @param {boolean} required 这一组必须有用例
 * @returns {string[]}
 */
function compareGroup(outcomes, group, required) {
  const relevant = [...outcomes].filter(([, byProject]) => group.some(name => byProject.has(name)));
  const errors = [];
  if (required)
    for (const name of group)
      if (!relevant.some(([, byProject]) => byProject.has(name))) errors.push(`${name} 没有执行任何用例`);
  for (const [key, byProject] of relevant) {
    for (const name of group) {
      if (!byProject.has(name)) errors.push(`${name} 缺少用例：${key}`);
      else if (byProject.get(name) === 'skipped') errors.push(`${name} 跳过了用例：${key}`);
    }
    const present = group.filter(name => byProject.has(name) && byProject.get(name) !== 'skipped');
    if (present.length === group.length && new Set(present.map(name => byProject.get(name))).size > 1)
      errors.push(`三端结果不一致：${key}（${group.map(name => `${name}: ${byProject.get(name)}`).join('，')}）`);
  }
  return errors;
}

/**
 * @param {{ suites?: object[] }[]} reports Playwright JSON 报告
 * @param {{ chinese?: boolean, english: boolean, fullflow: boolean }} options `english` / `fullflow` 为 true 时英文一组 / 全流程一组也必须有用例；
 *   没有默认值，调用方必须明示本次运行有没有这两组
 * @returns {string[]}
 */
function compareReports(reports, { chinese = true, english, fullflow }) {
  const duplicates = [];
  const outcomes = collect(
    reports.flatMap(report => report.suites ?? []),
    [],
    new Map(),
    duplicates
  );
  const errors = [
    ...duplicates,
    ...compareGroup(outcomes, frameworks, chinese),
    ...compareGroup(outcomes, englishFrameworks, english),
    ...compareGroup(outcomes, fullflowFrameworks, fullflow)
  ];
  const order = message => (message.endsWith('没有执行任何用例') ? 0 : 1);
  return errors.sort((a, b) => order(a) - order(b));
}

/**
 * 完整拓扑（本机一次性栈、CI 的三端分片）：中文、英文与全流程三组都必须有用例，各组各自三端比对。
 * @param {...{ suites?: object[] }} reports Playwright JSON 报告
 * @returns {string[]} 差异；空数组即一致
 */
export function compareBilingualFrameworks(...reports) {
  return compareReports(reports, { english: true, fullflow: true });
}

/**
 * 已部署目标（托管验收）：它的项目只有中文三端，没有 -en 项目、也没有用户端与全流程项目，所以只要求中文一组有用例；另两组一旦出现，
 * 照常三端比对。完整拓扑不要用它，用 {@link compareBilingualFrameworks}。
 * @param {...{ suites?: object[] }} reports Playwright JSON 报告
 * @returns {string[]} 差异；空数组即一致
 */
export function compareFrameworks(...reports) {
  return compareReports(reports, { english: false, fullflow: false });
}

/**
 * 本轮是否要求某一组有用例（`ADMIN_E2E_PARITY_ENGLISH` 管英文一组，`ADMIN_E2E_PARITY_FULLFLOW` 管全流程一组）：默认要求（`required`
 * 或没有设）。只跑了部分用例的调试（`--grep`、某个不带 `@bilingual` 的新用例文件）这一组本来就可能没有用例，用 `optional` 明示；
 * 完整入口与 CI 不设。写成别的值直接报错，不当成放行。
 * @param {Record<string, string | undefined>} env
 * @param {string} name 环境变量名
 * @returns {boolean}
 */
function requires(env, name) {
  const declared = env[name];
  if (declared === undefined || declared === 'required') return true;
  if (declared === 'optional') return false;
  throw new Error(`${name} 只能是 required 或 optional，实际为「${declared}」`);
}

/** 失败时提示怎样明示「本轮确实没有这一组的用例」：只提这一轮要求了的组。 */
const optionalHints = [
  ['english', 'ADMIN_E2E_PARITY_ENGLISH', '英文'],
  ['fullflow', 'ADMIN_E2E_PARITY_FULLFLOW', '全流程']
];

async function main() {
  const files = process.argv.slice(2);
  if (files.length === 0) throw new Error('Usage: node scripts/framework-parity.mjs <report.json> [<report.json> ...]');
  const scope = process.env.ADMIN_E2E_SCOPE ?? 'all';
  if (!['all', 'no-en', 'storefront'].includes(scope)) throw new Error(`无法识别的 ADMIN_E2E_SCOPE=${scope}`);
  const required =
    scope === 'storefront' ? { chinese: false, english: false, fullflow: true }
    : scope === 'no-en' ? { english: false, fullflow: requires(process.env, 'ADMIN_E2E_PARITY_FULLFLOW') }
    : {
        english: requires(process.env, 'ADMIN_E2E_PARITY_ENGLISH'),
        fullflow: requires(process.env, 'ADMIN_E2E_PARITY_FULLFLOW')
      };
  const reports = await Promise.all(files.map(async file => JSON.parse(await readFile(file, 'utf8'))));
  const errors = compareReports(reports, required);
  if (errors.length) {
    const hint = optionalHints
      .filter(([group]) => scope === 'all' && required[group])
      .map(
        ([, variable, group]) =>
          `只跑了部分用例、本轮确实没有${group}用例时，设置 ${variable}=optional 明示（完整入口与 CI 不要设）\n`
      )
      .join('');
    process.stderr.write(`🔴 三端全栈用例不一致：\n${errors.map(error => `  - ${error}`).join('\n')}\n${hint}`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write('✅ 三端全栈用例的文件、标题与结果一致\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
