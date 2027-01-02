import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { changedFiles, snapshot } from './directory-snapshot.mjs';

/** 一个装好的包：两个文件，其中一个在子目录里。 */
async function installed(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'directory-snapshot-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docker'));
  await writeFile(path.join(root, 'package.json'), '{}');
  await writeFile(path.join(root, 'docker/up.sh'), 'echo');
  return root;
}

test('没动过的目录前后两次相同', async t => {
  const root = await installed(t);
  const before = await snapshot(root);
  assert.deepEqual([...before.keys()].toSorted(), ['docker/up.sh', 'package.json']);
  assert.deepEqual(changedFiles(before, await snapshot(root)), []);
});

test('多了、少了、改了内容、只重写了一遍，都看得出是哪个文件', async t => {
  const root = await installed(t);
  await writeFile(path.join(root, 'README.md'), '# 说明');
  const before = await snapshot(root);

  await writeFile(path.join(root, 'docker/.state.env'), 'PORT=1');
  await rm(path.join(root, 'README.md'));
  await writeFile(path.join(root, 'docker/up.sh'), 'echo changed');
  await utimes(path.join(root, 'package.json'), new Date(0), new Date(0));
  assert.deepEqual(changedFiles(before, await snapshot(root)), [
    'README.md',
    'docker/.state.env',
    'docker/up.sh',
    'package.json'
  ]);
});
