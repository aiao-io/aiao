/**
 * 验收脚本向部署栈发命令（ADMIN-US-290 阶段 E2，T55）：走平台的命令各发到团队路由的哪个接口、请求体是什么，其余照旧发到命令入口；平台的结果与
 * 拒绝换回命令入口的写法。翻译来自协作包的服务端构建产物（`admin-collaboration:build-server`），部署栈由替身应答。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it, mock } from 'node:test';
import { commandSender, teamCommand } from './lib/clients.mjs';
import { local } from './lib/paths.mjs';

const workspace = { teamId: 'drill', appId: 'assets' };
/** 产品的数据模式清单：格式正确的一份。 */
const manifest = JSON.parse(readFileSync(new URL('../../schema/collaboration-schema.json', import.meta.url), 'utf8'));
const scope = '/teams/drill/apps/assets';
const entry = '/workspaces/drill/assets/commands';
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });

/** 平台上修订号是 7 的一条变更请求、保留批准的工作台；`POST` 交回 `answer`。记下每个请求。 */
function stack(
  answer = () => json({ extension: { admin: { done: true } } }, 200, { 'server-timing': 'app;dur=12.5' })
) {
  const sent = [];
  const reads = {
    [`${scope}/pulls/p1`]: { pull: { pullId: 'p1', revision: 7 }, candidate: null },
    [`${scope}/workbench`]: { policy: { keepApprovals: true } }
  };
  const fetcher = async (url, init = {}) => {
    const { method = 'GET', headers, body } = init;
    sent.push({ url, method, headers, body: body === undefined ? null : JSON.parse(body), init });
    if (method === 'POST') return answer();
    return json(reads[url.slice(url.indexOf('/teams/'))]);
  };
  return { sent, fetcher };
}
/** 以替身应答部署栈，发一条命令；`known` 是调用方已经知道的平台状态。 */
async function deployed(command, answer, known) {
  const { sent, fetcher } = stack(answer);
  mock.method(globalThis, 'fetch', fetcher);
  return { sent, reply: await teamCommand('token-1', workspace, { operationId: 'op-1', ...command }, known) };
}
afterEach(() => mock.restoreAll());

const heads = { candidateId: 'k1', expectedSource: 'c1', expectedTarget: 'm1' };
const platformHeads = { candidateId: 'k1', expectedSourceHead: 'c1', expectedTargetHead: 'm1' };
const stage = { id: 'review', name: '审核', after: [], minimum: 1, reviewers: [] };
const titled = { taskId: 't1', title: '标题', description: '' };
const branch = { sourceRef: 'tasks/t1', title: '标题', description: '' };
/** 每种命令：Admin 的写法、平台的接口、平台的请求体，以及发之前读了哪个接口。 */
const translated = [
  [
    { type: 'upload', register: null, taskId: 't1', expectedHead: 'm1', commits: [] },
    'commits',
    { ref: 'tasks/t1', expectedHead: 'm1', commits: [] }
  ],
  [{ type: 'pr', id: 'p1', ...titled, target: 'shared' }, 'pulls', { pullId: 'p1', ...branch, draft: true }],
  [
    { type: 'submit', id: 'p1', ...titled, expectedSource: 'c1' },
    'pulls/submit',
    { pullId: 'p1', ...branch, expectedSourceHead: 'c1' }
  ],
  [
    { type: 'merge_branch', ...titled, expectedSource: 'c1' },
    'pulls/merge-branch',
    { ...branch, expectedSourceHead: 'c1' }
  ],
  [
    { type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 },
    'pulls/p1/transition',
    { to: 'review', expectedRevision: 7 },
    'pulls/p1'
  ],
  [
    { type: 'candidate', prId: 'p1', expectedRevision: 1, resolutions: [] },
    'pulls/p1/candidates',
    { expectedRevision: 7, resolutions: [] },
    'pulls/p1'
  ],
  [
    {
      type: 'review',
      prId: 'p1',
      candidateId: 'k1',
      expectedSource: 'c1',
      decision: 'approve',
      reason: '',
      expectedRevision: 2
    },
    'pulls/p1/reviews',
    { verdict: 'approve', candidateId: 'k1', reason: '', expectedRevision: 2 }
  ],
  [
    { type: 'dismiss', prId: 'p1', reviewerId: 'u2', reason: '已处理', expectedRevision: 2 },
    'pulls/p1/reviews',
    { verdict: 'dismiss', reviewerId: 'u2', reason: '已处理', expectedRevision: 2 }
  ],
  [{ type: 'merge', prId: 'p1', ...heads }, 'pulls/p1/merge', platformHeads],
  [
    { type: 'approve_merge', prId: 'p1', ...heads, reason: '', expectedRevision: 0 },
    'pulls/p1/approve-merge',
    { ...platformHeads, reason: '', expectedRevision: 0 }
  ],
  [
    { type: 'auto_merge', prId: 'p1', enabled: true, expectedRevision: 3 },
    'pulls/p1/auto-merge',
    { enabled: true, expectedRevision: 7 },
    'pulls/p1'
  ],
  [
    { type: 'policy', stages: [stage], expectedVersion: 1 },
    'workbench/policy',
    { expectedRevision: 1, policy: { stages: [stage], keepApprovals: true, mergeMethod: 'squash' } },
    'workbench'
  ]
];

