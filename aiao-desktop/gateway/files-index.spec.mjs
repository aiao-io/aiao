import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FILES_UPLOAD_LIMIT, browsableName, filesIndex, filesRoots, uniqueCopyName } from './files-index.mjs';

async function tree(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiao-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'docs/nested'), { recursive: true });
  await mkdir(join(root, '.git'));
  await mkdir(join(root, '.ssh'));
  await writeFile(join(root, '.git/config'), 'secret');
  await writeFile(join(root, '.ssh/id_ed25519'), 'secret');
  await writeFile(join(root, 'README.md'), '# readme\n');
  await writeFile(join(root, '.gitignore'), 'dist\n');
  await writeFile(join(root, '.env.local'), 'TOKEN=1');
  await writeFile(join(root, 'docs/报告 1.txt'), 'hello');
  await writeFile(join(root, 'docs/nested/data.bin'), Buffer.from([0, 1, 2, 3]));
  await symlink(join(root, 'README.md'), join(root, 'docs/readme-link'));
  return root;
}

async function open(t, root, options) {
  const index = await filesIndex(await filesRoots([root]), options);
  t.after(() => index.close());
  return index;
}

const paths = result => result.upserts.map(entry => entry.path).sort();

test('浏览范围拒绝受保护目录、敏感名、设备名与控制字符，保留普通的点文件和中文名', () => {
  for (const name of ['README.md', '.gitignore', '报告 1.txt', 'My Report (final).pdf', 'data.bin'])
    assert.equal(browsableName(name), true, name);
  for (const name of [
    '.git',
    '.SSH',
    '.aws',
    '.env',
    '.env.local',
    'id_rsa',
    'server.pem',
    'api-token.txt',
    'credentials.json',
    'con',
    'NUL.txt',
    'a\u0000b',
    'a/b',
    'a\\b',
    '.',
    '..',
    ''
  ])
    assert.equal(browsableName(name), false, JSON.stringify(name));
});

test('授权目录必须是存在的绝对目录，重复的目录只算一次', async t => {
  const root = await tree(t);
  const roots = await filesRoots([root, root]);
  assert.equal(roots.length, 1);
  assert.equal(roots[0].id, 'r0');
  await assert.rejects(filesRoots(['relative/path']), /absolute/u);
  await assert.rejects(filesRoots([join(root, 'missing')]), /ENOENT|exist/u);
  await assert.rejects(filesRoots([join(root, 'README.md')]), /directories/u);
  await assert.rejects(filesRoots([]), /at least one/u);
});

test('首次拉取给出完整索引：敏感名不出现，链接与硬链接标为不可操作', async t => {
  const root = await tree(t);
  await link(join(root, 'README.md'), join(root, 'docs/hard.md'));
  const index = await open(t, root);
  const first = await index.changes(undefined);
  assert.equal(first.reset, true);
  assert.equal(first.more, false);
  assert.deepEqual(first.roots, [{ id: 'r0', name: root.split('/').at(-1) }]);
  assert.deepEqual(paths(first), [
    '.gitignore',
    'README.md',
    'docs',
    'docs/hard.md',
    'docs/nested',
    'docs/nested/data.bin',
    'docs/readme-link',
    'docs/报告 1.txt'
  ]);
  const byPath = Object.fromEntries(first.upserts.map(entry => [entry.path, entry]));
  assert.equal(byPath['docs'].kind, 'directory');
  assert.equal(byPath['docs/报告 1.txt'].kind, 'file');
  assert.equal(byPath['docs/报告 1.txt'].size, 5);
  assert.equal(byPath['docs/readme-link'].kind, 'link');
  assert.equal(byPath['docs/hard.md'].linked, true);
  assert.equal(byPath['README.md'].linked, true, 'both names of a hard link are blocked');
  assert.match(byPath['docs/nested/data.bin'].version, /^\d+:\d+$/u);
  assert.ok(first.upserts.every(entry => entry.root === 'r0' && entry.rev > 0));
});

