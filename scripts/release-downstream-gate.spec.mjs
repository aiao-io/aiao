/**
 * scripts/release-downstream-gate.spec.mjs
 *
 * 在内存里搭一个组织：每个仓库有默认分支的文件、升级 PR 与 CI 结果，替身 `gh` / `git` 照它作答。不联网。
 */

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { checkRelease, formatReport, parseArgs } from './release-downstream-gate.mjs';
import { DOWNSTREAM_LIST, PRIVATE_LIST_VARIABLE } from './release-downstream/downstream-list.mjs';

const RC = '0.1.0-rc.2';
const RC_COMMIT = 'c'.repeat(40);
const HEAD_COMMIT = 'd'.repeat(40);
const APP_HEAD = 'a'.repeat(40);
const SHELL_HEAD = 'b'.repeat(40);
const SECRET_HEAD = 'e'.repeat(40);

const success = name => ({ name, status: 'completed', conclusion: 'success' });
const run = (overrides = {}) => ({
  id: 1,
  run_number: 1,
  event: 'pull_request',
  status: 'completed',
  conclusion: 'success',
  run_attempt: 1,
  jobs: [success('test'), success('gate')],
  ...overrides
});
const manifest = version => JSON.stringify({ dependencies: { '@aiao/rx': version } });
const lockfile = version => `lockfileVersion: '9.0'\n\npackages:\n\n  '@aiao/rx@${version}':\n    resolution: {}\n`;
const upgraded = { 'package.json': manifest(RC), 'pnpm-lock.yaml': lockfile(RC) };
const pull = (sha, overrides = {}) => ({
  number: 7,
  base: 'main',
  sha,
  mergeable: true,
  behind: 0,
  files: upgraded,
  ...overrides
});

/** 全部通过的组织；每条用例改坏其中一处。 */
const healthyWorld = () => ({
  version: '0.1.0',
  tags: { 'v0.1.0-rc.1': 'f'.repeat(40), [`v${RC}`]: RC_COMMIT },
  changedFiles: [],
  repositories: {
    platform: {
      runs: {
        [RC_COMMIT]: {
          'main.yml': [
            run({
              id: 10,
              event: 'workflow_dispatch',
              jobs: [success('ci / gate'), { ...success('website'), conclusion: 'skipped' }]
            })
          ]
        }
      }
    },
    app: {
      files: { 'package.json': manifest('0.0.33') },
      pull: pull(APP_HEAD),
      runs: { [APP_HEAD]: { 'ci.yml': [run({ id: 20 })] } }
    },
    shell: {
      files: { 'package.json': manifest('0.0.33') },
      pull: pull(SHELL_HEAD, { files: { ...upgraded, '.github/workflows/ci.yml': `env:\n  APP_SHA: ${APP_HEAD}\n` } }),
      runs: { [SHELL_HEAD]: { 'ci.yml': [run({ id: 30, run_attempt: 3 })] } }
    },
    'secret-app': {
      private: true,
      files: { 'package.json': manifest('0.0.33') },
      pull: pull(SECRET_HEAD),
      runs: { [SECRET_HEAD]: { 'ci.yml': [run({ id: 40 })] } }
    },
    old: { files: { 'package.json': manifest('0.0.20') } },
    website: { files: { 'package.json': JSON.stringify({ dependencies: { react: '19.0.0' } }) } },
    retired: { archived: true, files: { 'package.json': manifest('0.0.1') } },
    empty: {}
  }
});

const checks = [{ workflow: 'ci.yml', jobs: ['gate'] }];
const publicList = () => ({
  $schemaVersion: 1,
  organization: 'acme',
  platform: {
    repository: 'platform',
    checks: [{ workflow: 'main.yml', event: 'workflow_dispatch', jobs: ['ci / gate'], skippable: ['website'] }]
  },
  consumers: [
    { repository: 'app', checks },
    { repository: 'shell', checks, pins: [{ repository: 'app', file: '.github/workflows/ci.yml', key: 'APP_SHA' }] }
  ],
  excluded: [{ repository: 'old', reason: 'unmaintained', note: '旧仓库' }]
});
const privateList = () => ({ consumers: [{ repository: 'secret-app', checks }], excluded: [] });

