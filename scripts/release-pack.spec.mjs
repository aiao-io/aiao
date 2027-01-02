import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { integrityOf } from './release-manifest.mjs';
import { describeRelease } from './release-pack.mjs';
import { PACK_CHECKS, runPreflight } from './release-preflight.mjs';

const source = { name: '@aiao/rx', version: '0.1.0' };
let root;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'release-pack-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** 按 npm 的布局打一个只有 package.json 的 tgz。 */
function tarballOf(manifest) {
  const file = join(root, 'aiao-rx-0.1.0.tgz');
  mkdirSync(join(root, 'package'), { recursive: true });
  writeFileSync(join(root, 'package/package.json'), JSON.stringify(manifest));
  execFileSync('tar', ['-czf', 'aiao-rx-0.1.0.tgz', 'package'], { cwd: root });
  return file;
}

test('清单里的一项：名字、版本、文件名与 sha512', async () => {
  const file = tarballOf({ ...source, dependencies: { '@aiao/utils': '0.1.0' } });
  assert.deepEqual(await describeRelease(file, source), {
    ...source,
    file: 'aiao-rx-0.1.0.tgz',
    integrity: integrityOf(file)
  });
});

test('产物里还有 workspace:、版本不对、标着 private、兄弟包不是精确版本、有不来自 registry 的依赖：都停下', async () => {
  for (const [change, message] of [
    [{ peerDependencies: { '@aiao/utils': 'workspace:^' } }, /还有 workspace:/],
    [{ version: '0.0.9' }, /里是 @aiao\/rx@0\.0\.9，应当是 @aiao\/rx@0\.1\.0/],
    [{ private: true }, /标着 private/],
    [
      { dependencies: { '@aiao/utils': '^0.1.0' }, peerDependencies: { '@aiao/rx-plugin-tree': '0.1.1' } },
      /@aiao\/rx@0\.1\.0 依赖的平台包不是精确的 0\.1\.0：dependencies\.@aiao\/utils: \^0\.1\.0、peerDependencies\.@aiao\/rx-plugin-tree: 0\.1\.1/
    ],
    [
      { dependencies: { foo: 'https://example.com/foo.tgz' } },
      /@aiao\/rx@0\.1\.0 有不能从 registry 装的依赖：dependencies\.foo: https:\/\/example\.com\/foo\.tgz/
    ]
  ]) {
    await assert.rejects(describeRelease(tarballOf({ ...source, ...change }), source), message);
  }
});

test('打包前跑两道清单门禁，再不用缓存重建；全量校验与使用方检查在流水线别处', () => {
  const commands = [];
  const snapshot = () => ({ head: 'a'.repeat(40), status: '', dependencies: '', artifacts: '' });
  runPreflight({
    checks: PACK_CHECKS,
    snapshot,
    runCommand: (command, args) => {
      commands.push([command, ...args].join(' '));
      return { status: 0 };
    }
  });
  assert.equal(commands.length, 3);
  assert.match(commands[0], /migration-release-gate/);
  assert.match(commands[1], /audit-package-graph/);
  assert.match(commands[2], /-t build --projects=packages\/\* --skipNxCache/);
});
