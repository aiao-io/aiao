/** 这一轮的结论，写成 Markdown 给终端与 CI 的 job summary。 */

/** @typedef {{ title: string, tasks: string[] }} Unrun 没有跑的一批，与它里面的任务（`项目:目标`） */

function verdictOf(problems, unrun) {
  const listed = problems.map(problem => `- ${problem}`).join('\n');
  if (problems.length) return `❌ 模板还不能单独成仓库，${problems.length} 处问题：\n\n${listed}`;
  if (unrun.length) return '⚠️ 跑了的检查没有问题，但有几批没有跑，这一轮不能当成通过';
  return '✅ 模板在仓库外用平台包装得上，检查、集成用例与全栈冒烟都通过';
}

const lineOf = ({ title, tasks }) => `- ${[title, ...(tasks.length ? [tasks.join('、')] : [])].join('：')}`;

/**
 * @param {object} result
 * @param {string[]} result.problems
 * @param {Unrun[]} result.unrun 这一轮没有跑的：用了 `--without-docker`，或者前面的检查没有通过
 * @param {string} result.registered `pending.json` 里登记为不跑的，`describePending()` 的结果
 * @returns {string}
 */
export function describeResult({ problems, unrun, registered }) {
  const sections = [
    verdictOf(problems, unrun),
    ...(unrun.length ? [`## 这次没有跑的\n\n${unrun.map(lineOf).join('\n')}`] : []),
    `## 登记为不跑的\n\n${registered}`
  ];
  return `${sections.join('\n\n')}\n`;
}
