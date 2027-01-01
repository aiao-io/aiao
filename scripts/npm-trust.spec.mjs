import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanPackages } from './audit/lib/package-discovery.mjs';
import { parseTrustArgs, parseTrustList, PUBLISH_WORKFLOW, trustPackages } from './npm-trust.mjs';
import { isAtLeast } from './npm-version.mjs';

const repository = 'acme/platform';
const expected = {
  id: 'id-1',
  type: 'github',
  file: 'publish.yml',
  repository,
  environment: 'npm',
  permissions: ['createPackage']
};

/** `npm trust list --json` 的真实写法：每条一个对象，前后有空行。 */
const listed = entries => entries.map(entry => `\n${JSON.stringify(entry, null, 2)}\n`).join('') + '\n';

/** 替身 npm：`trusts` 是包名 → 已有的登记，`answer` 可以先一步作答。 */
function fakeNpm(trusts, answer = () => undefined) {
  const calls = [];
  const npm = async (args, { capture }) => {
    calls.push(`${capture ? '' : '终端 '}${args.join(' ')}`);
    const [, command, name] = args;
    const early = answer(args, { capture });
    if (early) return { status: 1, stdout: '', stderr: '', ...early };
    if (command === 'revoke') trusts[name] = trusts[name].filter(({ id }) => `--id=${id}` !== args[3]);
    if (command === 'github') trusts[name] = [...(trusts[name] ?? []), expected];
    return { status: 0, stdout: command === 'list' ? listed(trusts[name] ?? []) : '', stderr: '' };
  };
  return { npm, calls };
}

const CREATE = '--file=publish.yml --repo=acme/platform --env=npm --allow-publish --yes';

async function trust(names, npm, options = {}) {
  const waits = [];
  const created = await trustPackages(names, {
    repository,
    recreate: false,
    npm,
    sleep: async ms => waits.push(ms),
    log: () => undefined,
    ...options
  });
  return { created, waits };
}

test('没登记的新建，已登记的跳过；写明工作流、环境与发布权限，每次隔 2 秒', async () => {
  const { npm, calls } = fakeNpm({ b: [expected] });
  assert.deepEqual(await trust(['a', 'b', 'c'], npm), { created: 2, waits: [2000, 2000] });
  assert.deepEqual(calls, [
    'trust list a --json',
    `终端 trust github a ${CREATE}`,
    'trust list b --json',
    'trust list c --json',
    `终端 trust github c ${CREATE}`
  ]);
});

test('--recreate：先删掉已有的登记再建', async () => {
  const { npm, calls } = fakeNpm({ a: [expected] });
  assert.deepEqual(await trust(['a'], npm, { recreate: true }), { created: 1, waits: [2000, 2000] });
  assert.deepEqual(calls, ['trust list a --json', '终端 trust revoke a --id=id-1', `终端 trust github a ${CREATE}`]);
});

test('已有别的登记：不动它，停下并说明怎么换', async () => {
  for (const change of [
    { file: 'main.yml' },
    { repository: 'someone/platform' },
    { environment: undefined },
    { permissions: ['createStagedPackage'] }
  ]) {
    const { npm, calls } = fakeNpm({ a: [{ ...expected, ...change }] });
    await assert.rejects(trust(['a'], npm), /a 已有别的登记[\s\S]*npm trust revoke a --id=id-1/);
    assert.deepEqual(calls, ['trust list a --json']);
  }
});

test('正确的登记旁边还有别的登记：照样停下，只点名多出来的那条', async () => {
  for (const change of [{ environment: undefined }, { repository: 'someone/else', file: 'x.yml' }]) {
    const extra = { ...expected, ...change, id: 'id-2' };
    for (const entries of [
      [expected, extra],
      [extra, expected]
    ]) {
      const { npm, calls } = fakeNpm({ a: entries });
      await assert.rejects(trust(['a'], npm), error => {
        assert.match(error.message, /a 已有别的登记[\s\S]*npm trust revoke a --id=id-2/);
        assert.doesNotMatch(error.message, /id-1/);
        return true;
      });
      assert.deepEqual(calls, ['trust list a --json']);
    }
  }
});

test('查登记时要 2FA：把终端交给 npm 验证一次，再查', async () => {
  let verified = false;
  const { npm, calls } = fakeNpm({}, (args, { capture }) => {
    if (!capture) verified = true;
    return verified ? undefined : { stderr: 'npm error code EOTP' };
  });
  assert.equal((await trust(['a'], npm)).created, 1);
  assert.deepEqual(calls.slice(0, 3), ['trust list a --json', '终端 trust list a', 'trust list a --json']);
});

test('中途失败：停下，写明哪个包、原因与下一步，后面的不再登记', async () => {
  for (const [code, reason] of [
    ['E429', /限流/],
    ['ENEEDAUTH', /npm login/],
    ['EOTP', /5 分钟内不再验证/],
    ['EWHATEVER', /没有识别出原因/]
  ]) {
    const { npm, calls } = fakeNpm(
      {},
      args => args[2] === 'b' && args[1] === 'github' && { stderr: `npm error code ${code}` }
    );
    await assert.rejects(trust(['a', 'b', 'c'], npm), error => {
      assert.match(error.message, /b 没有登记成功/);
      assert.match(error.message, reason);
      return true;
    });
    assert.ok(!calls.some(call => call.includes(' c')));
  }
});

test('parseTrustList：没有登记时什么都不打；有几条就读几条', () => {
  assert.deepEqual(parseTrustList('\n'), []);
  assert.deepEqual(parseTrustList(listed([expected, { id: 'id-2', type: 'gitlab' }])), [
    expected,
    { id: 'id-2', type: 'gitlab' }
  ]);
});

test('parseTrustArgs：--recreate 会重新计时，要写明包名或 --all', () => {
  assert.deepEqual(parseTrustArgs(['--', '--recreate', '@aiao/rx']), {
    dryRun: false,
    recreate: true,
    names: ['@aiao/rx'],
    help: false
  });
  assert.equal(parseTrustArgs(['--recreate', '--all']).recreate, true);
  assert.throws(() => parseTrustArgs(['--recreate']), /写明包名/);
  assert.throws(() => parseTrustArgs(['--all', '@aiao/rx']), /不能和包名一起用/);
  assert.throws(() => parseTrustArgs(['--force']), /--force/);
});

test('--dry-run：列出全部公开包的登记命令，工作流文件确实在仓库里', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const output = execFileSync(process.execPath, ['scripts/npm-trust.mjs', '--dry-run'], {
    cwd: root,
    encoding: 'utf8'
  });
  const lines = output.trim().split('\n');
  assert.deepEqual(
    lines.map(line => line.split(' ')[3]),
    scanPackages(new URL('../packages', import.meta.url)).map(({ name }) => name)
  );
  for (const line of lines) {
    assert.match(line, /--file=publish\.yml --repo=aiao-io\/aiao --env=npm --allow-publish --yes/);
  }
  assert.ok(existsSync(new URL(`../.github/workflows/${PUBLISH_WORKFLOW}`, import.meta.url)));
});

test('isAtLeast：逐段按数值比', () => {
  for (const version of ['11.15.0', '11.15.1', '11.20.0', '12.0.0']) assert.equal(isAtLeast(version, '11.15.0'), true);
  for (const version of ['11.14.9', '11.5.1', '10.99.0']) assert.equal(isAtLeast(version, '11.15.0'), false);
});