describe('teamCommand：命令发到执行它的那一边', () => {
  for (const [command, path, body, read] of translated)
    it(`${command.type}：平台的 ${path}`, async () => {
      const { sent } = await deployed(command);
      const request = sent.at(-1);
      assert.equal(request.url, `${local.functionUrl}${scope}/${path}`);
      assert.equal(request.method, 'POST');
      assert.deepEqual(request.headers, { authorization: 'Bearer token-1', 'content-type': 'application/json' });
      const { meta, ...rest } = request.body;
      assert.deepEqual(rest, { operationId: 'op-1', ...body });
      assert.equal(meta.admin.type, command.type);
      assert.match(meta.admin.fingerprint, /^[0-9a-f]{64}$/);
      const before = sent.slice(0, -1).map(({ method, url, headers }) => ({ method, url, headers }));
      const reads =
        read ?
          [{ method: 'GET', url: `${local.functionUrl}${scope}/${read}`, headers: { authorization: 'Bearer token-1' } }]
        : [];
      assert.deepEqual(before, reads);
    });

  it('submit 送审已有的草稿：给出草稿的 Admin 修订号，发到平台的 transition，平台的修订号照样先读', async () => {
    const submit = { type: 'submit', id: 'p1', ...titled, expectedSource: 'c1' };
    const { sent } = await deployed(submit, undefined, { draft: { revision: 3 } });
    assert.deepEqual(
      sent.map(({ method, url }) => [method, url]),
      [
        ['GET', `${local.functionUrl}${scope}/pulls/p1`],
        ['POST', `${local.functionUrl}${scope}/pulls/p1/transition`]
      ]
    );
    const { meta, ...rest } = sent[1].body;
    assert.deepEqual(rest, {
      operationId: 'op-1',
      to: 'review',
      title: '标题',
      description: '',
      expectedRevision: 7,
      expectedSourceHead: 'c1'
    });
    assert.equal(meta.admin.revision, 3);
  });

  const registering = {
    type: 'upload',
    register: { name: '分支', base: 'm1' },
    taskId: 't1',
    expectedHead: 'm1',
    commits: []
  };
  it('upload 带登记信息：给出分支在平台上的头（还没有为 null），登记信息放进 meta', async () => {
    const { sent } = await deployed(registering, undefined, { refHead: null });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, `${local.functionUrl}${scope}/commits`);
    const { meta, ...rest } = sent[0].body;
    assert.deepEqual(rest, { operationId: 'op-1', ref: 'tasks/t1', expectedHead: null, commits: [] });
    assert.deepEqual(meta.register, registering.register);
  });

  it('upload 带登记信息却没有给出分支在平台上的头：不猜，报错，没有请求', async () => {
    const { sent, fetcher } = stack();
    mock.method(globalThis, 'fetch', fetcher);
    await assert.rejects(teamCommand('token-1', workspace, { operationId: 'op-1', ...registering }), /refHead/);
    assert.deepEqual(sent, []);
  });

  it('schema：会话里登记不了数据模式，没有请求', async () => {
    const { sent, fetcher } = stack();
    mock.method(globalThis, 'fetch', fetcher);
    const register = schema => teamCommand('token-1', workspace, { operationId: 'op-1', type: 'schema', schema });
    await assert.rejects(register(manifest), { name: 'CollaborationError', code: 'forbidden' });
    // 清单格式不对时先报格式，与命令入口的先后相同
    await assert.rejects(register({}), { name: 'CollaborationError', code: 'invalid' });
    assert.deepEqual(sent, []);
  });

  for (const type of ['task', 'thread', 'read_notice', 'subscribe'])
    it(`${type}：照旧发到命令入口，命令与回应原样`, async () => {
      const result = { id: 'x' };
      const { sent, reply } = await deployed({ type, id: 'x' }, () => json(result));
      assert.equal(sent.length, 1);
      assert.equal(sent[0].url, `${local.functionUrl}${entry}`);
      assert.deepEqual(sent[0].body, { operationId: 'op-1', type, id: 'x' });
      assert.deepEqual(reply.body, result);
    });
});

