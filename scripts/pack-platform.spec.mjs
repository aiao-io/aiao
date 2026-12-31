import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { describeTarball, parseOut, prepareOut, sourceState } from './pack-platform.mjs';

async function temporary(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'pack-platform-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** 手工打一个只有 package.json 的 tgz。 */
async function tarball(root, manifest) {
  await mkdir(path.join(root, 'package'));
  await writeFile(path.join(root, 'package/package.json'), JSON.stringify(manifest));
  execFileSync('tar', ['-czf', 'a.tgz', 'package'], { cwd: root });
  return path.join(root, 'a.tgz');
}

test('清单里每个包记文件名、版本与文件自己的 sha256', async t => {
  const file = await tarball(await temporary(t), { name: '@aiao/a', version: '1.0.0', dependencies: { b: '^1.0.0' } });
  const sha256 = createHash('sha256')
    .update(await readFile(file))
    .digest('hex');
  assert.deepEqual(await describeTarball(file), ['@aiao/a', { version: '1.0.0', file: 'a.tgz', sha256 }]);
});

test('产物里还有 workspace: 就停下：装的人解析不了', async t => {
  const file = await tarball(await temporary(t), {
    name: '@aiao/a',
    version: '1.0.0',
    devDependencies: { '@aiao/b': 'workspace:^' }
  });
  await assert.rejects(describeTarball(file), /@aiao\/a.*workspace:/);
});

test('输出目录要自己给，不存在就建；里面已有文件时停下，不混进上一次的产物', async t => {
  assert.throws(() => parseOut([]), /--out/);
  assert.throws(() => parseOut(['--out=/tmp/a', '--dry-run']), /--dry-run/);
  const root = await temporary(t);
  const out = path.join(root, 'nested/out');
  assert.equal(parseOut([`--out=${out}`]), out);
  await prepareOut(out);
  await prepareOut(out);
  await writeFile(path.join(out, 'old.tgz'), '');
  await assert.rejects(prepareOut(out), /old\.tgz/);
});

test('记下打包所在的提交；工作区里有没提交的改动时标出来，只凭提交号重现不了', async t => {
  const root = await temporary(t);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '-q', '--allow-empty', '-m', 'a');
  assert.deepEqual(sourceState(root), { commit: git('rev-parse', 'HEAD'), dirty: false });
  await writeFile(path.join(root, 'new.txt'), '');
  assert.equal(sourceState(root).dirty, true);
});
