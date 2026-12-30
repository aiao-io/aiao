import { withRetry } from './command.mjs';
import { shortCommit } from './text.mjs';

const CONCLUSIONS = {
  failure: '失败',
  skipped: '被跳过',
  cancelled: '被取消',
  timed_out: '超时',
  startup_failure: '没能启动',
  action_required: '等人批准'
};

const stateOf = ({ status, conclusion }) =>
  status === 'completed' ? (CONCLUSIONS[conclusion] ?? `没有成功（${conclusion}）`) : '还没跑完';

const succeeded = ({ status, conclusion }) => status === 'completed' && conclusion === 'success';

/**
 * 一次运行里每个任务都要成功，不只看清单点名的：各仓库的汇总任务把「被跳过」也当作通过，只看它会漏。
 */
function jobProblems({ workflow, jobs: required, skippable }, run, jobs) {
  const allowed = job => succeeded(job) || (job.conclusion === 'skipped' && skippable.includes(job.name));
  const broken = jobs
    .filter(job => !allowed(job))
    .map(job => `${workflow} 的任务「${job.name}」${stateOf(job)}：${run.html_url}`);
  const absent = required
    .filter(name => !jobs.some(job => job.name === name))
    .map(name => `${workflow} 里没有任务「${name}」：${run.html_url}`);
  const problems = [...broken, ...absent];
  if (problems.length > 0 || succeeded(run)) return problems;
  return [`${workflow} ${stateOf(run)}：${run.html_url}`];
}

/**
 * 一个提交上某个工作流最新一次运行的结果。
 *
 * @param {{ github: ReturnType<typeof import('./github.mjs').createGitHub>, repository: string, commit: string, check: { workflow: string, event?: string, jobs: string[], skippable: string[] } }} options
 * @returns {Promise<{ problems: string[], run?: { workflow: string, url: string, reruns: number } }>}
 */
export async function workflowEvidence({ github, repository, commit, check }) {
  const root = `repos/${github.organization}/${repository}/actions`;
  const runs = await github
    .list(`${root}/workflows/${check.workflow}/runs?head_sha=${commit}&per_page=100`, 'workflow_runs')
    .catch(error => {
      if (error.code === 404) return undefined;
      throw error;
    });
  if (!runs) return { problems: [`没有工作流 ${check.workflow}`] };

  const [latest] = runs
    .filter(run => run.head_sha === commit && (!check.event || run.event === check.event))
    .sort((left, right) => right.run_number - left.run_number);
  if (!latest) {
    const trigger = check.event ? `（${check.event} 触发的）` : '';
    return { problems: [`${check.workflow} 在提交 ${shortCommit(commit)} 上没有运行过${trigger}`] };
  }
  const jobs = await github.list(`${root}/runs/${latest.id}/jobs?filter=latest&per_page=100`, 'jobs');
  return {
    problems: jobProblems(check, latest, jobs),
    run: { workflow: check.workflow, url: latest.html_url, reruns: latest.run_attempt - 1 }
  };
}

/**
 * 使用方仓库自己的升级 PR：从约定的分支到默认分支，还开着。复刻仓库来的不算，结果只认本组织里的运行。
 *
 * @param {{ github: ReturnType<typeof import('./github.mjs').createGitHub>, repository: string, base: string, branch: string, sleep?: (ms: number) => Promise<unknown> }} options
 * @returns {Promise<{ url: string, commit: string, conflicted: boolean, behind: number } | undefined>}
 */
export async function findUpgradePull({ github, repository, base, branch, sleep }) {
  const fullName = `${github.organization}/${repository}`;
  const pulls = await github.list(
    `repos/${fullName}/pulls?state=open&head=${github.organization}:${branch}&per_page=100`
  );
  const listed = pulls.find(pull => pull.base.ref === base && pull.head.repo?.full_name === fullName);
  if (!listed) return undefined;

  // GitHub 在后台计算能不能合并，算完之前是 null
  const pull = await withRetry(async () => {
    const detail = await github.get(`repos/${fullName}/pulls/${listed.number}`);
    if (typeof detail.mergeable !== 'boolean')
      throw new Error(`GitHub 还没算出 ${detail.html_url} 能不能合并，稍后重跑`);
    return detail;
  }, sleep);
  const commit = pull.head.sha;
  const { behind_by: behind } = await github.get(`repos/${fullName}/compare/${base}...${commit}`);
  return { url: pull.html_url, commit, conflicted: !pull.mergeable, behind };
}

/**
 * 一个使用方写死的提交，是不是另一个使用方升级 PR 的提交。
 *
 * @param {{ pin: { repository: string, file: string, key: string }, text: string, commit?: string }} options
 *   `text` 是写着固定提交的文件；`commit` 是对方升级 PR 的提交，没有 PR 时不传
 * @returns {string[]}
 */
export function pinProblems({ pin: { repository, file, key }, text, commit }) {
  const pattern = new RegExp(`\\b${RegExp.escape(key)}\\b["']?\\s*[:=]\\s*["']?([0-9a-f]{40})\\b`, 'g');
  const pinned = [...new Set([...text.matchAll(pattern)].map(([, value]) => value))];
  if (pinned.length === 0) return [`${file} 里找不到 ${key} 的 40 位提交`];
  if (!commit) return [`${file} 的 ${key} 要指向 ${repository} 升级 PR 的提交，但 ${repository} 没有升级 PR`];
  return pinned
    .filter(value => value !== commit)
    .map(value => `${file} 的 ${key} 是 ${shortCommit(value)}，${repository} 升级 PR 的提交是 ${shortCommit(commit)}`);
}