const ok = body => ({ status: 0, stdout: typeof body === 'string' ? body : JSON.stringify(body), stderr: '' });
const httpError = (code, message) => ({ status: 1, stdout: '', stderr: `gh: ${message} (HTTP ${code})\n` });
const NOT_FOUND = httpError(404, 'Not Found');

/** 按组织的内容回答 `gh api <地址>`。 */
function answerGitHub(world, endpoint) {
  const [path, query = ''] = endpoint.split('?');
  const parameters = new URLSearchParams(query);
  const entries = Object.entries(world.repositories);
  if (path === 'orgs/acme') {
    const hidden = entries.filter(([, repository]) => repository.private).length;
    return ok({ public_repos: entries.length - hidden, total_private_repos: hidden + (world.invisible ?? 0) });
  }
  if (path === 'orgs/acme/repos') {
    return ok([
      entries.map(([name, { private: isPrivate = false, archived = false }]) => ({
        name,
        private: isPrivate,
        archived,
        default_branch: 'main'
      }))
    ]);
  }
  const [, , name, ...rest] = path.split('/');
  const repository = world.repositories[name];
  const route = rest.join('/');
  const filesAt = reference => (reference === 'main' ? repository.files : repository.pull?.files);
  if (route.startsWith('git/trees/')) {
    const reference = rest[2];
    const files = filesAt(reference);
    if (!files) return httpError(409, 'Git Repository is empty.');
    const tree = Object.keys(files).map(file => ({
      path: file,
      type: 'blob',
      sha: `${reference}~${encodeURIComponent(file)}`
    }));
    return ok({ truncated: repository.truncated ?? false, tree });
  }
  if (route.startsWith('git/blobs/')) {
    const [reference, file] = rest[2].split('~');
    const bytes = Buffer.from(filesAt(reference)[decodeURIComponent(file)]);
    return ok({ encoding: 'base64', content: bytes.toString('base64'), size: bytes.length });
  }
  const detail = repository.pull && {
    number: repository.pull.number,
    html_url: `https://github.com/acme/${name}/pull/${repository.pull.number}`,
    mergeable: repository.pull.mergeable,
    base: { ref: repository.pull.base },
    head: { sha: repository.pull.sha, repo: { full_name: repository.pull.from ?? `acme/${name}` } }
  };
  if (route === 'pulls') {
    assert.equal(parameters.get('state'), 'open');
    assert.equal(parameters.get('head'), 'acme:chore/aiao-rx-0.1.0');
    return ok([detail ? [detail] : []]);
  }
  if (route.startsWith('pulls/')) return ok(detail);
  if (route.startsWith('compare/')) return ok({ behind_by: repository.pull.behind });
  if (route === 'actions/runs') {
    const listed = Object.entries(repository.runs?.[parameters.get('head_sha')] ?? {}).flatMap(([workflow, runs]) =>
      runs.map(item => ({
        ...item,
        path: `.github/workflows/${workflow}`,
        head_sha: parameters.get('head_sha'),
        html_url: `https://github.com/acme/${name}/actions/runs/${item.id}`
      }))
    );
    return ok([{ total_count: listed.length, workflow_runs: listed }]);
  }
  if (route.startsWith('commits/')) {
    const fromActions = { ...success('test'), conclusion: 'cancelled', app: { slug: 'github-actions' } };
    const reported = [fromActions, ...(repository.appChecks ?? [])];
    return ok([{ total_count: reported.length, check_runs: reported }]);
  }
  if (route.startsWith('actions/runs/')) {
    const found = Object.values(repository.runs)
      .flatMap(workflows => Object.values(workflows).flat())
      .find(({ id }) => id === Number(rest[2]));
    return ok([{ total_count: found.jobs.length, jobs: found.jobs }]);
  }
  return NOT_FOUND;
}

