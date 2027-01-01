import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { integrityOf, readRelease, RELEASE_MANIFEST, writeRelease } from './release-manifest.mjs';

let directory;
let release;
let digest;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'release-manifest-'));
  const file = 'aiao-rx-0.1.0.tgz';
  writeFileSync(join(directory, file), 'tarball');
  const packages = [{ name: '@aiao/rx', version: '0.1.0', file, integrity: integrityOf(join(directory, file)) }];
  release = { version: '0.1.0', tag: 'latest', commit: 'a'.repeat(40), packages };
  digest = writeRelease(directory, release);
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

test('写下的清单原样读回来，摘要的写法与 registry 相同', () => {
  assert.deepEqual(readRelease(directory, digest), release);
  assert.match(release.packages[0].integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
});

test('清单被换过：摘要对不上就停', () => {
  writeRelease(directory, { ...release, tag: 'next' });
  assert.throws(() => readRelease(directory, digest), new RegExp(`${RELEASE_MANIFEST} 的 sha256 不是`));
});

test('tgz 被换过：点名是哪个文件', () => {
  writeFileSync(join(directory, 'aiao-rx-0.1.0.tgz'), 'tampered');
  assert.throws(() => readRelease(directory, digest), /sha512 不一致：aiao-rx-0\.1\.0\.tgz/);
});

test('多一个或少一个文件都停，隐藏文件也算', () => {
  writeFileSync(join(directory, '.npmrc'), 'registry=https://example.com');
  assert.throws(() => readRelease(directory, digest), /多出 \.npmrc/);
  rmSync(join(directory, '.npmrc'));
  rmSync(join(directory, 'aiao-rx-0.1.0.tgz'));
  assert.throws(() => readRelease(directory, digest), /缺少 aiao-rx-0\.1\.0\.tgz/);
});
