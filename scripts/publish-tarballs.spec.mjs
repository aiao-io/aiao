/**
 * scripts/publish-tarballs.spec.mjs
 *
 * 用替身 `npm` 与本地模拟 registry 跑真实的发布脚本，不联网。
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { integrityOf, writeRelease } from './release-manifest.mjs';

const posix = { skip: process.platform === 'win32' && 'Windows 上可执行的是 npm.cmd，替身顶不上去' };
const VERSION = '0.1.0';
const NAMES = ['utils', 'rx', 'rx-angular'];

/**
 * 替身 `npm`：`publish` 记下参数，把 tgz 的摘要当作线上内容；有 `fail-<包>` 就照它报错，
 * 有 `late-<包>` 就报版本已存在，之后线上能查到。
 */
const NPM_STUB = `#!/usr/bin/env node
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { basename, join } = require('node:path');
const root = join(__dirname, '..');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log(readFileSync(join(root, 'npm-version'), 'utf8'));
  process.exit(0);
}
const name = basename(args[1]).replace(/^aiao-/, '').replace(/-0\\.1\\.0.*$/, '');
appendFileSync(join(root, 'calls.log'), JSON.stringify([name, process.cwd(), ...args]) + '\\n');
const fail = join(root, 'fail-' + name);
if (existsSync(fail)) {
  console.error(readFileSync(fail, 'utf8'));
  process.exit(1);
}
const integrity = 'sha512-' + createHash('sha512').update(readFileSync(args[1])).digest('base64');
appendFileSync(join(root, 'online.log'), JSON.stringify(['@aiao/' + name, integrity]) + '\\n');
if (existsSync(join(root, 'late-' + name))) {
  console.error('npm error You cannot publish over the previously published versions: 0.1.0.');
  process.exit(1);
}
`;

/**
 * 准备一个发布目录，用真实脚本发一遍。
 *
 * @param {object} scenario
 * @param {string[]} [scenario.args]
 * @param {Record<string, string>} [scenario.online] 已经在线上的包 → 摘要；`same` 表示与手上的 tgz 相同
 * @param {string[]} [scenario.absent] registry 上还没有的包；其余的包都发过旧版本
 * @param {Record<string, string>} [scenario.files] 控制替身的文件
 */
async function runPublish({
  args = [],
  online = {},
  absent = [],
  files = {},
  version = VERSION,
  npm = '11.20.0',
  digest
}) {
  const root = mkdtempSync(join(tmpdir(), 'publish-tarballs-'));
  const directory = join(root, 'release');
  const lines = path =>
    existsSync(join(root, path)) ?
      readFileSync(join(root, path), 'utf8')
        .trim()
        .split('\n')
        .map(line => JSON.parse(line))
    : [];
  const distTag = version.includes('-') ? 'next' : 'latest';
  mkdirSync(join(root, 'bin'));
  mkdirSync(directory);
  writeFileSync(join(root, 'bin/npm'), NPM_STUB, { mode: 0o755 });
  writeFileSync(join(root, 'bin/package.json'), '{"type":"commonjs"}');
  writeFileSync(join(root, 'npm-version'), npm);
  for (const [path, content] of Object.entries(files)) writeFileSync(join(root, path), content);
  const packages = NAMES.map(name => {
    const file = `aiao-${name}-${version}.tgz`;
    writeFileSync(join(directory, file), `content of ${name}`);
    return { name: `@aiao/${name}`, version, file, integrity: integrityOf(join(directory, file)) };
  });
  const written = writeRelease(directory, { version, tag: distTag, commit: 'a'.repeat(40), packages });
  const before = new Map(
    Object.entries(online).map(([name, value]) => [
      `@aiao/${name}`,
      value === 'same' ? packages.find(item => item.name === `@aiao/${name}`).integrity : value
    ])
  );
  const server = createServer((request, response) => {
    const name = decodeURIComponent(request.url.slice(1));
    const integrity = new Map([...before, ...lines('online.log')]).get(name);
    const versions = { '0.0.1': {}, ...(integrity && { [version]: { dist: { integrity } } }) };
    const missing = absent.some(item => name === `@aiao/${item}`);
    response.writeHead(missing ? 404 : 200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ versions, 'dist-tags': { [distTag]: integrity ? version : '0.0.1' } }));
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const registry = `http://127.0.0.1:${server.address().port}`;
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL('./publish-tarballs.mjs', import.meta.url)),
        `--dir=${directory}`,
        `--manifest-sha256=${digest ?? written}`,
        `--registry=${registry}`,
        ...args
      ],
      {
        env: {
          ...process.env,
          PATH: `${join(root, 'bin')}${delimiter}${process.env.PATH}`,
          GITHUB_STEP_SUMMARY: join(root, 'summary.md')
        }
      }
    );
    let output = '';
    child.stdout.on('data', chunk => (output += chunk));
    child.stderr.on('data', chunk => (output += chunk));
    const [code] = await once(child, 'close');
    const summary = existsSync(join(root, 'summary.md')) ? readFileSync(join(root, 'summary.md'), 'utf8') : '';
    return { code, output, summary, calls: lines('calls.log'), directory, registry };
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const names = calls => calls.map(([name]) => name);

