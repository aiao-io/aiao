/**
 * scripts/publish-sequential.spec.mjs
 *
 * 覆盖参数解析、依赖拓扑排序、开跑前检查与上线确认；整条流程用替身 `pnpm`、替身 `gh`、本地裸仓库当远端，加上
 * 本地模拟 registry 跑真实脚本，不联网。
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertDistTag,
  assertInteractive,
  assertNpmLogin,
  parseArgs,
  releaseVersion,
  topologicalOrder,
  waitUntilVisible
} from './publish-sequential.mjs';
import { DOWNSTREAM_LIST, PRIVATE_LIST_VARIABLE } from './release-downstream/downstream-list.mjs';

const NPM = 'https://registry.npmjs.org';

const record = (name, manifest = {}) => ({ name, manifest: { name, version: '0.0.28', ...manifest } });

test('parseArgs：默认 registry 与空选项', () => {
  assert.deepEqual(parseArgs([]), {
    registry: 'https://registry.npmjs.org',
    access: undefined,
    tag: undefined,
    otp: undefined,
    dryRun: false,
    help: false
  });
});

test('parseArgs：解析全部选项', () => {
  assert.deepEqual(
    parseArgs(['--dry-run', '--registry=http://localhost:4873', '--access=public', '--tag=next', '--otp=123456']),
    {
      registry: 'http://localhost:4873',
      access: 'public',
      tag: 'next',
      otp: '123456',
      dryRun: true,
      help: false
    }
  );
});

test('parseArgs：--help 与 -h 等价', () => {
  assert.equal(parseArgs(['--help']).help, true);
  assert.equal(parseArgs(['-h']).help, true);
});

test('parseArgs：忽略 pnpm run 原样转发的 --', () => {
  assert.equal(parseArgs(['--', '--registry=http://localhost:4873']).registry, 'http://localhost:4873');
});

test('parseArgs：未知参数抛错', () => {
  assert.throws(() => parseArgs(['--nope']), /未知参数：--nope/);
});

test('topologicalOrder：依赖先于依赖者', () => {
  const packages = [record('@aiao/rx', { dependencies: { '@aiao/utils': 'workspace:*' } }), record('@aiao/utils', {})];
  const names = topologicalOrder(packages).map(pkg => pkg.name);
  assert.ok(names.indexOf('@aiao/utils') < names.indexOf('@aiao/rx'));
});

test('topologicalOrder：跨层依赖深度优先展开', () => {
  const packages = [
    record('@aiao/rx-angular', { peerDependencies: { '@aiao/rx': 'workspace:*' } }),
    record('@aiao/rx', { dependencies: { '@aiao/utils': 'workspace:*' } }),
    record('@aiao/utils', {})
  ];
  const names = topologicalOrder(packages).map(pkg => pkg.name);
  assert.deepEqual(names, ['@aiao/utils', '@aiao/rx', '@aiao/rx-angular']);
});

test('topologicalOrder：忽略本仓库外的 @aiao/* 依赖', () => {
  const packages = [
    record('@aiao/rx', { dependencies: { '@aiao/deprecated-pkg': '^0.0.1' } }),
    record('@aiao/utils', {})
  ];
  const names = topologicalOrder(packages).map(pkg => pkg.name);
  // @aiao/deprecated-pkg 不在集合里，不参与排序也不报错
  assert.deepEqual(new Set(names), new Set(['@aiao/utils', '@aiao/rx']));
});

test('topologicalOrder：确定性（同层按包名升序）', () => {
  const packages = [record('@aiao/bbb'), record('@aiao/aaa'), record('@aiao/ccc')];
  const names = topologicalOrder(packages).map(pkg => pkg.name);
  assert.deepEqual(names, ['@aiao/aaa', '@aiao/bbb', '@aiao/ccc']);
});

test('assertNpmLogin：已登录时返回账号名', () => {
  const calls = [];
  const user = assertNpmLogin(NPM, registry => {
    calls.push(registry);
    return { status: 0, stdout: 'aiao\n', stderr: '' };
  });
  assert.equal(user, 'aiao');
  assert.deepEqual(calls, [NPM]);
});

test('assertNpmLogin：登录失效时抛错，带上 pnpm 的原始报错与登录命令', () => {
  const run = () => ({ status: 1, stdout: '', stderr: 'Failed to find the current user: 401 Unauthorized\n' });
  assert.throws(
    () => assertNpmLogin(NPM, run),
    error => /401 Unauthorized/.test(error.message) && error.message.includes(`npm login --registry=${NPM}`)
  );
});

test('assertNpmLogin：pnpm 无法启动也必须失败', () => {
  const run = () => ({ status: null, error: new Error('spawn pnpm ENOENT') });
  assert.throws(() => assertNpmLogin(NPM, run), /spawn pnpm ENOENT/);
});

test('assertNpmLogin：本地 Verdaccio 允许匿名发布，不查登录', () => {
  const run = () => assert.fail('不应查询登录状态');
  assert.equal(assertNpmLogin('http://localhost:4873', run), undefined);
});

test('assertInteractive：发到 npm 时输入输出都必须是终端', () => {
  assert.doesNotThrow(() => assertInteractive({ registry: NPM }, { input: true, output: true }));
  assert.throws(() => assertInteractive({ registry: NPM }, { input: true, output: false }), /交互终端/);
  assert.throws(() => assertInteractive({ registry: NPM }, { input: false, output: true }), /交互终端/);
});

test('assertInteractive：给了 --otp 或发到别的 registry 时不需要终端', () => {
  const pipe = { input: false, output: false };
  assert.doesNotThrow(() => assertInteractive({ registry: NPM, otp: '123456' }, pipe));
  assert.doesNotThrow(() => assertInteractive({ registry: 'http://localhost:4873' }, pipe));
});

test('assertDistTag：候选版只能发到 next，正式版只能发到 latest', () => {
  assert.doesNotThrow(() => assertDistTag('0.1.0-rc.1', 'next'));
  assert.doesNotThrow(() => assertDistTag('0.1.0', undefined));
  assert.doesNotThrow(() => assertDistTag('0.1.0', 'latest'));
  assert.throws(() => assertDistTag('0.1.0-rc.1', undefined), /0\.1\.0-rc\.1 是候选版.*--tag=next/);
  assert.throws(() => assertDistTag('0.1.0-rc.1', 'latest'), /--tag=next/);
  assert.throws(() => assertDistTag('0.1.0', 'next'), /0\.1\.0 是正式版.*去掉 --tag=next/);
  assert.throws(() => assertDistTag('0.1.0', 'beta'), /去掉 --tag=beta/);
});

test('releaseVersion：全部包必须是同一个版本，否则说不清发的是候选版还是正式版', () => {
  assert.equal(releaseVersion([record('@aiao/rx'), record('@aiao/utils')]), '0.0.28');
  assert.throws(
    () => releaseVersion([record('@aiao/rx'), record('@aiao/utils', { version: '0.0.28-rc.1' })]),
    /版本不一致：0\.0\.28、0\.0\.28-rc\.1/
  );
});

const visible = (version, tag = 'latest') => ({ versions: { [version]: {} }, 'dist-tags': { [tag]: version } });

test('waitUntilVisible：等到每个包都能查到、标签也指过去才算上线', async () => {
  const answers = [
    { versions: {}, 'dist-tags': {} },
    { ...visible('0.0.28'), 'dist-tags': { latest: '0.0.27' } }
  ];
  let sleeps = 0;
  const missing = await waitUntilVisible([record('@aiao/rx')], {
    query: async () => answers.shift() ?? visible('0.0.28'),
    sleep: async () => sleeps++
  });
  assert.deepEqual(missing, []);
  assert.equal(sleeps, 2);
});

test('waitUntilVisible：到时限仍查不到就列出来，查询报错保留原因', async () => {
  const missing = await waitUntilVisible([record('@aiao/rx'), record('@aiao/utils')], {
    rounds: 2,
    sleep: async () => undefined,
    query: async name => {
      if (name === '@aiao/utils') throw new Error('registry 回 503');
      return { versions: {}, 'dist-tags': {} };
    }
  });
  assert.deepEqual(missing, [
    { name: '@aiao/rx', version: '0.0.28', reason: '还查不到这个版本' },
    { name: '@aiao/utils', version: '0.0.28', reason: 'registry 回 503' }
  ]);
});

const posix = { skip: process.platform === 'win32' && 'Windows 上可执行的是 pnpm.cmd，shell 替身顶不上去' };

/**
 * 替身 `pnpm`：记下每次调用。`publish` 遇到 `fail-<目录名>` 就按文件内容报错；
 * `late-<目录名>` 模拟刚发过、registry 晚显示的版本：报版本已存在，之后能查到。
 */