test('按游标只给之后的新增、修改与删除，不重放旧状态', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const first = await index.changes(undefined);
  const quiet = await index.changes(first.cursor);
  assert.deepEqual([quiet.reset, quiet.upserts, quiet.removals, quiet.cursor], [false, [], [], first.cursor]);

  await writeFile(join(root, 'docs/报告 1.txt'), 'hello again');
  await writeFile(join(root, 'docs/new.txt'), 'new');
  await unlink(join(root, 'docs/nested/data.bin'));
  await index.refresh();
  const next = await index.changes(first.cursor);
  assert.equal(next.reset, false);
  assert.deepEqual(paths(next), ['docs/new.txt', 'docs/报告 1.txt']);
  assert.equal(next.upserts.find(entry => entry.path === 'docs/报告 1.txt').size, 11);
  assert.deepEqual(next.removals, [{ root: 'r0', path: 'docs/nested/data.bin' }]);
  const after = await index.changes(next.cursor);
  assert.deepEqual([after.upserts, after.removals], [[], []]);
});

test('增量按条数分页，游标逐页推进直到 more 为 false', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const seen = [];
  let page = await index.changes(undefined, 3);
  seen.push(...page.upserts);
  while (page.more) {
    page = await index.changes(page.cursor, 3);
    seen.push(...page.upserts);
  }
  assert.equal(new Set(seen.map(entry => entry.path)).size, 7);
});

test('游标来自别的网关进程或早于保留的删除记录时要求整份重来', async t => {
  const root = await tree(t);
  const index = await open(t, root, { retainRemovals: 1 });
  const first = await index.changes(undefined);
  assert.equal((await index.changes('other-epoch:3')).reset, true);
  assert.equal((await index.changes('garbage')).reset, true);
  await unlink(join(root, 'README.md'));
  await unlink(join(root, '.gitignore'));
  await index.refresh();
  const stale = await index.changes(first.cursor);
  assert.equal(stale.reset, true, 'one of the removals was pruned');
  assert.ok(!paths(stale).includes('README.md'));
});

test('条目超过上限时截断并如实标出', async t => {
  const root = await tree(t);
  const index = await open(t, root, { maxEntries: 3 });
  const first = await index.changes(undefined);
  assert.equal(first.truncated, true);
  assert.equal(first.upserts.length, 3);
});

test('读取按版本校验，越界、敏感、链接与过期版本都返回结构化原因', async t => {
  const root = await tree(t);
  await link(join(root, 'docs/nested/data.bin'), join(root, 'docs/twin.bin'));
  const index = await open(t, root);
  const first = await index.changes(undefined);
  const entry = first.upserts.find(item => item.path === 'docs/报告 1.txt');
  const chunk = await index.read('r0', entry.path, entry.version, 1, 3);
  assert.deepEqual([chunk.bytes.toString(), chunk.eof, chunk.size], ['ell', false, 5]);
  assert.equal((await index.read('r0', entry.path, entry.version, 3, 64)).eof, true);
  for (const [path, error] of [
    ['../outside.txt', 'refused'],
    ['/etc/hosts', 'refused'],
    ['docs//报告 1.txt', 'refused'],
    ['.git/config', 'refused'],
    ['.env.local', 'refused'],
    ['docs/readme-link', 'refused'],
    ['docs/twin.bin', 'refused'],
    ['docs', 'refused'],
    ['docs/missing.txt', 'missing']
  ])
    await assert.rejects(index.read('r0', path, entry.version, 0, 8), { code: error }, path);
  await assert.rejects(index.read('r9', entry.path, entry.version, 0, 8), { code: 'refused' });
  await assert.rejects(index.read('r0', entry.path, '1:1', 0, 8), { code: 'conflict' });
  await assert.rejects(index.read('r0', entry.path, entry.version, 0, 64 * 1024 + 1), { code: 'too_large' });
});

test('详情带 SHA-256，内容不变时复用缓存，改动后重算', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const path = 'docs/报告 1.txt';
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const before = await index.stat('r0', path);
  assert.deepEqual([before.kind, before.size, before.hash], ['file', 5, digest('hello')]);
  assert.equal((await index.stat('r0', path)).hash, before.hash);
  await writeFile(join(root, path), 'changed!');
  const after = await index.stat('r0', path);
  assert.equal(after.hash, digest('changed!'));
  assert.notEqual(after.version, before.version);
  await assert.rejects(index.stat('r0', 'docs/readme-link'), { code: 'refused' });
});

