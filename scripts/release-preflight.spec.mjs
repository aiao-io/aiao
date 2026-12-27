import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

import {
  assertStableInputs,
  collectArtifactDigest,
  normalizeDryRunArgs,
  normalizeRegistryArgs,
  parseArgs,
  runPreflight
} from './release-preflight.mjs';

const snapshot = (overrides = {}) => ({
  head: 'abc',
  status: '',
  migrationManifestDigest: 'manifest',
  packageVersion: '0.0.28',
  releaseProjectsDigest: 'projects',
  ...overrides
});

/** 门禁命令的可读名：清单门禁取 Nx 目标，构建取 `build`，全量校验取脚本名。 */
const checkName = args =>
  args.find(argument => argument.startsWith('@aiao/source:')) ?? (args.includes('run-many') ? 'build' : args[0]);

test('parseArgs 只解析前置参数并透传发布命令', () => {
  assert.deepEqual(parseArgs(['--', 'pnpm', 'exec', 'nx', 'release', 'publish']), {
    help: false,
    dryRun: false,
    command: ['pnpm', 'exec', 'nx', 'release', 'publish']
  });
  assert.equal(parseArgs(['--dry-run', '--', 'echo', 'ok']).dryRun, true);
  assert.equal(parseArgs(['--', 'echo', '--dry-run']).dryRun, true);
  assert.throws(() => parseArgs(['--skip-preflight']), /未知参数/);
});

test('dry-run 会给发布命令补上 dry-run 参数', () => {
  assert.deepEqual(normalizeDryRunArgs(['pnpm', 'exec', 'nx', 'release', 'publish']), [
    'pnpm',
    'exec',
    'nx',
    'release',
    'publish',
    '--dry-run'
  ]);
  assert.deepEqual(normalizeDryRunArgs(['publish', '--dry-run']), ['publish', '--dry-run']);
  assert.deepEqual(normalizeDryRunArgs(['node', 'scripts/publish-sequential.mjs']), [
    'node',
    'scripts/publish-sequential.mjs',
    '--dry-run'
  ]);
  assert.deepEqual(normalizeDryRunArgs(['echo', 'ok']), ['echo', 'ok']);
});

test('发布命令允许调用方用最后一个 registry 覆盖默认值', () => {
  assert.deepEqual(
    normalizeRegistryArgs([
      'exec',
      'nx',
      'release',
      'publish',
      '--registry=https://registry.npmjs.org',
      '--registry=http://localhost:4873'
    ]),
    ['exec', 'nx', 'release', 'publish', '--registry=http://localhost:4873']
  );
});

test('脏工作区在任何发布校验前就被拒绝', () => {
  let calls = 0;
  assert.throws(
    () =>
      runPreflight({
        snapshot: () => snapshot({ status: ' M package.json' }),
        runCommand: () => {
          calls++;
          return { status: 0 };
        }
      }),
    /工作区必须干净/
  );
  assert.equal(calls, 0);
});

test('发布校验期间提交、清单或版本变化都会失效', () => {
  for (const field of ['head', 'status', 'migrationManifestDigest', 'packageVersion', 'releaseProjectsDigest']) {
    assert.throws(
      () => assertStableInputs(snapshot(), snapshot({ [field]: `${field}-changed` })),
      new RegExp(
        field === 'head' ? '提交'
        : field === 'status' ? '工作区'
        : '发布校验期间发生变化'
      )
    );
  }
  assert.throws(() => assertStableInputs({ artifactDigest: 'before' }, { artifactDigest: 'after' }), /发布产物/);
});

test('秒级的清单门禁先跑，构建与全量校验在后，全部通过后才返回产物快照', () => {
  const calls = [];
  const result = runPreflight({
    cwd: '/workspace',
    snapshot: () => snapshot(),
    runCommand: (command, args, cwd) => {
      calls.push([command, args, cwd]);
      return { status: 0 };
    }
  });

  assert.equal(result.head, 'abc');
  assert.deepEqual(calls, [
    ['pnpm', ['nx', 'run', '@aiao/source:migration-release-gate', '--output-style=static'], '/workspace'],
    ['pnpm', ['nx', 'run', '@aiao/source:audit-package-graph', '--output-style=static'], '/workspace'],
    [
      'pnpm',
      [
        'nx',
        'run-many',
        '-t',
        'build',
        '--projects=packages/*',
        '--skipNxCache',
        '--output-style=static',
        '--parallel=4',
        '--nxBail'
      ],
      '/workspace'
    ],
    ['pnpm', ['test-packages'], '/workspace']
  ]);
});

