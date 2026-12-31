/**
 * 发布流水线（publish.yml）打头的检查：装依赖、跑全量之前，先确认这次运行有资格往下走。
 *
 *   tag          标签名与包版本一致，远端标签指向当前提交，提交在 `main` 上；把版本与分发标签写进 `GITHUB_OUTPUT`
 *   downstream   使用方检查已经在维护者本机通过，记在这个提交的状态里
 *   environment  `npm` 环境配了审批人、只有 `v*` 标签能部署、管理员也不能跳过审批。环境不存在时 GitHub 会自动建一个
 *                没有任何规则的同名环境，那样点一下运行就直接发布，所以先查
 *
 * 只用 Node 自带模块、`git` 与 `gh`，不需要安装依赖。
 *
 * @example
 * ```bash
 * node scripts/release-check.mjs tag
 * ```
 */

import { appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { scanPackages } from './audit/lib/package-discovery.mjs';
import { assertTaggedCommit, distTagFor, releaseVersion } from './publish-sequential.mjs';
import { runCommand } from './release-downstream/command.mjs';
import { createGitHub } from './release-downstream/github.mjs';
import { assertDownstreamPassed } from './release-downstream/status.mjs';

/** 发布任务用的 GitHub 环境；npm 上的登记也写着它。 */
export const PUBLISH_ENVIRONMENT = 'npm';

const versionOf = workspaceRoot => releaseVersion(scanPackages(join(workspaceRoot, 'packages')));

const gitHubOf = (repository, run) => createGitHub({ organization: repository.split('/')[0], run });

async function assertOnMain(workspaceRoot, run) {
  const { status, stderr } = await run('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'], {
    cwd: workspaceRoot
  });
  if (status === 0) return;
  if (status === 1) throw new Error('标签指向的提交不在 main 上，已停止发布：先合入 main，再给 main 上的提交打标签。');
  throw new Error(`判断不了提交在不在 main 上：${stderr.trim()}`);
}

async function checkTag({ workspaceRoot, env, run }) {
  const version = versionOf(workspaceRoot);
  if (env.GITHUB_REF_NAME !== `v${version}`) {
    throw new Error(`标签 ${env.GITHUB_REF_NAME} 与包版本 ${version} 不一致，已停止发布。`);
  }
  await assertTaggedCommit(workspaceRoot, version, `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}.git`);
  await assertOnMain(workspaceRoot, run);
  const distTag = distTagFor(version);
  appendFileSync(env.GITHUB_OUTPUT, `version=${version}\ndist-tag=${distTag}\n`);
  return `${version} 的标签、提交与包版本一致，发到 ${distTag}`;
}

async function checkDownstream({ workspaceRoot, env, run }) {
  const version = versionOf(workspaceRoot);
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA: commit } = env;
  await assertDownstreamPassed({ github: gitHubOf(repository, run), repository, commit, version });
  return `${version} 的使用方检查已通过`;
}

/** 只有 `v*` 标签能部署到这个环境；没有限定，或还放行了分支，都不算。 */
async function deploysOnlyVersionTags(github, endpoint, { deployment_branch_policy: policy }) {
  if (!policy?.custom_branch_policies) return false;
  const policies = await github.list(`${endpoint}/deployment-branch-policies?per_page=100`, 'branch_policies');
  return policies.length > 0 && policies.every(({ type, name }) => type === 'tag' && name.startsWith('v'));
}

async function checkEnvironment({ env, run }) {
  const repository = env.GITHUB_REPOSITORY;
  const settings = `https://github.com/${repository}/settings/environments`;
  const endpoint = `repos/${repository}/environments/${PUBLISH_ENVIRONMENT}`;
  const github = gitHubOf(repository, run);
  const environment = await github.get(endpoint).catch(error => {
    throw new Error(`读不到 ${PUBLISH_ENVIRONMENT} 环境，没建过就到 ${settings} 建：${error.message}`);
  });
  const problems = [
    ...(environment.protection_rules.some(({ type }) => type === 'required_reviewers') ? [] : ['没有指定审批人']),
    ...((await deploysOnlyVersionTags(github, endpoint, environment)) ? [] : ['没有限定只有 v* 标签能部署']),
    // GitHub 默认允许管理员跳过审批，直接放行部署
    ...(environment.can_admins_bypass === false ? [] : ['没有禁止管理员跳过审批'])
  ];
  if (problems.length > 0) {
    throw new Error(`${PUBLISH_ENVIRONMENT} 环境${problems.join('、')}，已停止发布：到 ${settings} 补上。`);
  }
  return `${PUBLISH_ENVIRONMENT} 环境有审批人，只有 v* 标签能部署，管理员不能跳过审批`;
}

const CHECKS = { tag: checkTag, downstream: checkDownstream, environment: checkEnvironment };

/**
 * 跑一项检查，返回一句结论；不通过时抛错。
 *
 * @param {string} name `tag`、`downstream` 或 `environment`
 * @param {{ workspaceRoot: string, env: NodeJS.ProcessEnv, run?: typeof runCommand }} options
 * @returns {Promise<string>}
 */
export async function checkRun(name, { workspaceRoot, env, run = runCommand }) {
  if (!Object.hasOwn(CHECKS, name)) {
    throw new Error(`用法：node scripts/release-check.mjs <${Object.keys(CHECKS).join('|')}>`);
  }
  return CHECKS[name]({ workspaceRoot, env, run });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  checkRun(process.argv[2] ?? '', { workspaceRoot: process.cwd(), env: process.env })
    .then(message => console.log(`✅ ${message}`))
    .catch(error => {
      console.error(`❌ ${error.message}`);
      process.exitCode = 1;
    });
}
