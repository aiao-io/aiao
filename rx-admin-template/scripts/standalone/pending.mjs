/**
 * 副本里没跑的都登记在 `pending.json`。前两项等拆分计划里别的任务：
 *
 * - `tests` 是单测：写了 `test`（用例名里认得出它的一段）的只跳过那一条，没写的是整个文件在副本里加载不了；
 * - `targets` 是整个不跑的 Nx 目标；
 * - `excluded` 是本来就不在这一步的目标（`*` 结尾的按前缀认），写明原因。
 *
 * 任务做完、允许清单里不再有它的条目时，留着的跳过会报错，不会一直跳下去。
 */
import { applyRules, editJson } from './rules.mjs';

/** @typedef {{ file: string, test?: string, task: string, reason: string }} PendingTest */
/** @typedef {{ target: string, task: string, reason: string }} PendingTarget */
/** @typedef {{ tests: PendingTest[], targets: PendingTarget[], excluded: { targets: string[], reason: string }[] }} Pending */

const nameOf = ({ file, test, target }) => target ?? `${file} ${test ? `「${test}」` : '整个文件'}`;

/**
 * AC 证据表的门禁，与核对它接在 `test` 上的用例。表里登记的用例写成跳过，门禁就报错，所以这两项要在 {@link applyPending} 之前单独跑。
 */
export const evidenceGates = ['ac-continuity-check', 'ac-continuity-test'];

function skipTest(text, { file, test }) {
  const pattern = new RegExp(`\\bit\\((?='[^'\\n]*${RegExp.escape(test)})`, 'g');
  const found = text.match(pattern)?.length ?? 0;
  if (found !== 1)
    throw new Error(`${file} 里有 ${found} 条用例的名字带「${test}」，要正好一条，照现在的名字改 pending.json`);
  return text.replace(pattern, 'it.skip(');
}

const withoutEvidenceGates = {
  reason: 'AC 证据表的门禁在跳过用例之前跑过了',
  files: ['project.json'],
  edit: editJson(project => {
    const { test } = project.targets;
    const missing = evidenceGates.filter(gate => !test.dependsOn.includes(gate));
    if (missing.length) throw new Error(`test 目标没有带上 ${missing.join('、')}`);
    const dependsOn = test.dependsOn.filter(target => !evidenceGates.includes(target));
    return { ...project, targets: { ...project.targets, test: { ...test, dependsOn } } };
  })
};

/**
 * 在副本里跳过登记的用例。有跳过的，`test` 就不再带 {@link evidenceGates}。
 *
 * @param {import('./rules.mjs').Files} files
 * @param {Pending} pending
 * @returns {import('./rules.mjs').Files}
 * @throws 登记的文件或用例已经不在
 */
export function applyPending(files, { tests }) {
  if (tests.length === 0) return files;
  const skips = tests.map(item => ({
    reason: `${item.task} 之前跳过`,
    files: [item.file],
    edit: text => (item.test ? skipTest(text, item) : undefined)
  }));
  return applyRules(files, [...skips, withoutEvidenceGates]);
}

/**
 * 登记与允许清单对账。
 *
 * @param {Pending} pending
 * @param {{ task: string }[]} allowlist `scripts/boundary/allowlist.json`
 * @returns {string[]}
 */
export function pendingProblems({ tests, targets, excluded }, allowlist) {
  const open = new Set(allowlist.map(({ task }) => task));
  const problemOf = item => {
    if (!item.task || !item.reason) return `${nameOf(item)}：要写明任务与原因`;
    return open.has(item.task) ? undefined : `${item.task} 已经做完，不再跳过：${nameOf(item)}`;
  };
  const unexplained = excluded.filter(({ reason }) => !reason);
  return [
    ...[...tests, ...targets].map(problemOf).filter(Boolean),
    ...unexplained.map(item => `${item.targets.join('、')}：要写明原因`)
  ];
}

/**
 * 写成 Markdown，给终端与 CI 的 job summary。
 *
 * @param {Pending} pending
 * @param {{ file: string, kind: string, count: number, task: string }[]} allowlist
 * @returns {string}
 */
export function describePending({ tests, targets, excluded }, allowlist) {
  const byTask = Map.groupBy([...tests, ...targets, ...allowlist], ({ task }) => task);
  const lineOf = item => {
    if (item.kind) return `- 还指着平台仓库：${item.file} → ${item.kind}（${item.count} 处）`;
    return `- 没跑：${nameOf(item)}。${item.reason}`;
  };
  const sections = [...byTask]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([task, items]) => [`### ${task}`, '', ...items.map(lineOf)]);
  const others = excluded.map(item => `- ${item.targets.join('、')}。${item.reason}`);
  return [...sections, ['### 不在这一步', '', ...others]].map(lines => lines.join('\n')).join('\n\n');
}