const PNPM_STUB = `#!/bin/sh
root="$(dirname "$0")/.."
case "$1" in
  whoami) echo whoami >> "$root/calls.log"
    [ -f "$root/logged-out" ] && { echo "401 Unauthorized" >&2; exit 1; }
    echo aiao ;;
  publish) name=$(basename "$PWD"); echo "publish $name" >> "$root/calls.log"
    [ -f "$root/late-$name" ] && { echo "@aiao/$name" >> "$root/registry.log"; cat "$root/late-$name" >&2; exit 1; }
    [ -f "$root/fail-$name" ] && { cat "$root/fail-$name" >&2; exit 1; }
    echo "@aiao/$name" >> "$root/registry.log" ;;
  *) echo preflight >> "$root/calls.log" ;;
esac
exit 0
`;

/** 替身 `gh`：按最后一个参数（接口地址）取 `github.json` 里的回答，没有就回 404；写操作只记下参数。 */
const GH_STUB = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const { join } = require('node:path');
if (process.argv.includes('--method')) {
  appendFileSync(join(__dirname, '../writes.log'), process.argv.slice(3).join(' ') + '\\n');
  process.exit(0);
}
const body = JSON.parse(readFileSync(join(__dirname, '../github.json'), 'utf8'))[process.argv.at(-1)];
if (body === undefined) {
  console.error('gh: Not Found (HTTP 404)');
  process.exit(1);
}
console.log(JSON.stringify(body));
`;

const downstreamList = {
  $schemaVersion: 1,
  organization: 'acme',
  platform: { repository: 'platform', checks: [{ workflow: 'main.yml', jobs: ['gate'] }] },
  consumers: [],
  excluded: []
};

/** 组织里只有平台仓库，它在候选提交上的运行是绿的。 */
const githubAnswers = candidate => ({
  'orgs/acme': { public_repos: 1, total_private_repos: 0 },
  'orgs/acme/repos?type=all&per_page=100': [
    [{ name: 'platform', private: false, archived: false, default_branch: 'main' }]
  ],
  [`repos/acme/platform/actions/runs?head_sha=${candidate}&per_page=100`]: [
    {
      total_count: 1,
      workflow_runs: [
        {
          id: 1,
          run_number: 1,
          run_attempt: 1,
          path: '.github/workflows/main.yml',
          head_sha: candidate,
          status: 'completed',
          conclusion: 'success',
          html_url: 'https://github.com/acme/platform/actions/runs/1'
        }
      ]
    }
  ],
  'repos/acme/platform/actions/runs/1/jobs?filter=latest&per_page=100': [
    { total_count: 1, jobs: [{ name: 'gate', status: 'completed', conclusion: 'success' }] }
  ]
});

/** 组织里多出一个用到平台包、没有登记的闭源仓库。 */
const withStranger = answers => {
  const text = JSON.stringify({ dependencies: { '@aiao/rx': '0.0.1' } });
  const [[platform]] = answers['orgs/acme/repos?type=all&per_page=100'];
  const stranger = { ...platform, name: 'stranger', private: true };
  return {
    ...answers,
    'orgs/acme': { public_repos: 1, total_private_repos: 1 },
    'orgs/acme/repos?type=all&per_page=100': [[platform, stranger]],
    'repos/acme/stranger/git/trees/main?recursive=1': {
      truncated: false,
      tree: [{ path: 'package.json', type: 'blob', sha: 'x' }]
    },
    'repos/acme/stranger/git/blobs/x': { encoding: 'utf8', content: text, size: text.length }
  };
};

/**
 * 搭一个可发布的最小工作区（`utils` ← `rx` ← `rx-angular`），用真实脚本跑一遍发布。
 *
 * 远端是本地裸仓库，靠 git 的 `insteadOf` 顶替 GitHub 地址：先在上一个提交打 `v0.0.1-rc.1`，再改成正式版打 `v0.0.1`。
 * `script` 换成别的入口，`adjust` 在跑脚本之前改动工作区或远端，`answers` 改动替身 `gh` 的回答。
 */
async function runPublish({
  script = './publish-sequential.mjs',
  args,
  files = {},
  online = [],
  status = 200,
  version = '0.0.1',
  distTag = 'latest',
  adjust = () => undefined,
  answers = value => value
}) {
  const root = mkdtempSync(join(tmpdir(), 'publish-sequential-'));
  const cwd = join(root, 'workspace');
  const write = (path, content, options) => {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content, options);
  };
  const lines = path => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8').trim().split('\n') : []);
  const server = createServer((request, response) => {
    const name = decodeURIComponent(request.url.slice(1));
    const found = online.includes(name) || lines('registry.log').includes(name);
    response.writeHead(status === 200 && !found ? 404 : status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(visible(version, distTag)));
  });
  try {
    write('bin/pnpm', PNPM_STUB, { mode: 0o755 });
    write('bin/gh', GH_STUB, { mode: 0o755 });
    write('bin/package.json', '{"type":"commonjs"}');
    write('private.json', JSON.stringify({ consumers: [], excluded: [] }));
    for (const [path, content] of Object.entries(files)) write(path, content);
    write('workspace/.gitignore', 'tmp\n');
    write('workspace/nx.json', '{}');
    write('workspace/requirements/migration-release.json', '{}');
    write(`workspace/${DOWNSTREAM_LIST}`, JSON.stringify(downstreamList));
    const git = (...command) =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...command], { cwd, encoding: 'utf8' }).trim();
    const commitVersion = value => {
      const dependencies = {
        utils: {},
        rx: { '@aiao/utils': 'workspace:*' },
        'rx-angular': { '@aiao/rx': 'workspace:*' }
      };
      for (const [name, edges] of Object.entries(dependencies)) {
        const manifest = { name: `@aiao/${name}`, version: value, dependencies: edges };
        write(`workspace/packages/${name}/package.json`, JSON.stringify(manifest));
        write(`workspace/packages/${name}/dist/index.js`, name);
      }
      git('add', '-A');
      git('commit', '-qm', value, '--no-verify', '--no-gpg-sign');
      git('tag', '--no-sign', '-am', value, `v${value}`);
    };
    git('init', '-q', '--bare', join(root, 'remote.git'));
    git('init', '-q');
    commitVersion('0.0.1-rc.1');
    const candidate = git('rev-parse', 'HEAD');
    if (version !== '0.0.1-rc.1') commitVersion(version);
    git('push', '-q', join(root, 'remote.git'), '--tags');
    write('github.json', JSON.stringify(answers(githubAnswers(candidate))));
    adjust({ git, write, remote: join(root, 'remote.git') });

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const registry = `http://127.0.0.1:${server.address().port}`;
    const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args(registry)], {
      cwd,
      env: {
        ...process.env,
        PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`,
        [PRIVATE_LIST_VARIABLE]: join(root, 'private.json'),
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: `url.${join(root, 'remote.git')}.insteadOf`,
        GIT_CONFIG_VALUE_0: 'https://github.com/acme/platform.git'
      }
    });
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    const [code] = await once(child, 'close');
    const journals = existsSync(join(cwd, 'tmp/publish')) ? readdirSync(join(cwd, 'tmp/publish')) : [];
    const journal = journals.map(name => readFileSync(join(cwd, 'tmp/publish', name), 'utf8')).join('');
    return { code, output, journal, calls: lines('calls.log'), writes: lines('writes.log') };
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const toMock = registry => [`--registry=${registry}`];
const PREFLIGHT = Array(4).fill('preflight');

test('发到 npm 但未登录：在发布前置之前停下，日志留下原因', posix, async () => {
  const { code, output, journal, calls } = await runPublish({ args: () => [], files: { 'logged-out': '' } });
  assert.equal(code, 1);
  assert.match(output, /npm login/);
  assert.match(journal, /npm login/);
  assert.deepEqual(calls, ['whoami']);
});

test('发到 npm 但不是交互终端：在发布前置之前停下', posix, async () => {
  const { code, output, calls } = await runPublish({ args: () => [] });
  assert.equal(code, 1);
  assert.match(output, /交互终端/);
  assert.deepEqual(calls, ['whoami']);
});

test('完整发布：跳过已上线的，按依赖顺序发其余的，确认上线后才报完成', posix, async () => {
  const { code, output, journal, calls } = await runPublish({ args: toMock, online: ['@aiao/utils'] });
  assert.equal(code, 0, output);
  assert.deepEqual(calls, [...PREFLIGHT, 'publish rx', 'publish rx-angular']);
  assert.match(output, /完成：发布 2，跳过 1/);
  assert.match(journal, /完成：发布 2，跳过 1/);
  assert.match(journal, /发布提交 [0-9a-f]{40}/);
});

test('候选版：指定 next 才发，前置里只扫描登记', posix, async () => {
  const candidate = { version: '0.0.1-rc.1', distTag: 'next' };
  const refused = await runPublish({ ...candidate, args: toMock });
  assert.equal(refused.code, 1);
  assert.match(refused.output, /0\.0\.1-rc\.1 是候选版.*--tag=next/);
  assert.deepEqual(refused.calls, []);

  const { code, output, calls } = await runPublish({
    ...candidate,
    args: registry => ['--tag=next', ...toMock(registry)]
  });
  assert.equal(code, 0, output);
  assert.match(output, /使用方检查 0\.0\.1-rc\.1：候选版只查登记/);
  assert.deepEqual(calls.slice(4), ['publish utils', 'publish rx', 'publish rx-angular']);
});

test('正式版指定了 next：拒绝，不查登录也不跑前置', posix, async () => {
  const { code, output, calls } = await runPublish({ args: () => ['--tag=next'] });
  assert.equal(code, 1);
  assert.match(output, /0\.0\.1 是正式版/);
  assert.deepEqual(calls, []);
});

test('当前提交不是远端标签指向的提交：在前置之前拒绝', posix, async () => {
  const moved = await runPublish({
    args: toMock,
    adjust: ({ git, write }) => {
      write('workspace/README.md', 'later\n');
      git('add', '-A');
      git('commit', '-qm', 'later', '--no-verify', '--no-gpg-sign');
      // 本地标签跟着走也没用：只认远端
      git('tag', '--no-sign', '-f', '-am', 'moved', 'v0.0.1');
    }
  });
  assert.equal(moved.code, 1);
  assert.match(moved.output, /不是远端标签 v0\.0\.1 指向的提交/);
  assert.deepEqual(moved.calls, []);

  const untagged = await runPublish({
    args: toMock,
    adjust: ({ git, remote }) => git('push', '-q', remote, ':refs/tags/v0.0.1')
  });
  assert.equal(untagged.code, 1);
  assert.match(untagged.output, /远端没有标签 v0\.0\.1/);
  assert.deepEqual(untagged.calls, []);
});

test('使用方没有全部通过：停在构建之前，闭源仓库的名字只出现在终端', posix, async () => {
  const { code, output, journal, calls } = await runPublish({ args: toMock, answers: withStranger });
  assert.equal(code, 1);
  assert.match(output, /stranger（闭源）：用到平台包却没有登记：@aiao\/rx（package\.json）/);
  assert.match(journal, /使用方检查失败/);
  assert.doesNotMatch(journal, /stranger/);
  assert.deepEqual(calls, ['preflight', 'preflight']);
});

test('发布中途失败：说明原因、下一步与没发的包，后面的包不再发', posix, async () => {
  const { code, output, journal, calls } = await runPublish({
    args: toMock,
    files: { 'fail-rx': 'Error: ERR_PNPM_OTP_NON_INTERACTIVE\n\n  × The registry requires additional authentication\n' }
  });
  assert.equal(code, 1);
  assert.deepEqual(calls, [...PREFLIGHT, 'publish utils', 'publish rx']);
  for (const text of [output, journal]) {
    assert.match(text, /@aiao\/rx@0\.0\.1 发布失败/);
    assert.match(text, /原因：.*2FA/);
    assert.match(text, /下一步：/);
    assert.match(text, /还没发的 2 个：@aiao\/rx、@aiao\/rx-angular/);
    assert.match(text, /ERR_PNPM_OTP_NON_INTERACTIVE/);
  }
});

test('版本刚发过、registry 还没显示：当作已发布跳过，继续发后面的', posix, async () => {
  const conflict =
    '  × Failed (status 403 Forbidden): You cannot publish over the previously\n  │ published versions: 0.0.1.\n';
  const { code, output, calls } = await runPublish({ args: toMock, files: { 'late-utils': conflict } });
  assert.equal(code, 0, output);
  assert.deepEqual(calls.slice(4), ['publish utils', 'publish rx', 'publish rx-angular']);
  assert.match(output, /完成：发布 2，跳过 1/);
});

test('全部已上线：不跑发布前置也不发包', posix, async () => {
  const online = ['@aiao/utils', '@aiao/rx', '@aiao/rx-angular'];
  const { code, output, calls } = await runPublish({ args: toMock, online });
  assert.equal(code, 0, output);
  assert.deepEqual(calls, []);
  assert.match(output, /完成：发布 0，跳过 3/);
});

test('查询 registry 出错：停下并报原因，不当成没发布过', posix, async () => {
  const { code, output, calls } = await runPublish({ args: toMock, status: 503 });
  assert.equal(code, 1);
  assert.match(output, /503/);
  assert.deepEqual(calls, []);
});

test('dry-run：只列计划，不查登录、不跑前置、不写日志', posix, async () => {
  const { code, output, journal, calls } = await runPublish({
    args: registry => ['--dry-run', ...toMock(registry)],
    online: ['@aiao/utils']
  });
  assert.equal(code, 0, output);
  assert.match(output, /跳过（已发布）@aiao\/utils@0\.0\.1/);
  assert.match(output, /将发布 @aiao\/rx@0\.0\.1/);
  assert.deepEqual(calls, []);
  assert.equal(journal, '');
});

const report = options => runPublish({ script: './release-downstream-gate.mjs', args: () => ['--report'], ...options });

test('使用方检查 --report：通过就把结论写到当前提交上；不带参数时不写', posix, async () => {
  const { code, output, writes } = await report({});
  assert.equal(code, 0, output);
  assert.equal(writes.length, 1);
  assert.match(
    writes[0],
    /^--method POST -f state=success -f context=release \/ downstream -f description=0\.0\.1 使用方检查通过 repos\/acme\/platform\/statuses\/[0-9a-f]{40}$/
  );

  const silent = await report({ args: () => [] });
  assert.equal(silent.code, 0, silent.output);
  assert.deepEqual(silent.writes, []);
});

test('使用方检查 --report：没通过也写，闭源仓库的名字只在终端', posix, async () => {
  const { code, output, writes } = await report({ answers: withStranger });
  assert.equal(code, 1);
  assert.match(output, /stranger/);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /state=failure .*0\.0\.1 使用方检查没通过/);
  assert.doesNotMatch(writes[0], /stranger/);
});

test('使用方检查 --report：工作区有改动、或检查没跑完，都不写状态', posix, async () => {
  const dirty = await report({ adjust: ({ write }) => write('workspace/extra.txt', 'x') });
  assert.equal(dirty.code, 1);
  assert.match(dirty.output, /工作区必须干净/);
  assert.deepEqual(dirty.writes, []);

  const unreadable = await report({ answers: () => ({}) });
  assert.equal(unreadable.code, 1);
  assert.match(unreadable.output, /没有跑完/);
  assert.deepEqual(unreadable.writes, []);
});