function answerGit(world, args) {
  if (args[0] === 'rev-parse') return ok(`${HEAD_COMMIT}\n`);
  if (args[0] === 'ls-remote') {
    assert.equal(args[2], 'https://github.com/acme/platform.git');
    return ok(
      Object.entries(world.tags)
        .map(([tag, commit]) => `${commit}\trefs/tags/${tag}\n`)
        .join('')
    );
  }
  if (args[0] === 'diff-tree') {
    const zero = '0'.repeat(40);
    return ok(world.changedFiles.map(path => `:000000 100644 ${zero} ${zero} A\0${path}\0`).join(''));
  }
  if (args[0] === 'cat-file' && world.candidateMissing) return { status: 128, stdout: '', stderr: 'fatal: bad object' };
  return ok('');
}

let root;
let workspaceRoot;
let world;
let lists;
let calls;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-downstream-gate-'));
  workspaceRoot = join(root, 'workspace');
  world = healthyWorld();
  lists = { open: publicList(), closed: privateList() };
  calls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function check() {
  const write = (path, value) => writeFileSync(path, JSON.stringify(value));
  mkdirSync(join(workspaceRoot, 'requirements'), { recursive: true });
  mkdirSync(join(workspaceRoot, 'packages/rx'), { recursive: true });
  write(join(workspaceRoot, DOWNSTREAM_LIST), lists.open);
  write(join(workspaceRoot, 'packages/rx/package.json'), { name: '@aiao/rx', version: world.version });
  for (const name of ['rx-angular', 'rx-model', 'rx-react', 'utils']) {
    mkdirSync(join(workspaceRoot, 'packages', name), { recursive: true });
    write(join(workspaceRoot, 'packages', name, 'package.json'), { name: `@aiao/${name}`, version: world.version });
  }
  write(join(root, 'private.json'), lists.closed);
  return checkRelease({
    workspaceRoot,
    env: { [PRIVATE_LIST_VARIABLE]: join(root, 'private.json') },
    sleep: async () => undefined,
    run: async (command, args) => {
      calls.push([command, ...args].join(' '));
      if (command === 'git') return answerGit(world, args);
      return world.answer?.(args.at(-1)) ?? answerGitHub(world, args.at(-1));
    }
  });
}

/** 停下时列出的问题，写成「仓库：内容」。 */
async function problemsOf() {
  const { problems } = await check();
  return problems.map(({ repository, message }) => `${repository}：${message}`);
}

const ciRun = (repository, commit) => world.repositories[repository].runs[commit]['ci.yml'][0];

test('全部使用方都在候选版上通过：没有问题，列出提交、运行地址与重跑次数', async () => {
  const report = await check();
  assert.deepEqual(report.problems, []);
  assert.deepEqual(
    report.rows.map(({ repository, commit, runs }) => [
      repository,
      commit,
      runs.map(({ url, reruns }) => [url, reruns])
    ]),
    [
      ['platform', RC_COMMIT, [['https://github.com/acme/platform/actions/runs/10', 0]]],
      ['app', APP_HEAD, [['https://github.com/acme/app/actions/runs/20', 0]]],
      ['shell', SHELL_HEAD, [['https://github.com/acme/shell/actions/runs/30', 2]]],
      ['secret-app', SECRET_HEAD, [['https://github.com/acme/secret-app/actions/runs/40', 0]]]
    ]
  );
  const text = formatReport(report);
  assert.match(text, /候选版 v0\.1\.0-rc\.2/);
  assert.match(text, /shell.*bbbbbbbb/);
  assert.match(text, /actions\/runs\/30.*重跑 2 次/);
});

test('只读：gh 只发 GET，git 不写任何东西', async () => {
  await check();
  for (const call of calls) {
    assert.match(call, /^(gh api( --paginate --slurp)? \S+$|git (ls-remote|rev-parse|cat-file|diff-tree) )/);
  }
});

