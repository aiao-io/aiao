import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { filesIndex, filesRoots } from './files-index.mjs';
import { startLoopback } from './loopback.mjs';
import { operatorGateway } from './operator.mjs';

const origin = 'http://127.0.0.1:4411';

async function directory(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiao-files-socket-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, 'report.txt'), 'remote report');
  return root;
}

async function open(t, gateway) {
  const socket = new WebSocket(gateway.url.replace(/^http/u, 'ws') + '/chat', { origin });
  t.after(() => socket.terminate());
  await once(socket, 'open', { signal: AbortSignal.timeout(3000) });
  const events = on(socket, 'message', { signal: AbortSignal.timeout(5000) });
  t.after(() => events.return());
  return {
    socket,
    send: frame => socket.send(JSON.stringify(frame)),
    read: async () => JSON.parse((await events.next()).value[0])
  };
}

async function authenticate(gateway, client) {
  const response = await fetch(gateway.url + '/pair', {
    method: 'POST',
    headers: { origin, Authorization: `Bearer ${gateway.issue()}` }
  });
  client.send({ kind: 'auth', token: (await response.json()).token });
  return client.read();
}

test('授权目录的网关在 ready 里声明 files 能力，配对后可拉索引', async t => {
  const root = await directory(t);
  const files = await filesIndex(await filesRoots([root]));
  t.after(() => files.close());
  const gateway = await startLoopback(origin, { cwd: '.', env: {}, files });
  t.after(() => gateway.close());
  const client = await open(t, gateway);
  const ready = await authenticate(gateway, client);
  assert.equal(ready.kind, 'ready');
  assert.equal(ready.files, true);
  client.send({ kind: 'files_index', requestId: 'i1' });
  const index = await client.read();
  assert.equal(index.kind, 'files_index');
  assert.deepEqual(
    index.upserts.map(entry => entry.path),
    ['report.txt']
  );
});

test('没有授权目录时不声明能力，files 帧回 disabled；未配对的 files 帧直接断开', async t => {
  const gateway = await startLoopback(origin, { cwd: '.', env: {} });
  t.after(() => gateway.close());
  const unpaired = await open(t, gateway);
  const closed = once(unpaired.socket, 'close', { signal: AbortSignal.timeout(3000) });
  unpaired.send({ kind: 'files_index', requestId: 'i0' });
  assert.equal((await closed)[0], 1008);

  const client = await open(t, gateway);
  const ready = await authenticate(gateway, client);
  assert.equal(ready.files, undefined);
  client.send({ kind: 'files_index', requestId: 'i1' });
  assert.deepEqual(await client.read(), { kind: 'files_error', requestId: 'i1', error: 'disabled' });
});

test('操作者没设 AIAO_FILES_ROOTS 时回退编码工作树，只有终端时用显式授权的目录', async t => {
  const root = await directory(t);
  const shellOnly = await operatorGateway(origin, undefined, { filesRoots: [root] });
  t.after(() => shellOnly.close());
  const client = await open(t, shellOnly);
  const ready = await authenticate(shellOnly, client);
  assert.equal(ready.files, true);
  assert.equal(ready.codingDisabled, true);
});
