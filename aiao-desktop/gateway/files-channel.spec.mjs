import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FILES_CONFIRM_CHANNEL, filesChannel } from './files-channel.mjs';
import { filesIndex, filesRoots } from './files-index.mjs';

async function setup(t, options) {
  const root = await mkdtemp(join(tmpdir(), 'aiao-files-channel-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'logs'));
  await writeFile(join(root, 'logs/app.log'), 'line one\nline two\n');
  await writeFile(join(root, 'notes.txt'), 'notes');
  const index = await filesIndex(await filesRoots([root]), { debounceMs: 20, pollMs: 300 });
  t.after(() => index.close());
  const frames = [];
  const waiting = [];
  const send = frame => {
    frames.push(frame);
    for (const waiter of [...waiting]) {
      if (!waiter.match(frame)) continue;
      waiting.splice(waiting.indexOf(waiter), 1);
      waiter.resolve(frame);
    }
  };
  const channel = filesChannel(index, send, options);
  t.after(() => channel.close());
  const next = (kind, requestId) => {
    const match = frame => frame.kind === kind && (requestId === undefined || frame.requestId === requestId);
    const found = frames.find(match);
    if (found) {
      frames.splice(frames.indexOf(found), 1);
      return Promise.resolve(found);
    }
    const { promise, resolve } = Promise.withResolvers();
    waiting.push({ match, resolve });
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`no ${kind} frame`)), 8000))
    ]).then(frame => {
      frames.splice(frames.indexOf(frame), 1);
      return frame;
    });
  };
  return { root, channel, next, frames };
}

test('只认 files_ 前缀的帧，其余交还给其他通道', async t => {
  const { channel } = await setup(t);
  assert.equal(channel.command({ kind: 'shell_input', data: 'x' }), false);
  assert.equal(channel.command({ kind: 'prompt', text: 'hi' }), false);
  assert.equal(channel.command({ kind: 'files_index', requestId: 'a' }), true);
});

test('索引首拉为整份快照，之后按游标增量，并在磁盘变化后推送新游标', async t => {
  const { root, channel, next } = await setup(t);
  channel.command({ kind: 'files_index', requestId: 'i1' });
  const first = await next('files_index', 'i1');
  assert.equal(first.reset, true);
  assert.deepEqual(first.upserts.map(entry => entry.path).sort(), ['logs', 'logs/app.log', 'notes.txt']);
  assert.deepEqual(
    first.roots.map(root => root.id),
    ['r0']
  );
  await writeFile(join(root, 'logs/new.log'), 'new');
  const changed = await next('files_changed');
  assert.notEqual(changed.cursor, first.cursor);
  channel.command({ kind: 'files_index', requestId: 'i2', since: first.cursor });
  const delta = await next('files_index', 'i2');
  assert.equal(delta.reset, false);
  assert.deepEqual(
    delta.upserts.map(entry => entry.path),
    ['logs/new.log']
  );
});

test('读取按 64 KiB 以内的区间返回 base64，过期版本返回 conflict', async t => {
  const { channel, next } = await setup(t);
  channel.command({ kind: 'files_stat', requestId: 's1', root: 'r0', path: 'logs/app.log' });
  const { entry } = await next('files_stat', 's1');
  assert.equal(entry.size, 18);
  assert.match(entry.hash, /^[\da-f]{64}$/u);
  channel.command({
    kind: 'files_read',
    requestId: 'r1',
    root: 'r0',
    path: 'logs/app.log',
    version: entry.version,
    offset: 5,
    length: 3
  });
  const chunk = await next('files_read', 'r1');
  assert.deepEqual(
    [Buffer.from(chunk.data, 'base64').toString(), chunk.offset, chunk.eof, chunk.size],
    ['one', 5, false, 18]
  );
  channel.command({
    kind: 'files_read',
    requestId: 'r2',
    root: 'r0',
    path: 'logs/app.log',
    version: '1:1',
    offset: 0,
    length: 3
  });
  assert.equal((await next('files_error', 'r2')).error, 'conflict');
  channel.command({ kind: 'files_read', requestId: 'r3', root: 'r0', path: '../etc/passwd', version: entry.version });
  assert.equal((await next('files_error', 'r3')).error, 'refused');
});

