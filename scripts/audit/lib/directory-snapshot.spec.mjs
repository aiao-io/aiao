import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { describeChanges, snapshot } from './directory-snapshot.mjs';

/** 一个装好的包：两个文件，其中一个在子目录里。装好是很早以前的事：有的文件系统时间戳隔几毫秒才走一格，刚建好就写看不出变化。 */
async function installed(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'directory-snapshot-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'docker'));
  await writeFile(path.join(root, 'package.json'), '{}');
  await writeFile(path.join(root, 'docker/up.sh'), 'echo');
  for (const directory of ['docker', '.']) await utimes(path.join(root, directory), new Date(0), new Date(0));
  return root;
}

/** 动过之后报出来的。 */
async function changesAfter(root, work) {
  const before = await snapshot(root);
  await work();
  return describeChanges(before, await snapshot(root));
}

/** 写一个文件，再删掉：起栈写状态文件，删栈脚本删掉它。 */
async function writeAndDelete(file) {
  await writeFile(file, 'PORT=1');
  await rm(file);
}

test('没动过的目录前后两次相同；文件与目录都记，目录以 / 结尾，自己是 ./', async t => {
  const root = await installed(t);
  assert.deepEqual([...(await snapshot(root)).keys()].toSorted(), ['./', 'docker/', 'docker/up.sh', 'package.json']);
  assert.deepEqual(await changesAfter(root, async () => undefined), []);
});

test('多了、少了、改了内容、只重写了一遍，都看得出是哪个文件，不再把它所在的目录也报一遍', async t => {
  const root = await installed(t);
  await writeFile(path.join(root, 'README.md'), '# 说明');
  const changes = await changesAfter(root, async () => {
    await writeFile(path.join(root, 'docker/.state.env'), 'PORT=1');
    await rm(path.join(root, 'README.md'));
    await writeFile(path.join(root, 'docker/up.sh'), 'echo changed');
    await utimes(path.join(root, 'package.json'), new Date(0), new Date(0));
  });
  assert.deepEqual(changes, ['README.md', 'docker/.state.env', 'docker/up.sh', 'package.json']);
});

test('写完又删的没有留下文件，报出它所在的目录，别处同时多了文件也照样报', async t => {
  const root = await installed(t);
  const note = '（里面写过东西，又删掉了）';
  assert.deepEqual(await changesAfter(root, () => writeAndDelete(path.join(root, 'docker/.state.env'))), [
    `docker/${note}`
  ]);
  const changes = await changesAfter(root, async () => {
    await writeAndDelete(path.join(root, '.state.env'));
    await writeFile(path.join(root, 'docker/kong.yml'), '');
  });
  assert.deepEqual(changes, [`./${note}`, 'docker/kong.yml']);
});

test('多出来的目录：里面有文件就报文件，空的报目录自己', async t => {
  const root = await installed(t);
  const changes = await changesAfter(root, async () => {
    await mkdir(path.join(root, 'docker/volumes'));
    await writeFile(path.join(root, 'docker/volumes/kong.yml'), '');
    await mkdir(path.join(root, 'docker/empty'));
  });
  assert.deepEqual(changes, ['docker/empty/', 'docker/volumes/kong.yml']);
});
