/**
 * scripts/release-check.spec.mjs
 *
 * 发布流水线打头的三项检查。远端是本地裸仓库，`gh` 用替身，不联网。
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkRun } from './release-check.mjs';
import { DOWNSTREAM_CONTEXT, downstreamDescription } from './release-downstream/status.mjs';

let root;
let workspaceRoot;
let env;

const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd: workspaceRoot,
    encoding: 'utf8'
  }).trim();

function commitVersion(version) {
  for (const name of ['rx', 'utils']) {
    mkdirSync(join(workspaceRoot, 'packages', name), { recursive: true });
    writeFileSync(
      join(workspaceRoot, 'packages', name, 'package.json'),
      JSON.stringify({ name: `@aiao/${name}`, version })
    );
  }
  git('add', '-A');
  git('commit', '-qm', version, '--no-verify', '--no-gpg-sign');
}

const tag = name => {
  git('tag', '--no-sign', '-am', name, name);
  git('push', '-q', 'origin', name);
};

/** 在 `main` 上打好 `v<version>`，标签与提交都已推到远端。 */
function release(version) {
  commitVersion(version);
  git('push', '-q', 'origin', 'HEAD:main');
  git('fetch', '-q', 'origin');
  tag(`v${version}`);
  env.GITHUB_REF_NAME = `v${version}`;
  env.GITHUB_SHA = git('rev-parse', 'HEAD');
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-check-'));
  workspaceRoot = join(root, 'workspace');
  mkdirSync(join(root, 'acme'), { recursive: true });
  mkdirSync(workspaceRoot);
  execFileSync('git', ['init', '-q', '--bare', join(root, 'acme/platform.git')]);
  git('init', '-q');
  git('remote', 'add', 'origin', join(root, 'acme/platform.git'));
  env = {
    GITHUB_SERVER_URL: pathToFileURL(root).href,
    GITHUB_REPOSITORY: 'acme/platform',
    GITHUB_OUTPUT: join(root, 'output')
  };
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const check = (name, run) => checkRun(name, { workspaceRoot, env, run });

test('tag：正式版发到 latest，候选版发到 next，写进任务输出', async () => {
  for (const [version, distTag] of [
    ['0.1.0-rc.1', 'next'],
    ['0.1.0', 'latest']
  ]) {
    release(version);
    rmSync(env.GITHUB_OUTPUT, { force: true });
    await check('tag');
    assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8'), `version=${version}\ndist-tag=${distTag}\n`);
  }
});

test('tag：标签名与包版本不一致就停', async () => {
  release('0.1.0');
  tag('v0.2.0');
  env.GITHUB_REF_NAME = 'v0.2.0';
  await assert.rejects(check('tag'), /标签 v0\.2\.0 与包版本 0\.1\.0 不一致/);
});

test('tag：运行开始之后标签被移走就停', async () => {
  release('0.1.0');
  const started = env.GITHUB_SHA;
  commitVersion('0.1.0-moved');
  git('push', '-qf', 'origin', 'HEAD:refs/tags/v0.1.0');
  git('checkout', '-q', started);
  await assert.rejects(check('tag'), /不是远端标签 v0\.1\.0 指向的提交/);
});

test('tag：标签打在没合入 main 的提交上就停', async () => {
  release('0.1.0-rc.1');
  commitVersion('0.1.0');
  tag('v0.1.0');
  env.GITHUB_REF_NAME = 'v0.1.0';
  await assert.rejects(check('tag'), /不在 main 上/);
});

test('downstream：读这个提交的状态，版本取自包', async () => {
  release('0.1.0');
  const answer = version => async (command, args) => {
    assert.equal(args.at(-1), `repos/acme/platform/commits/${env.GITHUB_SHA}/status?per_page=100`);
    const statuses = [
      { context: DOWNSTREAM_CONTEXT, state: 'success', description: downstreamDescription(version, true) }
    ];
    return { status: 0, stdout: JSON.stringify([{ total_count: 1, statuses }]), stderr: '' };
  };
  await check('downstream', answer('0.1.0'));
  await assert.rejects(check('downstream', answer('0.1.0-rc.1')), /没有 0\.1\.0 的使用方检查通过记录/);
});

test('environment：没建、没有审批人、没限定标签、管理员能跳过审批，都停下', async () => {
  const endpoint = 'repos/acme/platform/environments/npm';
  const answer = (environment, policies) => async (command, args) => {
    const body = {
      [endpoint]: environment,
      [`${endpoint}/deployment-branch-policies?per_page=100`]: [
        { total_count: policies?.length, branch_policies: policies }
      ]
    }[args.at(-1)];
    return body ?
        { status: 0, stdout: JSON.stringify(body), stderr: '' }
      : { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
  };
  const environment = {
    can_admins_bypass: false,
    protection_rules: [{ type: 'required_reviewers' }, { type: 'branch_policy' }],
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true }
  };
  const versionTags = { type: 'tag', name: 'v*' };
  await check('environment', answer(environment, [versionTags]));

  await assert.rejects(check('environment', answer()), /读不到 npm 环境/);
  await assert.rejects(
    check('environment', answer({ can_admins_bypass: true, protection_rules: [], deployment_branch_policy: null })),
    /没有指定审批人、没有限定只有 v\* 标签能部署、没有禁止管理员跳过审批/
  );
  for (const bypass of [true, undefined]) {
    await assert.rejects(
      check('environment', answer({ ...environment, can_admins_bypass: bypass }, [versionTags])),
      /npm 环境没有禁止管理员跳过审批/
    );
  }
  for (const policies of [[], [versionTags, { type: 'branch', name: 'main' }]]) {
    await assert.rejects(check('environment', answer(environment, policies)), /没有限定只有 v\* 标签能部署/);
  }
});

test('不认识的检查名：报用法', async () => {
  await assert.rejects(check('toString'), /用法/);
});