test('畸形请求不执行：缺 requestId、未知帧、超长或非法参数都只回错误', async t => {
  const { channel, next, frames } = await setup(t);
  channel.command({ kind: 'files_index' });
  assert.equal((await next('files_error')).error, 'invalid');
  channel.command({ kind: 'files_format', requestId: 'u1' });
  assert.equal((await next('files_error', 'u1')).error, 'unsupported');
  channel.command({ kind: 'files_index', requestId: 'x'.repeat(65) });
  assert.equal((await next('files_error')).error, 'invalid');
  channel.command({ kind: 'files_index', requestId: 'l1', limit: 5000 });
  assert.equal((await next('files_error', 'l1')).error, 'invalid');
  assert.equal(frames.length, 0);
});

test('远程内复制先发确认卡，允许后落盘并报进度与结果', async t => {
  const { root, channel, next } = await setup(t);
  channel.command({ kind: 'files_stat', requestId: 's1', root: 'r0', path: 'notes.txt' });
  const { entry } = await next('files_stat', 's1');
  channel.command({
    kind: 'files_copy',
    requestId: 'c1',
    root: 'r0',
    path: 'notes.txt',
    version: entry.version,
    destination: 'logs'
  });
  const confirm = await next('files_confirm', 'c1');
  assert.deepEqual(
    {
      operation: confirm.operation,
      root: confirm.root,
      path: confirm.path,
      destination: confirm.destination,
      size: confirm.size
    },
    { operation: 'copy', root: 'r0', path: 'notes.txt', destination: 'logs', size: 5 }
  );
  assert.deepEqual(await readdir(join(root, 'logs')), ['app.log'], 'nothing is written before the decision');
  channel.command({ kind: 'files_decision', id: confirm.id, allow: true });
  const done = await next('files_copied', 'c1');
  assert.equal(done.path, 'logs/notes.txt');
  assert.equal(await readFile(join(root, 'logs/notes.txt'), 'utf8'), 'notes');
  assert.equal((await next('files_progress', 'c1')).total, 5);
});

test('拒绝、超时或取消确认时不改动远程', async t => {
  const { root, channel, next } = await setup(t, { confirmMs: 50 });
  channel.command({ kind: 'files_stat', requestId: 's1', root: 'r0', path: 'notes.txt' });
  const { entry } = await next('files_stat', 's1');
  const copy = requestId =>
    channel.command({
      kind: 'files_copy',
      requestId,
      root: 'r0',
      path: 'notes.txt',
      version: entry.version,
      destination: ''
    });

  copy('d1');
  const denied = await next('files_confirm', 'd1');
  channel.command({ kind: 'files_decision', id: denied.id, allow: false });
  assert.equal((await next('files_error', 'd1')).error, 'denied');

  copy('d2');
  await next('files_confirm', 'd2');
  assert.equal((await next('files_error', 'd2')).error, 'expired');

  copy('d3');
  await next('files_confirm', 'd3');
  channel.command({ kind: 'files_cancel', requestId: 'd3' });
  assert.equal((await next('files_error', 'd3')).error, 'cancelled');

  channel.command({ kind: 'files_decision', id: 'not-pending', allow: true });
  assert.deepEqual((await readdir(root)).sort(), ['logs', 'notes.txt']);
});

test('同一连接一次只处理一个写操作，越界目标在确认前就被拒绝', async t => {
  const { channel, next } = await setup(t);
  channel.command({ kind: 'files_stat', requestId: 's1', root: 'r0', path: 'notes.txt' });
  const { entry } = await next('files_stat', 's1');
  channel.command({
    kind: 'files_copy',
    requestId: 'b1',
    root: 'r0',
    path: 'notes.txt',
    version: entry.version,
    destination: '..'
  });
  assert.equal((await next('files_error', 'b1')).error, 'refused');
  channel.command({
    kind: 'files_copy',
    requestId: 'b2',
    root: 'r0',
    path: 'notes.txt',
    version: entry.version,
    destination: 'logs'
  });
  await next('files_confirm', 'b2');
  channel.command({
    kind: 'files_copy',
    requestId: 'b3',
    root: 'r0',
    path: 'notes.txt',
    version: entry.version,
    destination: 'logs'
  });
  assert.equal((await next('files_error', 'b3')).error, 'busy');
});

test('关闭通道时挂起的确认按拒绝处理，监听随之停止', async t => {
  const { channel, next } = await setup(t);
  channel.command({ kind: 'files_index', requestId: 'i1' });
  await next('files_index', 'i1');
  channel.command({ kind: 'files_stat', requestId: 's1', root: 'r0', path: 'notes.txt' });
  const { entry } = await next('files_stat', 's1');
  channel.command({
    kind: 'files_copy',
    requestId: 'c1',
    root: 'r0',
    path: 'notes.txt',
    version: entry.version,
    destination: 'logs'
  });
  await next('files_confirm', 'c1');
  channel.close();
  assert.equal((await next('files_error', 'c1')).error, 'cancelled');
});

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const present = path =>
  stat(path).then(
    () => true,
    () => false
  );