describe('AC#1 每个使用方的升级 PR 与 CI 都要齐', () => {
  test('没有升级 PR', async () => {
    delete world.repositories.app.pull;
    const problems = await problemsOf();
    assert.ok(problems.includes('app：没有升级 PR：要有一个从 chore/aiao-rx-0.1.0 到 main、没合并的 PR'), problems);
  });

  test('PR 来自复刻仓库，或目标不是默认分支，都不算', async () => {
    world.repositories.app.pull.from = 'someone/app';
    assert.match((await problemsOf())[0], /^app：没有升级 PR/);
    world = healthyWorld();
    world.repositories.app.pull.base = 'next';
    assert.match((await problemsOf())[0], /^app：没有升级 PR/);
  });

  test('任务失败、被跳过、被取消、超时、没跑完，都点名是哪个任务', async () => {
    const states = [
      [{ conclusion: 'failure' }, '失败'],
      [{ conclusion: 'skipped' }, '被跳过'],
      [{ conclusion: 'cancelled' }, '被取消'],
      [{ conclusion: 'timed_out' }, '超时'],
      [{ status: 'in_progress', conclusion: null }, '还没跑完'],
      [{ status: 'queued', conclusion: null }, '还没跑完']
    ];
    for (const [state, text] of states) {
      world = healthyWorld();
      ciRun('app', APP_HEAD).jobs[0] = { ...success('test'), ...state };
      assert.deepEqual(await problemsOf(), [
        `app：ci.yml 的任务「test」${text}：https://github.com/acme/app/actions/runs/20`
      ]);
    }
  });

  test('必须有的任务根本没出现', async () => {
    ciRun('app', APP_HEAD).jobs = [success('test')];
    assert.deepEqual(await problemsOf(), [
      'app：ci.yml 里没有任务「gate」：https://github.com/acme/app/actions/runs/20'
    ]);
  });

  test('任务都绿、整次运行没成功，也不放行', async () => {
    Object.assign(ciRun('app', APP_HEAD), { status: 'in_progress', conclusion: null });
    assert.deepEqual(await problemsOf(), ['app：ci.yml 还没跑完：https://github.com/acme/app/actions/runs/20']);
  });

  test('清单点名的工作流在 PR 的提交上没有运行', async () => {
    world.repositories.app.runs[APP_HEAD] = { 'e2e.yml': [run({ id: 22 })] };
    assert.deepEqual(await problemsOf(), ['app：ci.yml 在提交 aaaaaaaa 上没有运行过']);
  });

  test('清单没点名的工作流也要全部成功，跑过几次同样只看最新的一次', async () => {
    const workflows = world.repositories.app.runs[APP_HEAD];
    workflows['e2e.yml'] = [
      run({ id: 22, conclusion: 'failure', jobs: [{ ...success('browser'), conclusion: 'failure' }] })
    ];
    assert.deepEqual(await problemsOf(), [
      'app：e2e.yml 的任务「browser」失败：https://github.com/acme/app/actions/runs/22'
    ]);
    workflows['e2e.yml'][0].jobs[0].conclusion = 'skipped';
    assert.match((await problemsOf())[0], /^app：e2e\.yml 的任务「browser」被跳过/);

    workflows['e2e.yml'].push(run({ id: 23, run_number: 2, jobs: [success('browser')] }));
    const report = await check();
    assert.deepEqual(report.problems, []);
    assert.match(formatReport(report), /e2e\.yml {2}https:\/\/github\.com\/acme\/app\/actions\/runs\/23/);
  });

  test('别的应用报在 PR 提交上的检查也要成功，例如 CodeQL 的告警结果', async () => {
    const codeql = {
      name: 'CodeQL',
      status: 'completed',
      conclusion: 'failure',
      html_url: 'https://github.com/acme/app/runs/5',
      app: { slug: 'github-advanced-security' }
    };
    world.repositories.app.appChecks = [codeql];
    assert.deepEqual(await problemsOf(), ['app：检查「CodeQL」失败：https://github.com/acme/app/runs/5']);
    codeql.conclusion = 'success';
    assert.deepEqual(await problemsOf(), []);
  });

  test('同一个提交跑过几次时只看最新的一次', async () => {
    world.repositories.app.runs[APP_HEAD]['ci.yml'].push(
      run({ id: 21, run_number: 2, conclusion: 'failure', jobs: [{ ...success('gate'), conclusion: 'failure' }] })
    );
    assert.match((await problemsOf())[0], /「gate」失败.*runs\/21/);
  });

  test('PR 有冲突就停下；只是落后主分支时提示，不停', async () => {
    world.repositories.app.pull.mergeable = false;
    assert.deepEqual(await problemsOf(), ['app：升级 PR 与 main 有冲突：https://github.com/acme/app/pull/7']);
    world = healthyWorld();
    world.repositories.app.pull.behind = 3;
    const report = await check();
    assert.deepEqual(report.problems, []);
    assert.match(formatReport(report), /落后 main 3 个提交/);
  });

  test('GitHub 一直没算出能不能合并时不放行', async () => {
    world.repositories.app.pull.mergeable = null;
    assert.match((await problemsOf())[0], /^app：.*还没算出/);
  });

  test('几个使用方都有问题时一次全部列出', async () => {
    delete world.repositories.app.pull;
    ciRun('shell', SHELL_HEAD).jobs[1].conclusion = 'failure';
    delete world.repositories['secret-app'].pull;
    const { problems } = await check();
    assert.deepEqual([...new Set(problems.map(({ repository }) => repository))], ['app', 'shell', 'secret-app']);
  });

  test('平台自己要有候选提交上手动触发的全量，推送触发的不算', async () => {
    world.repositories.platform.runs[RC_COMMIT]['main.yml'] = [run({ id: 11, event: 'push' })];
    assert.deepEqual(await problemsOf(), [
      'platform：main.yml 在提交 cccccccc 上没有运行过（workflow_dispatch 触发的）'
    ]);
  });

  test('平台自己只看清单点名的工作流', async () => {
    world.repositories.platform.runs[RC_COMMIT]['nightly.yml'] = [run({ id: 12, conclusion: 'failure' })];
    assert.deepEqual(await problemsOf(), []);
  });
});

