/**
 * scripts/publish-sequential.spec.mjs
 *
 * 覆盖参数解析、依赖拓扑排序、开跑前检查与上线确认；整条流程用替身 `pnpm` 加本地模拟 registry 跑真实脚本，不联网。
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
  assertInteractive,
  assertNpmLogin,
  parseArgs,
  topologicalOrder,
  waitUntilVisible
} from './publish-sequential.mjs';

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
  const packages = [record('@aiao/rx', { dependencies: { '@aiao/utils': 'workspace:^' } }), record('@aiao/utils', {})];
  const names = topologicalOrder(packages).map(pkg => pkg.name);
  assert.ok(names.indexOf('@aiao/utils') < names.indexOf('@aiao/rx'));
});

test('topologicalOrder：跨层依赖深度优先展开', () => {
  const packages = [
    record('@aiao/rx-angular', { peerDependencies: { '@aiao/rx': 'workspace:^' } }),
    record('@aiao/rx', { dependencies: { '@aiao/utils': 'workspace:^' } }),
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

const visible = version => ({ versions: { [version]: {} }, 'dist-tags': { latest: version } });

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

/** 搭一个可发布的最小工作区（`utils` ← `rx` ← `rx-angular`），用真实脚本跑一遍发布。 */
async function runPublish({ args, files = {}, online = [], status = 200 }) {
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
    response.end(JSON.stringify(visible('0.0.1')));
  });
  try {
    write('bin/pnpm', PNPM_STUB, { mode: 0o755 });
    for (const [path, content] of Object.entries(files)) write(path, content);
    write('workspace/.gitignore', 'tmp\n');
    write('workspace/nx.json', '{}');
    write('workspace/requirements/migration-release.json', '{}');
    const dependencies = {
      utils: {},
      rx: { '@aiao/utils': 'workspace:^' },
      'rx-angular': { '@aiao/rx': 'workspace:^' }
    };
    for (const [name, edges] of Object.entries(dependencies)) {
      const manifest = { name: `@aiao/${name}`, version: '0.0.1', dependencies: edges };
      write(`workspace/packages/${name}/package.json`, JSON.stringify(manifest));
      write(`workspace/packages/${name}/dist/index.js`, name);
    }
    const git = (...command) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...command], { cwd });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'init', '--no-verify', '--no-gpg-sign');

    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const registry = `http://127.0.0.1:${server.address().port}`;
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./publish-sequential.mjs', import.meta.url)), ...args(registry)],
      { cwd, env: { ...process.env, PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}` } }
    );
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    const [code] = await once(child, 'close');
    const journals = existsSync(join(cwd, 'tmp/publish')) ? readdirSync(join(cwd, 'tmp/publish')) : [];
    const journal = journals.map(name => readFileSync(join(cwd, 'tmp/publish', name), 'utf8')).join('');
    return { code, output, journal, calls: lines('calls.log') };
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