/** 走完一张确认卡：等卡、核对卡面、回答。 */
async function answer(next, channel, requestId, expected, allow = true) {
  const card = await next('files_confirm', requestId);
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map(key => [key, card[key]])), expected);
  channel.command({ kind: 'files_decision', id: card.id, allow });
  return card;
}

test('新建文件夹、重命名与移动都先发确认卡，允许后执行并回新路径；名字不合规在确认前就被拒绝', async t => {
  const { root, channel, next } = await setup(t);
  channel.command({ kind: 'files_mkdir', requestId: 'm1', root: 'r0', parent: 'logs', name: 'archive' });
  await answer(next, channel, 'm1', { operation: 'mkdir', root: 'r0', path: 'logs', name: 'archive' });
  assert.deepEqual(await next('files_done', 'm1'), { kind: 'files_done', requestId: 'm1', path: 'logs/archive' });

  channel.command({ kind: 'files_mkdir', requestId: 'm2', root: 'r0', parent: 'logs', name: '.ssh' });
  assert.equal((await next('files_error', 'm2')).error, 'refused');

  const version =
    (await stat(join(root, 'notes.txt'))).size + ':' + Math.round((await stat(join(root, 'notes.txt'))).mtimeMs);
  channel.command({ kind: 'files_rename', requestId: 'r1', root: 'r0', path: 'notes.txt', version, name: 'todo.txt' });
  await answer(next, channel, 'r1', { operation: 'rename', root: 'r0', path: 'notes.txt', name: 'todo.txt' });
  assert.equal((await next('files_done', 'r1')).path, 'todo.txt');
  assert.equal(await readFile(join(root, 'todo.txt'), 'utf8'), 'notes');

  channel.command({
    kind: 'files_move',
    requestId: 'v1',
    root: 'r0',
    path: 'todo.txt',
    version,
    destination: 'logs/archive'
  });
  await answer(next, channel, 'v1', { operation: 'move', root: 'r0', path: 'todo.txt', destination: 'logs/archive' });
  assert.equal((await next('files_done', 'v1')).path, 'logs/archive/todo.txt');

  channel.command({
    kind: 'files_rename',
    requestId: 'r2',
    root: 'r0',
    path: 'logs/app.log',
    version: '1:1',
    name: 'x.log'
  });
  assert.equal((await next('files_error', 'r2')).error, 'conflict', 'a stale version fails before the card');
});

test('删除的确认卡标出文件夹里的条目数；拒绝时不动远程，允许后直接删除', async t => {
  const { root, channel, next } = await setup(t);
  channel.command({ kind: 'files_delete', requestId: 'd1', root: 'r0', path: 'logs' });
  await answer(next, channel, 'd1', { operation: 'delete', root: 'r0', path: 'logs', items: 1 }, false);
  assert.equal((await next('files_error', 'd1')).error, 'denied');
  assert.ok(await present(join(root, 'logs/app.log')));

  channel.command({ kind: 'files_delete', requestId: 'd2', root: 'r0', path: 'logs' });
  await answer(next, channel, 'd2', { operation: 'delete', path: 'logs', items: 1 });
  assert.equal((await next('files_done', 'd2')).path, 'logs');
  assert.equal(await present(join(root, 'logs')), false);
});

