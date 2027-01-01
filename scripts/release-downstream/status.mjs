/**
 * 使用方检查的结论，记成提交上的一条状态（commit status）。
 *
 * 检查要读闭源仓库，只能在维护者本机跑；发布流水线在公开的 Actions 里，读这条状态得知结论。状态与描述人人可见，
 * 所以描述里只有版本号与通过与否，不带任何仓库名。
 *
 * 有本仓库写权限的人都能写这条状态，它防的是忘了跑检查，不防有人故意写假的。谁能发布由 `npm` 环境的审批人决定。
 */

import { FinalError, runCommand, withRetry } from './command.mjs';

/** 状态的名字。 */
export const DOWNSTREAM_CONTEXT = 'release / downstream';

const REPORT_COMMAND = 'node scripts/release-downstream-gate.mjs --report';

/** 状态的描述，流水线拿它核对版本。 */
export const downstreamDescription = (version, passed) => `${version} 使用方检查${passed ? '通过' : '没通过'}`;

/**
 * 把结论写到提交上。没通过也写：否则同一个提交上早先那次「通过」还在，流水线会照它放行。
 *
 * @param {{ run?: typeof runCommand, sleep?: (ms: number) => Promise<unknown>, repository: string, commit: string, version: string, passed: boolean }} options
 */
export async function reportDownstream({ run = runCommand, sleep, repository, commit, version, passed }) {
  const fields = {
    state: passed ? 'success' : 'failure',
    context: DOWNSTREAM_CONTEXT,
    description: downstreamDescription(version, passed)
  };
  const flags = Object.entries(fields).flatMap(([name, value]) => ['-f', `${name}=${value}`]);
  await withRetry(async () => {
    const result = await run('gh', ['api', '--method', 'POST', ...flags, `repos/${repository}/statuses/${commit}`]);
    if (result.status === 0) return;
    if (/\(HTTP 422\)/.test(result.stderr)) {
      throw new FinalError(`GitHub 上没有提交 ${commit}：先把它推上去再跑`);
    }
    const message = `写不了提交状态：${result.stderr.trim()}`;
    throw /\(HTTP 40[134]\)/.test(result.stderr) ? new FinalError(message) : new Error(message);
  }, sleep);
}

/**
 * 确认这个提交的使用方检查已经通过，且查的就是要发的版本。
 *
 * @param {{ github: ReturnType<typeof import('./github.mjs').createGitHub>, repository: string, commit: string, version: string }} options
 */
export async function assertDownstreamPassed({ github, repository, commit, version }) {
  // 这个接口对每个名字只给最新的一条
  const statuses = await github.list(`repos/${repository}/commits/${commit}/status?per_page=100`, 'statuses');
  const found = statuses.find(({ context }) => context === DOWNSTREAM_CONTEXT);
  if (found?.state === 'success' && found.description === downstreamDescription(version, true)) return;
  const actual = found ? `现在的状态是 ${found.state}，描述是「${found.description}」` : '还没有这条状态';
  throw new Error(
    `提交 ${commit} 上没有 ${version} 的使用方检查通过记录（${DOWNSTREAM_CONTEXT}）：${actual}。\n` +
      `在本机检出这个提交，运行 ${REPORT_COMMAND}，通过之后重新运行发布流水线。`
  );
}