test('按清单的顺序逐个发，不执行包里的脚本；上线并核对过摘要才报完成', posix, async () => {
  const { code, output, summary, calls, directory, registry } = await runPublish({});
  assert.equal(code, 0, output);
  assert.deepEqual(names(calls), NAMES);
  const [, cwd, ...args] = calls[0];
  assert.ok(cwd.endsWith('/release'), 'npm 在发布目录里跑，读不到仓库的 .npmrc');
  assert.deepEqual(args, [
    'publish',
    join(directory, 'aiao-utils-0.1.0.tgz'),
    '--registry',
    registry,
    '--access',
    'public',
    '--tag',
    'latest',
    '--ignore-scripts',
    '--loglevel=verbose'
  ]);
  assert.match(output, /0\.1\.0 发布完成：发布 3 个，跳过 0 个/);
  assert.match(summary, /发布完成/);
});

test('候选版发到 next', posix, async () => {
  const { code, output, calls } = await runPublish({ version: '0.1.0-rc.1' });
  assert.equal(code, 0, output);
  for (const call of calls) assert.equal(call[call.indexOf('--tag') + 1], 'next');
});

test('重跑：线上已有且内容相同的跳过，发其余的', posix, async () => {
  const { code, output, calls } = await runPublish({ online: { utils: 'same' } });
  assert.equal(code, 0, output);
  assert.deepEqual(names(calls), ['rx', 'rx-angular']);
  assert.match(output, /跳过（已发布，内容一致）@aiao\/utils@0\.1\.0/);
  assert.match(output, /发布 2 个，跳过 1 个/);
});

test('线上已有但内容不同：一个也不发，说明怎么续发', posix, async () => {
  for (const args of [[], ['--dry-run']]) {
    const { code, output, calls } = await runPublish({ args, online: { 'rx-angular': 'sha512-other' } });
    assert.equal(code, 1);
    assert.deepEqual(calls, []);
    assert.match(output, /@aiao\/rx-angular@0\.1\.0：线上 sha512-other/);
    assert.match(output, /Re-run failed jobs/);
    assert.match(output, /点过 Re-run all jobs[^\n]*新版本号/);
  }
});

test('有的包 npm 上还没有：一个也不发，点名并说明整批手工发；演练也停下', posix, async () => {
  for (const args of [[], ['--dry-run']]) {
    const { code, output, calls } = await runPublish({ args, absent: ['rx'] });
    assert.equal(code, 1);
    assert.deepEqual(calls, []);
    assert.match(output, /npm 上还没有这 1 个包[^\n]*\n\s+@aiao\/rx@0\.1\.0\n/);
    assert.match(output, /pnpm run publish/);
    assert.doesNotMatch(output, /将发布/);
  }
});

test('dry-run：只列计划，不碰 npm', posix, async () => {
  const { code, output, summary, calls } = await runPublish({
    args: ['--dry-run'],
    online: { utils: 'same' },
    npm: '9.0.0'
  });
  assert.equal(code, 0, output);
  assert.deepEqual(calls, []);
  assert.match(output, /将发布 @aiao\/rx@0\.1\.0/);
  assert.match(summary, /0\.1\.0 将发布 2 个包到 latest，跳过 1 个；没有发布/);
});

test('中途失败：停下，说明原因、下一步与没发的包', posix, async () => {
  const refused = [
    'npm verbose oidc Failed token exchange request with body message: OIDC token exchange error - package not found',
    'npm error code ENEEDAUTH',
    'npm error need auth This command requires you to be logged in to https://registry.npmjs.org/'
  ].join('\n');
  const { code, output, calls } = await runPublish({ files: { 'fail-rx': refused } });
  assert.equal(code, 1);
  assert.deepEqual(names(calls), ['utils', 'rx']);
  assert.match(output, /@aiao\/rx@0\.1\.0 发布失败/);
  assert.match(output, /npm 说：Failed token exchange request/);
  assert.match(output, /release:trust --recreate/);
  assert.match(output, /本次已发 1 个，还没发的 2 个：@aiao\/rx @aiao\/rx-angular/);
});

test('刚发过、registry 晚显示的版本：当作已发布，继续发后面的', posix, async () => {
  const { code, output, calls } = await runPublish({ files: { 'late-utils': '' } });
  assert.equal(code, 0, output);
  assert.deepEqual(names(calls), NAMES);
  assert.match(output, /发布 2 个，跳过 1 个/);
});

test('清单摘要对不上、npm 太旧、缺参数：都在发布之前停下', posix, async () => {
  for (const [scenario, message] of [
    [{ digest: '0'.repeat(64) }, /sha256 不是打包任务报出的/],
    [{ npm: '11.5.0' }, /要 npm 11\.5\.1 以上，现在是 11\.5\.0/],
    [{ digest: '' }, /用法/]
  ]) {
    const { code, output, calls } = await runPublish(scenario);
    assert.equal(code, 1);
    assert.deepEqual(calls, []);
    assert.match(output, message);
  }
});