describe('teamCommand：平台的回应换成命令入口的写法', () => {
  const merge = { type: 'merge', prId: 'p1', ...heads };
  const refusal = (status, error, message, details) => () => json({ error, message, details }, status);

  it('成功：Admin 的结果，连同端到端耗时与入口自报的服务端耗时', async () => {
    const { reply } = await deployed(merge);
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { done: true });
    assert.equal(reply.serverMs, 12.5);
    assert.ok(reply.ms >= 0);
  });

  it('入口没有自报耗时：serverMs 为 null', async () => {
    const { reply } = await deployed(merge, () => json({ extension: { admin: {} } }));
    assert.equal(reply.serverMs, null);
  });

  it('成功却没有 Admin 的结果：报错，不拿平台的结果凑', async () => {
    await assert.rejects(
      deployed(merge, () => json({ mergeCommitId: 'm2' })),
      /回执缺少 Admin 结果/
    );
  });

  it('平台的拒绝：Admin 的错误码与状态', async () => {
    const { reply } = await deployed(merge, refusal(404, 'not_found', '数据 PR 不存在', { pullId: 'p1' }));
    assert.equal(reply.status, 409);
    assert.equal(reply.body.error, 'not_found');
  });

  it('详情要另读才写得出的拒绝：平台的原话，写明缺哪几项', async () => {
    const command = { type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 };
    const { reply } = await deployed(command, refusal(409, 'conflict', '版本已变化', { revision: 9 }));
    assert.deepEqual(reply.body, {
      error: 'conflict',
      message: '版本已变化',
      details: { revision: 9, unread: ['current'] }
    });
  });

  it('网关与函数平台自己的回应：原样', async () => {
    const body = { code: 'WORKER_LIMIT', message: 'CPU' };
    const { reply } = await deployed(merge, () => json(body, 546));
    assert.equal(reply.status, 546);
    assert.deepEqual(reply.body, body);
  });
});

it('commandSender：托管项目的地址、公开 key 与请求选项，读平台的状态也一样', async () => {
  const { sent, fetcher } = stack();
  const send = commandSender({
    base: 'https://ref.supabase.co/functions/v1/admin-collaboration',
    headers: { authorization: 'Bearer token-2', apikey: 'sb_publishable_test' },
    fetcher: (url, init) => fetcher(url, { ...init, redirect: 'error' })
  });
  await send(workspace, { operationId: 'op-1', type: 'pr_state', prId: 'p1', status: 'review', expectedRevision: 0 });
  assert.deepEqual(
    sent.map(({ method, url, headers, init }) => [method, url, headers.apikey, init.redirect]),
    ['pulls/p1', 'pulls/p1/transition'].map((path, index) => [
      index === 0 ? 'GET' : 'POST',
      `https://ref.supabase.co/functions/v1/admin-collaboration${scope}/${path}`,
      'sb_publishable_test',
      'error'
    ])
  );
});
