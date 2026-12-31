import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';

import { candidateDrift, isPrerelease, latestCandidate, readRemoteTags } from './candidate.mjs';
import { runCommand } from './command.mjs';

const REMOTE = 'https://github.com/aiao-io/aiao.git';
const sha = digit => digit.repeat(40);

test('isPrerelease 只看版本号带不带预发布段', () => {
  assert.equal(isPrerelease('0.1.0'), false);
  assert.equal(isPrerelease('0.1.0-rc.1'), true);
  assert.equal(isPrerelease('0.1.0-beta.1'), true);
});

test('readRemoteTags 只问远端，附注标签取它指向的提交', async () => {
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    return {
      status: 0,
      stdout: [
        `${sha('a')}\trefs/tags/v0.1.0-rc.1`,
        `${sha('b')}\trefs/tags/v0.1.0-rc.1^{}`,
        `${sha('c')}\trefs/tags/v0.1.0`,
        ''
      ].join('\n'),
      stderr: ''
    };
  };

  const tags = await readRemoteTags({ run, remote: REMOTE, version: '0.1.0' });

  assert.deepEqual(calls, [['git', 'ls-remote', '--tags', REMOTE, 'refs/tags/v0.1.0*']]);
  assert.deepEqual(
    [...tags],
    [
      ['v0.1.0-rc.1', sha('b')],
      ['v0.1.0', sha('c')]
    ]
  );
});

test('readRemoteTags 重试之后仍读不到就抛错', async () => {
  let calls = 0;
  const run = async () => {
    calls++;
    return { status: 128, stdout: '', stderr: 'fatal: unable to access\n' };
  };

  await assert.rejects(
    readRemoteTags({ run, remote: REMOTE, version: '0.1.0', sleep: async () => undefined }),
    /读不到远端标签.*unable to access/s
  );
  assert.equal(calls, 4);
});

test('latestCandidate 取序号最大的 -rc.N，不认别的预发布标签与别的版本', () => {
  const tags = new Map([
    ['v0.1.0-rc.9', sha('9')],
    ['v0.1.0-rc.10', sha('a')],
    ['v0.1.0-rc.11x', sha('b')],
    ['v0.1.0-beta.99', sha('c')],
    ['v0.1.0', sha('d')],
    ['v0.1.01-rc.99', sha('e')]
  ]);

  assert.deepEqual(latestCandidate(tags, '0.1.0'), {
    tag: 'v0.1.0-rc.10',
    version: '0.1.0-rc.10',
    commit: sha('a')
  });
  assert.equal(latestCandidate(tags, '0.2.0'), undefined);
});

describe('candidateDrift：候选提交到正式提交之间', () => {
  let root;
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const write = (path, content) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commit = files => {
    for (const [path, content] of Object.entries(files)) write(path, content);
    git('add', '-A');
    git('commit', '-qm', 'x', '--no-verify', '--no-gpg-sign');
    return git('rev-parse', 'HEAD');
  };
  const drift = (from, to) =>
    candidateDrift({
      run: (command, args, options) => runCommand(command, args, { ...options, cwd: root }),
      from,
      to,
      candidateVersion: '0.1.0-rc.1',
      version: '0.1.0'
    });

  let candidate;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'candidate-drift-'));
    git('init', '-q');
    candidate = commit({
      'packages/rx/package.json': '{"name":"@aiao/rx","version":"0.1.0-rc.1"}',
      'packages/rx/src/version.ts': "export const RX_VERSION = '0.1.0-rc.1';\n",
      'packages/rx/src/a.ts': 'export const a = 1;\n',
      'packages/rx/skills/aiao-rx/SKILL.md': '0.1.0-rc.1\n',
      'packages/rx/logo.bin': Buffer.from([0xff, 0x00, 0xfe]),
      'requirements/generated/package-knowledge.json': '{"release":"0.0.33"}',
      'requirements/migration-release.json': '{"kind":"normal","version":"0.1.0-rc.1"}'
    });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const release = {
    'packages/rx/package.json': '{"name":"@aiao/rx","version":"0.1.0"}',
    'packages/rx/src/version.ts': "export const RX_VERSION = '0.1.0';\n",
    'requirements/migration-release.json': '{"kind":"normal","version":"0.1.0"}'
  };

  test('只差版本号、生成的包知识、文档与使用方清单时放行', async () => {
    const head = commit({
      ...release,
      'CHANGELOG.md': '# 0.1.0\n',
      'website/docs/guide.mdx': 'x\n',
      'packages/rx/skills/aiao-rx/SKILL.md': 'rewritten\n',
      'requirements/generated/package-knowledge.json': '{"release":"0.1.0"}',
      'requirements/downstream-repositories.json': '{}'
    });
    assert.deepEqual(await drift(candidate, head), []);
  });

  test('没有任何差别时放行', async () => {
    assert.deepEqual(await drift(candidate, candidate), []);
  });

  test('改了代码就点名，版本号旁边夹带的改动也算', async () => {
    const head = commit({
      ...release,
      'packages/rx/src/a.ts': 'export const a = 2;\n',
      'requirements/migration-release.json': '{"kind":"migration","version":"0.1.0"}',
      'website/static/示意图.svg': '<svg/>'
    });
    assert.deepEqual(await drift(candidate, head), [
      'packages/rx/src/a.ts',
      'requirements/migration-release.json',
      'website/static/示意图.svg'
    ]);
  });

  test('新增、删除、改权限与二进制改动都不算只差版本号', async () => {
    git('rm', '-q', 'packages/rx/src/version.ts');
    chmodSync(join(root, 'packages/rx/src/a.ts'), 0o755);
    const head = commit({
      'packages/rx/src/new.ts': 'export {};\n',
      'packages/rx/logo.bin': Buffer.from([0xfe, 0x00, 0xff])
    });
    assert.deepEqual(await drift(candidate, head), [
      'packages/rx/logo.bin',
      'packages/rx/src/a.ts',
      'packages/rx/src/new.ts',
      'packages/rx/src/version.ts'
    ]);
  });

  test('本地没有候选提交时停下并说明怎么取', async () => {
    await assert.rejects(drift(sha('f'), candidate), /本地没有候选版的提交.*git fetch/s);
  });
});