describe('AC#2 没登记的使用方', () => {
  const stranger = () => {
    world.repositories.stranger = { files: { 'apps/web/package.json': manifest('0.0.33'), 'package.json': '{}' } };
  };

  test('发正式版与候选版都停下并点名', async () => {
    stranger();
    const expected = [
      'stranger：用到平台包却没有登记：@aiao/rx（apps/web/package.json）；写进 requirements/downstream-repositories.json'
    ];
    assert.deepEqual(await problemsOf(), expected);
    world.version = RC;
    assert.deepEqual(await problemsOf(), expected);
  });

  test('闭源仓库同样拦下，让维护者写进本机的清单', async () => {
    stranger();
    world.repositories.stranger.private = true;
    const { problems } = await check();
    assert.equal(problems[0].private, true);
    assert.match(problems[0].message, /AIAO_PRIVATE_DOWNSTREAM_LIST/);
  });

  test('登记或写明理由排除之后继续', async () => {
    stranger();
    lists.open.excluded.push({ repository: 'stranger', reason: 'name-match-only', note: '同名的另一个包' });
    assert.deepEqual(await problemsOf(), []);
  });

  test('用到很多时只举几处', async () => {
    const names = ['@aiao/rx', '@aiao/rx-angular', '@aiao/rx-model', '@aiao/rx-react', '@aiao/utils'];
    const dependencies = Object.fromEntries(names.map(name => [name, '0.0.33']));
    world.repositories.stranger = { files: { 'package.json': JSON.stringify({ dependencies }) } };
    assert.match(
      (await problemsOf())[0],
      /没有登记：@aiao\/rx（package\.json）、@aiao\/rx-angular（package\.json）、@aiao\/rx-model（package\.json） 等 5 处；/
    );
  });

  test('只用 Rust crate 的仓库也认得出', async () => {
    world.repositories.stranger = { files: { 'src-tauri/Cargo.toml': 'aiao-rx-tauri = { git = "x" }\n' } };
    assert.match((await problemsOf())[0], /aiao-rx-tauri（src-tauri\/Cargo\.toml）/);
  });

  test('登记的使用方改了名或被删掉：点名停下', async () => {
    delete world.repositories['secret-app'];
    assert.deepEqual(await problemsOf(), ['secret-app：组织里没有这个仓库：改了名或删掉了，更新清单']);
  });

  test('已归档的仓库不扫；登记的使用方归档后不再要求升级，但会提示', async () => {
    world.repositories.app.archived = true;
    lists.open.consumers = [lists.open.consumers[0]];
    delete world.repositories.app.pull;
    delete world.repositories.shell;
    const report = await check();
    assert.deepEqual(report.problems, []);
    assert.match(formatReport(report), /app.*已归档/);
    assert.ok(!calls.some(call => call.includes('/retired/')));
  });
});

