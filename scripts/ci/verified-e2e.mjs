/**
 * scripts/ci/verified-e2e.mjs
 *
 * 合入 main 之后，内容与 PR 上测过的完全相同时不再重跑 e2e（2026-12-24 实测 e2e 占一轮机时的八成）与模板的独立安装检查（standalone）。
 *
 * PR 的 gate 全部通过之后留一个产物，名字是「工作树内容 + 比较基线」：
 *   e2e-verified-<HEAD 的 tree>-<NX_BASE>
 * main 推送时用自己的 tree 与 NX_BASE 找同名产物。NX_BASE 在 main 上是最近一次成功的提交，在 PR 上是合并预览所基于的 main：
 * 两者相同，说明这个 PR 跑过的 affected 范围恰好是 main 这一轮要跑的，范围之外的在基线上已经通过。
 * 基线不同（上一轮 main 没通过、被后来的推送顶掉，或合并前 main 又前进了）时名字对不上，照常全跑。
 *
 * 只跳过这两样，而且只在 main 也按 affected 跑时跳过。lint、build、单测与覆盖率照跑：main 要写构建缓存与覆盖率基线。
 *
 * 用法：
 *   node scripts/ci/verified-e2e.mjs --name   stdout 是产物名；NX_BASE 不是完整的提交号时是空行
 *   node scripts/ci/verified-e2e.mjs --find   stdout 是 true | false，理由在 stderr
 *   --find 另需 GITHUB_REPOSITORY 与 GH_TOKEN（actions: read）
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const isObjectId = value => /^[a-f0-9]{40}$/.test(value);

/**
 * 记录的名字。
 * @param {string} tree HEAD 的 tree 对象号
 * @param {string} base affected 的比较基线（NX_BASE）
 */
export function verifiedName(tree, base) {
  for (const id of [tree, base]) if (!isObjectId(id)) throw new Error(`不是完整的 Git 对象号：${JSON.stringify(id)}`);
  return `e2e-verified-${tree}-${base}`;
}

/** fork 的 PR 也能上传任意名字的产物，所以只认本仓库分支的 PR 流程，并且那一轮最后是成功的。 */
const trusted = run =>
  run.path === '.github/workflows/pr.yml' &&
  run.event === 'pull_request' &&
  run.conclusion === 'success' &&
  run.head_repository?.id === run.repository.id;

/**
 * 找留下这个名字的、可以采信的那一轮。
 * @param {string} name {@link verifiedName} 的结果
 * @param {(path: string) => Promise<any>} api 读本仓库的 REST 接口，路径不带 `repos/<仓库>/`
 * @returns {Promise<number | undefined>} 运行编号；没有时为 undefined
 */
export async function findVerifiedRun(name, api) {
  const { artifacts } = await api(`actions/artifacts?name=${name}&per_page=100`);
  const own = artifacts.filter(
    ({ name: found, expired, workflow_run: run }) =>
      found === name && !expired && run.head_repository_id === run.repository_id
  );
  for (const { workflow_run: run } of own) if (trusted(await api(`actions/runs/${run.id}`))) return run.id;
  return undefined;
}

const githubApi =
  ({ GITHUB_REPOSITORY: repository, GH_TOKEN: token }) =>
  async path => {
    const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
      headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) throw new Error(`GitHub API ${path}: HTTP ${response.status}`);
    return response.json();
  };

/** 查不到或查询出错都回答 false：多跑一遍，不会漏测。 */
async function find(name) {
  try {
    const run = await findVerifiedRun(name, githubApi(process.env));
    console.error(run ? `e2e 已在 PR 的运行 ${run} 里跑过同样的内容` : `没有可以采信的记录 ${name}`);
    return run !== undefined;
  } catch (error) {
    console.error(`查询记录失败，照常跑 e2e：${error.message}`);
    return false;
  }
}

async function main([mode]) {
  if (mode !== '--name' && mode !== '--find') throw new Error('用法: node scripts/ci/verified-e2e.mjs --name | --find');
  const base = process.env.NX_BASE ?? '';
  const tree = execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { encoding: 'utf8' }).trim();
  const name = isObjectId(base) ? verifiedName(tree, base) : '';
  if (mode === '--name') return process.stdout.write(`${name}\n`);
  return process.stdout.write(`${name !== '' && (await find(name))}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