test('远程内复制按 Finder 规则改名、原子落盘，版本不符或目标越界时不动磁盘', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const source = await index.stat('r0', 'docs/报告 1.txt');
  const copied = await index.copy('r0', 'docs/报告 1.txt', source.version, 'docs');
  assert.equal(copied.path, 'docs/报告 1 2.txt');
  assert.equal(await readFile(join(root, copied.path), 'utf8'), 'hello');
  const again = await index.copy('r0', 'docs/报告 1.txt', source.version, 'docs');
  assert.equal(again.path, 'docs/报告 1 3.txt');
  const nested = await index.copy('r0', 'docs/报告 1.txt', source.version, 'docs/nested');
  assert.equal(nested.path, 'docs/nested/报告 1.txt');
  await assert.rejects(index.copy('r0', 'docs/报告 1.txt', '1:1', 'docs'), { code: 'conflict' });
  await assert.rejects(index.copy('r0', 'docs/报告 1.txt', source.version, '..'), { code: 'refused' });
  await assert.rejects(index.copy('r0', 'docs/报告 1.txt', source.version, '.git'), { code: 'refused' });
  await assert.rejects(index.copy('r0', 'docs/报告 1.txt', source.version, 'README.md'), { code: 'refused' });
  const progress = [];
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    index.copy('r0', 'docs/报告 1.txt', source.version, 'docs', {
      signal: controller.signal,
      progress: p => progress.push(p)
    }),
    { code: 'cancelled' }
  );
  const listing = await index.changes(undefined);
  assert.ok(!listing.upserts.some(entry => entry.path.includes('.aiao-')), 'no temporary file is left behind');
});

const present = path =>
  stat(path).then(
    () => true,
    () => false
  );
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('新建文件夹、重命名与移动都不覆盖已有条目，名字仍按浏览范围裁决', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  assert.deepEqual(await index.mkdir('r0', 'docs', 'archive'), { root: 'r0', path: 'docs/archive' });
  assert.ok((await stat(join(root, 'docs/archive'))).isDirectory());
  await assert.rejects(index.mkdir('r0', 'docs', 'ARCHIVE'), { code: /exists/u });
  for (const name of ['.git', '.env.prod', 'a/b', '..', '.aiao-copy-x'])
    await assert.rejects(index.mkdir('r0', 'docs', name), { code: 'refused' }, name);
  await assert.rejects(index.mkdir('r0', 'docs/readme-link', 'x'), { code: 'refused' });

  const report = await index.stat('r0', 'docs/报告 1.txt');
  assert.deepEqual(await index.rename('r0', 'docs/报告 1.txt', report.version, 'report.txt'), {
    root: 'r0',
    path: 'docs/report.txt'
  });
  assert.equal(await readFile(join(root, 'docs/report.txt'), 'utf8'), 'hello');
  assert.equal(await present(join(root, 'docs/报告 1.txt')), false);
  const renamed = await index.stat('r0', 'docs/report.txt');
  await assert.rejects(index.rename('r0', 'docs/report.txt', '1:1', 'other.txt'), { code: 'conflict' });
  await writeFile(join(root, 'docs/taken.txt'), 'taken');
  await assert.rejects(index.rename('r0', 'docs/report.txt', renamed.version, 'taken.txt'), { code: 'exists' });
  assert.equal(await readFile(join(root, 'docs/taken.txt'), 'utf8'), 'taken');
  await assert.rejects(index.rename('r0', 'docs/report.txt', renamed.version, 'id_rsa'), { code: 'refused' });
  assert.deepEqual(await index.rename('r0', 'docs/archive', undefined, 'old'), { root: 'r0', path: 'docs/old' });

  assert.deepEqual(await index.move('r0', 'docs/report.txt', renamed.version, 'docs/old'), {
    root: 'r0',
    path: 'docs/old/report.txt'
  });
  assert.deepEqual(await index.move('r0', 'docs/old', undefined, ''), { root: 'r0', path: 'old' });
  await assert.rejects(index.move('r0', 'docs', undefined, 'docs/nested'), { code: 'refused' });
  await writeFile(join(root, 'docs/note.txt'), 'note');
  await writeFile(join(root, 'note.txt'), 'kept');
  const note = await index.stat('r0', 'docs/note.txt');
  await assert.rejects(index.move('r0', 'docs/note.txt', note.version, ''), { code: 'exists' });
  assert.equal(await readFile(join(root, 'note.txt'), 'utf8'), 'kept');
  await assert.rejects(index.move('r0', 'docs/readme-link', undefined, ''), { code: 'refused' });
});