// Windows 上可执行的是 `pnpm.cmd`，下面的 shell 替身顶不上去
test('每道门禁都带 CI=true 运行，且不改动当前进程的 CI', { skip: process.platform === 'win32' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'release-preflight-ci-'));
  const log = join(root, 'calls.log');
  const { CI, PATH } = process.env;
  try {
    writeFileSync(join(root, 'pnpm'), `#!/bin/sh\necho "CI=$CI $1" >> "${log}"\n`, { mode: 0o755 });
    process.env.PATH = `${root}${delimiter}${PATH}`;
    delete process.env.CI;

    runPreflight({ cwd: root, snapshot: () => snapshot() });

    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
      'CI=true nx',
      'CI=true nx',
      'CI=true nx',
      'CI=true test-packages'
    ]);
    assert.equal(process.env.CI, undefined);
  } finally {
    process.env.PATH = PATH;
    if (CI !== undefined) process.env.CI = CI;
    rmSync(root, { recursive: true, force: true });
  }
});

test('任一门禁失败都短路，后续门禁不会运行', () => {
  const calls = [];
  assert.throws(
    () =>
      runPreflight({
        snapshot: () => snapshot(),
        runCommand: (command, args) => {
          calls.push(checkName(args));
          return { status: args.includes('@aiao/source:migration-release-gate') ? 1 : 0 };
        }
      }),
    /迁移发布清单失败/
  );
  assert.deepEqual(calls, ['@aiao/source:migration-release-gate']);
});

test('构建失败时不再跑全量包校验', () => {
  const calls = [];
  assert.throws(
    () =>
      runPreflight({
        snapshot: () => snapshot(),
        runCommand: (command, args) => {
          calls.push(checkName(args));
          return { status: args.includes('build') ? 1 : 0 };
        }
      }),
    /全量包构建失败/
  );
  assert.deepEqual(calls, ['@aiao/source:migration-release-gate', '@aiao/source:audit-package-graph', 'build']);
});

test('门禁进程无法启动也必须失败', () => {
  assert.throws(
    () =>
      runPreflight({
        snapshot: () => snapshot(),
        runCommand: () => ({ status: null, error: new Error('ENOEXEC') })
      }),
    /无法启动/
  );
});

test('校验完成后输入变化会阻止继续发布', () => {
  const snapshots = [snapshot(), snapshot({ head: 'new-head' })];
  const calls = [];
  assert.throws(
    () =>
      runPreflight({
        snapshot: () => snapshots.shift(),
        runCommand: (command, args) => {
          calls.push([command, args]);
          return { status: 0 };
        }
      }),
    /提交/
  );
  assert.equal(calls.length, 4);
});

test('发布产物摘要会捕获被忽略的 dist 变化', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-preflight-'));
  try {
    mkdirSync(join(root, 'packages', 'demo', 'dist'), { recursive: true });
    writeFileSync(join(root, 'packages', 'demo', 'package.json'), '{"name":"@aiao/demo"}');
    writeFileSync(join(root, 'packages', 'demo', 'dist', 'index.js'), 'first');
    const before = collectArtifactDigest(root);
    writeFileSync(join(root, 'packages', 'demo', 'dist', 'index.js'), 'second');
    assert.notEqual(before, collectArtifactDigest(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('根发布入口经过共享 preflight，publish-local 保持原入口', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(scripts.publish, /release-preflight\.mjs/);
  assert.match(scripts.publish, /pnpm exec nx release publish/);
  assert.doesNotMatch(scripts['publish-local'], /release-preflight\.mjs/);
});

test('本地 registry 只从本地存储提供 @aiao/*，不代理到上游', () => {
  const lines = readFileSync(new URL('../.verdaccio/config.yml', import.meta.url), 'utf8').split('\n');
  const entries = [];
  for (const line of lines.slice(lines.indexOf('packages:') + 1)) {
    if (/^\S/.test(line)) break;
    const key = line.match(/^ {2}'([^']+)':\s*$/);
    if (key) entries.push({ pattern: key[1], body: [] });
    else entries.at(-1)?.body.push(line.trim());
  }
  const patterns = entries.map(entry => entry.pattern);
  const own = entries.find(entry => entry.pattern === '@aiao/*');
  assert.ok(own, '缺少 @aiao/* 段：npm 上已有的版本会经代理被发布入口判成「已发布」而跳过');
  assert.ok(patterns.indexOf('@aiao/*') < patterns.indexOf('**'), '@aiao/* 必须排在 ** 之前');
  assert.equal(
    own.body.some(line => line.startsWith('proxy:')),
    false
  );
});
