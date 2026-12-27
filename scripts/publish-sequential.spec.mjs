/**
 * scripts/publish-sequential.spec.mjs
 *
 * 覆盖参数解析、依赖拓扑排序与 npm 登录检查；登录检查的接线用替身 `pnpm` 跑真实脚本，不联网。
 * 真正的 `pnpm publish` 与 registry 查询在 `main` 里、不在单测范围内。
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertNpmLogin, parseArgs, topologicalOrder } from './publish-sequential.mjs';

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

/** 在空目录里跑真实脚本，`pnpm` 换成记录调用并返回 401 的替身。 */
function runWithLoggedOutPnpm(args) {
  const root = mkdtempSync(join(tmpdir(), 'publish-sequential-'));
  const log = join(root, 'calls.log');
  try {
    mkdirSync(join(root, 'packages'));
    writeFileSync(join(root, 'pnpm'), `#!/bin/sh\necho "$1" >> "${log}"\necho "401 Unauthorized" >&2\nexit 1\n`, {
      mode: 0o755
    });
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('./publish-sequential.mjs', import.meta.url)), ...args],
      { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: `${root}${delimiter}${process.env.PATH}` } }
    );
    const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
    return { ...result, calls };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

// Windows 上可执行的是 `pnpm.cmd`，下面两条的 shell 替身顶不上去
test('未登录时在发布前置之前停下', { skip: process.platform === 'win32' }, () => {
  const { status, stderr, calls } = runWithLoggedOutPnpm([]);
  assert.equal(status, 1);
  assert.match(stderr, /npm login/);
  // 空目录不是 git 仓库：前置若先跑，报的会是 git 失败
  assert.doesNotMatch(stderr, /git rev-parse/);
  assert.deepEqual(calls, ['whoami']);
});

test('dry-run 不写 registry，不查登录', { skip: process.platform === 'win32' }, () => {
  const { status, calls } = runWithLoggedOutPnpm(['--dry-run']);
  assert.equal(status, 0);
  assert.deepEqual(calls, []);
});