test('删除先核对版本；文件夹里藏着受保护或敏感的名字时整个拒绝', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const report = await index.stat('r0', 'docs/报告 1.txt');
  await assert.rejects(index.remove('r0', 'docs/报告 1.txt', '1:1'), { code: 'conflict' });
  assert.deepEqual(await index.inspect('r0', 'docs/报告 1.txt'), { kind: 'file', size: 5, version: report.version });
  assert.deepEqual(await index.remove('r0', 'docs/报告 1.txt', report.version), {
    root: 'r0',
    path: 'docs/报告 1.txt'
  });
  assert.equal(await present(join(root, 'docs/报告 1.txt')), false);

  assert.deepEqual(await index.inspect('r0', 'docs/nested'), { kind: 'directory', items: 1 });
  await index.remove('r0', 'docs/nested', undefined);
  assert.equal(await present(join(root, 'docs/nested')), false);

  await mkdir(join(root, 'project/.git'), { recursive: true });
  await writeFile(join(root, 'project/main.js'), 'code');
  await assert.rejects(index.inspect('r0', 'project'), { code: 'refused' });
  await assert.rejects(index.remove('r0', 'project', undefined), { code: 'refused' });
  assert.ok(await present(join(root, 'project/.git')));
  await assert.rejects(index.remove('r0', 'docs/readme-link', undefined), { code: 'refused' });
  assert.ok(await present(join(root, 'README.md')), 'the link target stays');
});

test('上传先协商内容：授权目录里有同摘要的文件就本地复制，否则逐块写入并校验摘要', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const hello = Buffer.from('hello');
  const deduped = await index.upload('r0', 'docs/nested', 'copy.txt', { size: 5, hash: sha256(hello) });
  assert.equal(deduped.source?.path, 'docs/报告 1.txt');
  assert.deepEqual(await deduped.finish(), { root: 'r0', path: 'docs/nested/copy.txt', deduped: true });
  assert.equal(await readFile(join(root, 'docs/nested/copy.txt'), 'utf8'), 'hello');

  const content = Buffer.from('fresh upload content');
  const fresh = await index.upload('r0', 'docs', 'README.md', { size: content.length, hash: sha256(content) });
  assert.equal(fresh.source, null);
  await fresh.write(0, content.subarray(0, 6));
  await assert.rejects(fresh.write(0, content.subarray(0, 6)), { code: 'invalid' }, 'chunks must be in order');
  await fresh.write(6, content.subarray(6));
  assert.deepEqual(await fresh.finish(), { root: 'r0', path: 'docs/README.md', deduped: false });
  assert.equal(await readFile(join(root, 'docs/README.md'), 'utf8'), 'fresh upload content');
  await index.refresh();
  const again = await index.upload('r0', 'docs', 'README.md', { size: content.length, hash: sha256(content) });
  assert.equal(again.source?.path, 'docs/README.md', 'the file just uploaded is a dedupe source once indexed');
  assert.equal((await again.finish()).path, 'docs/README 2.md', 'same name keeps both like Finder');

  const wrong = await index.upload('r0', 'docs', 'wrong.txt', { size: 3, hash: sha256(Buffer.from('abc')) });
  await wrong.write(0, Buffer.from('xyz'));
  await assert.rejects(wrong.finish(), { code: 'conflict' });
  assert.equal(await present(join(root, 'docs/wrong.txt')), false);
  const abandoned = await index.upload('r0', 'docs', 'gone.txt', { size: 3, hash: sha256(Buffer.from('abc')) });
  await abandoned.abort();
  assert.ok(!(await readdir(join(root, 'docs'))).some(name => name.startsWith('.aiao-')), 'no temporary file is left');

  for (const [destination, name, options, code] of [
    ['docs', '.env', { size: 1, hash: sha256(Buffer.from('a')) }, 'refused'],
    ['..', 'a.txt', { size: 1, hash: sha256(Buffer.from('a')) }, 'refused'],
    ['docs', 'big.bin', { size: FILES_UPLOAD_LIMIT + 1, hash: sha256(Buffer.from('a')) }, 'too_large'],
    ['docs', 'bad.txt', { size: 1, hash: 'nope' }, 'invalid']
  ])
    await assert.rejects(index.upload('r0', destination, name, options), { code }, name);
});