describe('AC#3 扫描读不全', () => {
  test('没有登录：抛错停下', async () => {
    world.answer = () => ({ status: 4, stdout: '', stderr: 'please run: gh auth login' });
    await assert.rejects(check(), /gh auth login/);
  });

  test('看不到全部闭源仓库：抛错停下', async () => {
    world.invisible = 1;
    await assert.rejects(check(), /闭源仓库应有 2 个，只列出 1 个/);
  });

  test('文件列表被截断：点名停下', async () => {
    world.repositories.website.truncated = true;
    assert.deepEqual(await problemsOf(), ['website：website 的文件列表被截断，扫描不完整']);
  });

  test('接口报错：重试成功就继续，一直报错就点名停下', async () => {
    let failures = 2;
    world.answer = endpoint =>
      endpoint.startsWith('repos/acme/website/') && failures-- > 0 ? httpError(502, 'Server Error') : undefined;
    assert.deepEqual(await problemsOf(), []);
    failures = Infinity;
    assert.match((await problemsOf())[0], /^website：读不到 .*HTTP 502/);
  });

  test('读使用方的 CI 结果出错也不放行', async () => {
    world.answer = endpoint =>
      endpoint.startsWith('repos/acme/app/actions/') ? httpError(500, 'Server Error') : undefined;
    assert.match((await problemsOf())[0], /^app：读不到 .*HTTP 500/);
  });
});

test('AC#4 锁文件里混着别的平台版本：写明仓库与包', async () => {
  world.repositories.app.pull.files = { ...upgraded, 'pnpm-lock.yaml': lockfile('0.0.33') };
  assert.deepEqual(await problemsOf(), [`app：pnpm-lock.yaml 里有不是 ${RC} 的平台包：@aiao/rx@0.0.33`]);
});

describe('AC#5 候选版与要发的提交', () => {
  test('候选版之后又改了代码：列出文件，要求再出一个候选版', async () => {
    world.changedFiles = ['CHANGELOG.md', 'packages/rx/src/a.ts'];
    assert.deepEqual(await problemsOf(), [
      'platform：v0.1.0-rc.2 之后又改了代码，要再出一个候选版：packages/rx/src/a.ts'
    ]);
    assert.ok(calls.includes(`git diff-tree -r --raw -z --no-renames ${RC_COMMIT} ${HEAD_COMMIT}`));
  });

  test('改动很多时只列前几个', async () => {
    world.changedFiles = Array.from(
      { length: 12 },
      (_, index) => `packages/rx/src/${String(index).padStart(2, '0')}.ts`
    );
    assert.match((await problemsOf())[0], /09\.ts 等 12 处$/);
  });

  test('比不出来时算平台的问题，其余使用方照样列出', async () => {
    world.candidateMissing = true;
    delete world.repositories.app.pull;
    const problems = await problemsOf();
    assert.match(problems[0], /^platform：本地没有候选版的提交/);
    assert.ok(problems.some(problem => problem.startsWith('app：没有升级 PR')));
  });

  test('没有候选版：停下，不再逐个查使用方', async () => {
    world.tags = { 'v0.1.0-beta.1': RC_COMMIT };
    assert.deepEqual(await problemsOf(), ['platform：远端没有候选标签 v0.1.0-rc.N：先发候选版，让使用方升级并测试']);
    assert.ok(!calls.some(call => call.includes('/pulls')));
  });
});