test('上传：协商命中时不收块直接复制；未命中时收块、确认长度与摘要后落盘，取消会清掉临时文件', async t => {
  const { root, channel, next } = await setup(t);
  const notes = Buffer.from('notes');
  channel.command({
    kind: 'files_upload',
    requestId: 'u1',
    root: 'r0',
    destination: 'logs',
    name: 'notes.txt',
    size: 5,
    hash: sha256(notes)
  });
  await answer(next, channel, 'u1', {
    operation: 'upload',
    root: 'r0',
    path: 'logs',
    name: 'notes.txt',
    size: 5,
    replace: false
  });
  assert.deepEqual(await next('files_uploaded', 'u1'), {
    kind: 'files_uploaded',
    requestId: 'u1',
    path: 'logs/notes.txt',
    deduped: true
  });

  const content = Buffer.from('a'.repeat(30_000) + 'tail');
  channel.command({
    kind: 'files_upload',
    requestId: 'u2',
    root: 'r0',
    destination: '',
    name: 'big.txt',
    size: content.length,
    hash: sha256(content)
  });
  await answer(next, channel, 'u2', { operation: 'upload', name: 'big.txt', size: content.length });
  await next('files_upload_ready', 'u2');
  channel.command({
    kind: 'files_upload_chunk',
    requestId: 'u2',
    offset: 0,
    data: content.subarray(0, 20_000).toString('base64')
  });
  channel.command({
    kind: 'files_upload_chunk',
    requestId: 'u2',
    offset: 20_000,
    data: content.subarray(20_000).toString('base64')
  });
  assert.equal((await next('files_upload_ack', 'u2')).written, 20_000);
  assert.equal((await next('files_upload_ack', 'u2')).written, content.length);
  assert.deepEqual(await next('files_uploaded', 'u2'), {
    kind: 'files_uploaded',
    requestId: 'u2',
    path: 'big.txt',
    deduped: false
  });
  assert.equal(await readFile(join(root, 'big.txt'), 'utf8'), content.toString());

  channel.command({
    kind: 'files_upload',
    requestId: 'u3',
    root: 'r0',
    destination: '',
    name: 'half.txt',
    size: 10,
    hash: sha256(Buffer.from('0123456789'))
  });
  await answer(next, channel, 'u3', { name: 'half.txt' });
  await next('files_upload_ready', 'u3');
  channel.command({
    kind: 'files_upload_chunk',
    requestId: 'u3',
    offset: 0,
    data: Buffer.from('01234').toString('base64')
  });
  await next('files_upload_ack', 'u3');
  channel.command({ kind: 'files_cancel', requestId: 'u3' });
  assert.equal((await next('files_error', 'u3')).error, 'cancelled');
  assert.ok(!(await readdir(root)).some(name => name.startsWith('.aiao-') || name === 'half.txt'));

  channel.command({
    kind: 'files_upload',
    requestId: 'u4',
    root: 'r0',
    destination: '',
    name: 'bad.txt',
    size: 3,
    hash: sha256(Buffer.from('abc'))
  });
  await answer(next, channel, 'u4', { name: 'bad.txt' });
  await next('files_upload_ready', 'u4');
  channel.command({
    kind: 'files_upload_chunk',
    requestId: 'u4',
    offset: 0,
    data: Buffer.from('xyz').toString('base64')
  });
  assert.equal((await next('files_error', 'u4')).error, 'conflict');
  assert.equal(await present(join(root, 'bad.txt')), false);
});

test('覆盖上传的确认卡标明覆盖；过大的块或乱序的块直接失败', async t => {
  const { root, channel, next } = await setup(t);
  const info = await stat(join(root, 'notes.txt'));
  const version = `${info.size}:${Math.round(info.mtimeMs)}`;
  const content = Buffer.from('replaced');
  channel.command({
    kind: 'files_upload',
    requestId: 'o1',
    root: 'r0',
    destination: '',
    name: 'notes.txt',
    size: content.length,
    hash: sha256(content),
    replace: version
  });
  await answer(next, channel, 'o1', { operation: 'upload', path: '', name: 'notes.txt', replace: true });
  await next('files_upload_ready', 'o1');
  channel.command({ kind: 'files_upload_chunk', requestId: 'o1', offset: 0, data: content.toString('base64') });
  assert.equal((await next('files_uploaded', 'o1')).path, 'notes.txt');
  assert.equal(await readFile(join(root, 'notes.txt'), 'utf8'), 'replaced');

  const big = Buffer.alloc(40_000, 1);
  channel.command({
    kind: 'files_upload',
    requestId: 'o2',
    root: 'r0',
    destination: '',
    name: 'b.bin',
    size: big.length,
    hash: sha256(big)
  });
  await answer(next, channel, 'o2', { name: 'b.bin' });
  await next('files_upload_ready', 'o2');
  channel.command({
    kind: 'files_upload_chunk',
    requestId: 'o2',
    offset: 5,
    data: big.subarray(0, 10).toString('base64')
  });
  assert.equal((await next('files_error', 'o2')).error, 'invalid');
});

test('确认卡发出时在诊断通道报一次起算点，只带操作名', async t => {
  const { channel: files, next } = await setup(t);
  const seen = [];
  const listener = message => seen.push(message);
  channel(FILES_CONFIRM_CHANNEL).subscribe(listener);
  t.after(() => channel(FILES_CONFIRM_CHANNEL).unsubscribe(listener));
  files.command({ kind: 'files_mkdir', requestId: 'p1', root: 'r0', parent: '', name: 'probe' });
  await next('files_confirm', 'p1');
  assert.deepEqual(seen, [{ operation: 'mkdir' }]);
});
