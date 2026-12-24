/**
 * scripts/ci/flaky-tests.mjs
 *
 * 列出 e2e 里靠重试才通过的用例。只是列出来：不改重试次数，也不影响红绿。
 *
 * 重试有两层，都会把不稳定的用例盖成绿的：
 *   - Playwright 的 `retries: 2`：一条用例最多跑 3 次；
 *   - `Run E2E` 失败后整组再跑，最多 3 遍。第二遍才绿时，Playwright 自己的报告里它是一次通过。
 * 所以报告按遍存放（`round-<n>/`，由 `flaky-reporter.mjs` 写），次数跨遍累计。
 *
 * 用法：
 *   node scripts/ci/flaky-tests.mjs job --key=light --label='light: a, b' --projects=a-e2e,b-e2e --outcome=success \
 *     --reports=<目录> --out=<目录>/light.json --summary="$GITHUB_STEP_SUMMARY"
 *   E2E_MATRIX='{"include":[…]}' node scripts/ci/flaky-tests.mjs run --dir=<目录> --summary="$GITHUB_STEP_SUMMARY"
 *
 * 任务端没什么可说时不写摘要（一轮 30 多个 e2e 任务，全写会把整轮那一处淹没）；整轮端总是写。
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';

const REASON_LENGTH = 160;

/** 仓库是公开的，失败原因会进摘要与制品：先盖住密钥，再截短。 */
const SECRETS = [
  // scheme://user:password@host
  [/\b([a-z][a-z\d+.-]*:\/\/)[^\s/@]+@/gi, '$1***@'],
  // 网址的查询串
  [/(\bhttps?:\/\/[^\s?"'`]+)\?[^\s"'`]*/gi, '$1?***'],
  [/\beyJ[\w-]+(?:\.[\w-]+)*/g, '***'],
  [/\b(Bearer|Basic)\s+[^\s"',]+/gi, '$1 ***'],
  [/\b(?:sb_(?:secret|publishable)|gh[a-z]|github_pat|sk|npm|nxc?)_[\w-]+/gi, '***'],
  // password=…、"token": "…"、ACCESS_KEY: …
  [
    /([\w-]*(?:passw(?:or)?d|passphrase|secret|token|api[-_]?key|access[-_]?key|private[-_]?key)["']?\s*[:=]\s*)(?:"[^"]*"?|'[^']*'?|[^\s,;&}]+)/gi,
    '$1***'
  ]
];
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
/** 32 位以上、字母数字混排、中间没有分隔的一段，多半是密钥；请求标识是 UUID，留着。 */
const maskOpaque = text =>
  text.replace(/[\w+=-]{32,}/g, part => (UUID.test(part) || !/\d/.test(part) || !/[a-z]/i.test(part) ? part : '***'));

/** 报错的第一行：去掉终端颜色，盖住密钥，截短。 */
export const failureReason = message => {
  const line = stripVTControlCharacters(message ?? '')
    .split('\n')
    .map(part => part.trim())
    .find(Boolean);
  if (!line) return '没有写明原因';
  const safe = [...maskOpaque(SECRETS.reduce((text, [pattern, mask]) => text.replace(pattern, mask), line))];
  return safe.length > REASON_LENGTH ? `${safe.slice(0, REASON_LENGTH - 1).join('')}…` : safe.join('');
};

/** 同样的原因合成一条，记下是第几次。 */
const groupFailures = attempts => {
  const groups = new Map();
  for (const [index, { failure }] of attempts.entries()) {
    if (!failure) continue;
    const key = `${failure.reason}\n${failure.at}`;
    const group = groups.get(key) ?? { attempts: [], ...failure };
    group.attempts.push(index + 1);
    groups.set(key, group);
  }
  return [...groups.values()];
};

/** 把各遍的报告按用例合并，尝试按先后排好。 */
const mergeTests = reports => {
  const tests = new Map();
  for (const { round, project, tests: entries } of [...reports].sort((a, b) => a.round - b.round)) {
    for (const { attempts, ...entry } of entries) {
      const key = JSON.stringify([project, entry.projectName, entry.file, entry.title]);
      const merged = tests.get(key) ?? { project, ...entry, attempts: [] };
      merged.attempts.push(...attempts.map(failure => ({ round, failure })));
      tests.set(key, merged);
    }
  }
  return [...tests.values()];
};

const NO_REPORT = {
  success: '没有报告：这一步是通过的，结果来自 Nx 缓存，这次没有重新跑。',
  skipped: '没有报告：任务在跑用例之前就断了。',
  failure: '没有报告：这一步失败了，Playwright 没有写出报告。'
};

const missingReason = (own, outcome) => {
  if (own.some(report => report.tests?.length)) return undefined;
  if (own.some(report => !report.tests)) return '报告读不出来：写到一半就断了。';
  return own.length ? 'Playwright 启动了，但一条用例都没跑到。' : NO_REPORT[outcome];
};

/**
 * 一个 e2e 任务的统计。
 * @param {object} options
 * @param {string} options.key
 * @param {string} options.label
 * @param {string[]} options.projects 这个任务要跑的 Nx 项目
 * @param {'success' | 'failure' | 'skipped'} options.outcome 跑用例那一步的结果
 * @param {number} options.rounds 整组跑了几遍
 * @param {{ round: number, project: string, tests?: object[] }[]} options.reports `tests` 缺失表示文件读不出来
 */
export const summarizeJob = ({ key, label, projects, outcome, rounds, reports }) => ({
  key,
  label,
  rounds,
  flaky: mergeTests(reports.filter(report => report.tests))
    .filter(({ attempts }) => attempts.at(-1)?.failure === null && attempts.some(({ failure }) => failure))
    .map(({ attempts, ...entry }) => ({
      ...entry,
      passedOn: attempts.length,
      passedRound: attempts.at(-1).round,
      failures: groupFailures(attempts)
    })),
  missing: projects.flatMap(project => {
    const reason = missingReason(
      reports.filter(report => report.project === project),
      outcome
    );
    return reason ? [`${project}：${reason}`] : [];
  })
});

const cell = text =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('|', '\\|');
const code = text => `\`${text.replaceAll('`', "'").replaceAll('|', '\\|')}\``;

const failureCell = ({ attempts, reason, at }) =>
  `第 ${attempts.join('、')} 次：${code(reason)}${at ? `（${cell(at)}）` : ''}`;

const testCells = ({ title, file, line, project, projectName, passedOn, passedRound, failures }) => [
  `${cell(title)}<br>${code(`${file}:${line}`)}`,
  cell(projectName ? `${project} · ${projectName}` : project),
  `第 ${passedOn} 次${passedRound > 1 ? `（整组第 ${passedRound} 遍）` : ''}`,
  failures.map(failureCell).join('<br>')
];

const table = (headers, rows) =>
  [headers, headers.map(() => '---'), ...rows].map(cells => `| ${cells.join(' | ')} |`).join('\n');

const HEADERS = ['用例', '哪一端', '第几次通过', '前几次为什么失败'];
const NONE = '没有靠重试通过的用例。';
const heading = count => `### 靠重试才通过的用例${count ? `：${count} 条` : ''}`;
const list = items => items.map(item => `- ${cell(item)}`).join('\n');
const document = parts => `${parts.filter(Boolean).join('\n\n')}\n`;

/** 任务摘要；没有靠重试通过的用例、报告齐全、整组只跑了一遍时返回空串。 */
export const renderJob = ({ flaky, missing, rounds }) => {
  if (!flaky.length && !missing.length && rounds <= 1) return '';
  return document([
    heading(flaky.length),
    flaky.length ? table(HEADERS, flaky.map(testCells)) : NONE,
    rounds > 1 && `整组跑了 ${rounds} 遍。`,
    list(missing)
  ]);
};

/**
 * 整轮汇总。
 * @param {{ key: string, label: string }[]} matrix 本轮要跑的 e2e 任务
 * @param {ReturnType<typeof summarizeJob>[]} summaries 收到的统计
 */
export const renderRun = (matrix, summaries) => {
  const byKey = new Map(summaries.map(summary => [summary.key, summary]));
  const present = matrix.flatMap(({ key }) => byKey.get(key) ?? []);
  const rows = present.flatMap(({ label, flaky }) => flaky.map(entry => [cell(label), ...testCells(entry)]));
  const notes = matrix.flatMap(({ key, label }) => {
    const summary = byKey.get(key);
    if (!summary) return [`${label}：没有统计。任务在拉代码或装依赖时就断了、被取消，或统计没传上来。`];
    return [
      ...(summary.rounds > 1 ? [`${label}：整组跑了 ${summary.rounds} 遍。`] : []),
      ...summary.missing.map(reason => `${label}：${reason}`)
    ];
  });
  const complete = present.length === matrix.length ? `${matrix.length} 个 e2e 任务都有统计。` : '';
  return document([
    heading(rows.length),
    rows.length ? table(['任务', ...HEADERS], rows) : `${NONE}${complete}`,
    list(notes)
  ]);
};

/** 写到一半就断了的文件解析不了，记成 `tests` 缺失；项目名从文件名 `<项目>-<pid>.json` 取。 */
const readReport = (directory, name) => {
  const project = name.replace(/-\d+\.json$/, '');
  try {
    return { project, tests: JSON.parse(readFileSync(join(directory, name), 'utf8')).tests };
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { project };
  }
};

const readRounds = root => {
  const rounds = existsSync(root) ? readdirSync(root).filter(name => /^round-\d+$/.test(name)) : [];
  return {
    rounds: rounds.length,
    reports: rounds.flatMap(name =>
      readdirSync(join(root, name))
        .filter(file => file.endsWith('.json'))
        .map(file => ({ round: Number(name.slice('round-'.length)), ...readReport(join(root, name), file) }))
    )
  };
};

const commands = {
  job({ key, label, projects, outcome, reports, out, summary }) {
    const result = summarizeJob({ key, label, projects: projects.split(','), outcome, ...readRounds(reports) });
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(result));
    appendFileSync(summary, renderJob(result));
  },
  run({ dir, summary }) {
    const { include } = JSON.parse(process.env['E2E_MATRIX']);
    const files = include.map(({ key }) => join(dir, `${key}.json`)).filter(file => existsSync(file));
    appendFileSync(
      summary,
      renderRun(
        include,
        files.map(file => JSON.parse(readFileSync(file, 'utf8')))
      )
    );
  }
};

// gate 用 runner 自带的 Node，不一定有 `import.meta.main`；取真实路径，检出目录在符号链接下时也认得出来
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const names = ['key', 'label', 'projects', 'outcome', 'reports', 'out', 'summary', 'dir'];
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: Object.fromEntries(names.map(name => [name, { type: 'string' }]))
  });
  const command = commands[positionals[0]];
  if (!command) throw new Error('用法: flaky-tests.mjs <job|run> --summary=<文件> …');
  command(values);
}