describe('AC#7 使用方之间的固定提交', () => {
  test('固定的提交不是对方升级 PR 的提交：停下', async () => {
    const other = '9'.repeat(40);
    world.repositories.shell.pull.files['.github/workflows/ci.yml'] = `env:\n  APP_SHA: "${other}"\n`;
    assert.deepEqual(await problemsOf(), [
      'shell：.github/workflows/ci.yml 的 APP_SHA 是 99999999，app 升级 PR 的提交是 aaaaaaaa'
    ]);
  });

  test('找不到固定提交的写法，或文件不在：停下', async () => {
    world.repositories.shell.pull.files['.github/workflows/ci.yml'] = 'env:\n  APP_SHA: main\n';
    assert.match((await problemsOf())[0], /^shell：.*找不到 APP_SHA 的 40 位提交/);
    delete world.repositories.shell.pull.files['.github/workflows/ci.yml'];
    assert.match((await problemsOf())[0], /^shell：.*找不到 APP_SHA 的 40 位提交/);
  });

  test('对方还没有升级 PR：两边都点名', async () => {
    delete world.repositories.app.pull;
    const problems = await problemsOf();
    assert.equal(problems.length, 2);
    assert.match(problems[1], /^shell：.*APP_SHA.*app 没有升级 PR/);
  });

  test('JSON 里的写法也认', async () => {
    lists.open.consumers[1].pins = [{ repository: 'app', file: 'joint/app.json', key: 'commit' }];
    world.repositories.shell.pull.files['joint/app.json'] = JSON.stringify({ commit: APP_HEAD }, null, 2);
    assert.deepEqual(await problemsOf(), []);
  });
});

test('候选版只跑扫描：不看标签、PR 与 CI', async () => {
  world.version = RC;
  delete world.repositories.app.pull;
  const report = await check();
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.rows, []);
  assert.ok(!calls.some(call => /\/pulls|\/actions\/|^git /.test(call)));
  assert.match(formatReport(report), /0\.1\.0-rc\.2.*候选版只查登记/);
});

test('报告把闭源仓库标出来，全部通过时也提醒不要写进本仓库', async () => {
  const passed = formatReport(await check());
  assert.match(passed, /secret-app（闭源） {2}eeeeeeee/);
  assert.match(passed, /不要写进本仓库/);

  delete world.repositories['secret-app'].pull;
  const failed = formatReport(await check());
  assert.match(failed, /secret-app（闭源）：没有升级 PR/);
  assert.match(failed, /不要写进本仓库/);
});

test('每次都列出排除了哪些仓库与理由，候选版也列', async () => {
  lists.closed.excluded.push({ repository: 'secret-old', reason: 'name-match-only', note: '同名的另一个包' });
  world.repositories['secret-old'] = { private: true, files: { 'package.json': manifest('0.0.1') } };
  for (const version of ['0.1.0', RC]) {
    world.version = version;
    const text = formatReport(await check());
    assert.match(text, /已排除 old：已停止维护，旧仓库/);
    assert.match(text, /已排除 secret-old（闭源）：只是名字匹配，同名的另一个包/);
  }
});

test('没有跳过检查的参数', () => {
  assert.deepEqual(parseArgs([]), { help: false, report: false });
  assert.equal(parseArgs(['--help']).help, true);
  assert.deepEqual(parseArgs(['--report']), { help: false, report: true });
  for (const argument of ['--skip', '--force', '--scan', '--allow-missing=app']) {
    assert.throws(() => parseArgs([argument]), /未知参数/);
  }
});