test('覆盖上传要带读到的版本：版本对上才原子替换，已变化回 conflict', async t => {
  const root = await tree(t);
  const index = await open(t, root);
  const current = await index.stat('r0', 'README.md');
  const content = Buffer.from('# replaced\n');
  await assert.rejects(
    index.upload('r0', '', 'README.md', { size: content.length, hash: sha256(content), replace: '1:1' }),
    { code: 'conflict' }
  );
  const replace = await index.upload('r0', '', 'README.md', {
    size: content.length,
    hash: sha256(content),
    replace: current.version
  });
  await replace.write(0, content);
  assert.deepEqual(await replace.finish(), { root: 'r0', path: 'README.md', deduped: false });
  assert.equal(await readFile(join(root, 'README.md'), 'utf8'), '# replaced\n');
  await assert.rejects(
    index.upload('r0', 'docs', 'missing.txt', { size: 1, hash: sha256(Buffer.from('a')), replace: '1:1' }),
    { code: 'missing' }
  );
});

test('复制名按大小写不敏感判重，保留扩展名', () => {
  assert.equal(uniqueCopyName(['a.txt'], 'b.txt'), 'b.txt');
  assert.equal(uniqueCopyName(['A.TXT'], 'a.txt'), 'a 2.txt');
  assert.equal(uniqueCopyName(['a.txt', 'a 2.txt'], 'a.txt'), 'a 3.txt');
  assert.equal(uniqueCopyName(['folder'], 'folder'), 'folder 2');
  assert.equal(uniqueCopyName(['.gitignore'], '.gitignore'), '.gitignore 2');
});

test('别的客户端先拉增量把变化扫进快照，去抖到期仍通知订阅者', async t => {
  const root = await tree(t);
  /* 兜底轮询保证负载下 FSEvents 迟到或合并时计时仍会触发；旧实现在轮询触发后重扫无变化，同样不会通知。 */
  const index = await open(t, root, { debounceMs: 200, pollMs: 400 });
  const first = await index.changes(undefined);
  const changed = Promise.withResolvers();
  const stop = index.subscribe(cursor => changed.resolve(cursor));
  t.after(stop);
  await writeFile(join(root, 'docs/seen-first.txt'), 'pulled');
  const pulled = await index.changes(first.cursor);
  assert.deepEqual(paths(pulled), ['docs/seen-first.txt']);
  const cursor = await Promise.race([
    changed.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('no change event')), 5000))
  ]);
  assert.equal(cursor, pulled.cursor);
});

test('监听到文件变化后推进游标并通知订阅者', async t => {
  const root = await tree(t);
  const index = await open(t, root, { debounceMs: 30, pollMs: 400 });
  const first = await index.changes(undefined);
  const changed = Promise.withResolvers();
  const stop = index.subscribe(cursor => changed.resolve(cursor));
  t.after(stop);
  await writeFile(join(root, 'docs/watched.txt'), 'watch');
  const cursor = await Promise.race([
    changed.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('no change event')), 5000))
  ]);
  assert.notEqual(cursor, first.cursor);
  assert.deepEqual(paths(await index.changes(first.cursor)), ['docs/watched.txt']);
});
