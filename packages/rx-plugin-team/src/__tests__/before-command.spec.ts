/**
 * 写命令之前的扩展钩子与一条命令里各钩子共用的暂存（Admin ADMIN-US-290 阶段 E2 的平台后续 P6）：`beforeCommand` 在团队行锁、调用者
 * 核对与回执查找之后、平台的第一次写入之前，拿到命令名、目标与解析过的请求，只读，可以拒绝（什么都不写）；重放不调它。`memo`
 * 是这一条命令里各钩子共用的一份暂存：`beforeUpload` / `beforeCommand` 记下的，`afterCommand` 读得到，每条命令一份新的。
 */
import { describe, expect, it } from 'vitest';
import { teamExtensionError, type TeamServerExtension } from '../server/extension.js';
import { memoryTeamServer } from '../testing/index.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { deskMemory, deskRules, type DeskState, type DeskTx } from './extension-fixtures.js';
import { admin, author, matrix, priceSchema, priceUnit, taskCommit } from './pull-fixtures.js';

const base = '/teams/acme/apps/prices';

/** 测试应用的规则加上 `beforeCommand`：记下请求、把它放进暂存；`afterCommand` 把暂存交回结果。`refuse` 里的命令被拒。 */
function extension(seen: unknown[], refuse: readonly string[] = []): TeamServerExtension<DeskTx> {
  const rules = deskRules();
  return {
    ...rules,
    beforeUpload: async context => {
      context.memo.set('upload', context.command.ref);
      await rules.beforeUpload?.(context);
    },
    beforeCommand: async ({ memo, caller }, request) => {
      seen.push({ ...request, caller: caller?.userId ?? null });
      if (refuse.includes(request.command))
        throw teamExtensionError('state', 'ext:closed_by_app', '应用不让这样做', { command: request.command });
      memo.set('before', request.command);
    },
    afterCommand: async (context, event) => {
      const effects = await rules.afterCommand?.(context, event);
      const text = (key: string) => {
        const value = context.memo.get(key);
        return typeof value === 'string' ? value : null;
      };
      const memo = { before: text('before'), upload: text('upload') };
      return { ...effects, output: { ...effects?.output, memo } };
    }
  };
}

async function desk(seen: unknown[], refuse: readonly string[] = []) {
  const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
  for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
  const entry = memoryTeamServer({ database, extension: extension(seen, refuse) });
  const call = async (userId: string, path: string, body: object) => {
    const response = await entry.fetch(`${entry.url}${base}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${entry.tokenOf(userId)}`, 'content-type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  expect((await call(admin, '/workbench/schema', { operationId: 'op-schema', schema: priceSchema })).status).toBe(200);
  expect((await call(author, '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'))).status).toBe(200);
  const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
  const uploaded = await call(author, '/commits', uploadBody('tasks/t', null, [task], 'op-task'));
  expect(uploaded.status).toBe(200);
  return { database, call, uploaded };
}

describe('beforeCommand 与 memo（P6）', () => {
  it('写命令之前拿到命令名、目标与解析过的请求；记进暂存的，afterCommand 读得到；上传的 beforeUpload 同样', async () => {
    const seen: unknown[] = [];
    const { call, uploaded } = await desk(seen);
    expect(uploaded.body['extension']).toMatchObject({ memo: { before: null, upload: 'tasks/t' } });
    const created = await call(author, '/pulls', {
      operationId: 'op-create',
      sourceRef: 'tasks/t',
      title: '新价目',
      meta: { ticket: 'T-1' }
    });
    expect(created.status).toBe(200);
    expect(created.body['extension']).toMatchObject({ ticket: 'T-1', memo: { before: 'create', upload: null } });
    const pullId = String(created.body['pullId']);
    const closed = await call(author, `/pulls/${pullId}/close`, { operationId: 'op-close', expectedRevision: 1 });
    expect(closed.status).toBe(200);
    expect(seen).toEqual([
      { command: 'schema', target: '', input: expect.objectContaining({ operationId: 'op-schema' }), caller: admin },
      {
        command: 'create',
        target: '',
        input: { operationId: 'op-create', sourceRef: 'tasks/t', title: '新价目', meta: { ticket: 'T-1' } },
        caller: author
      },
      {
        command: 'close',
        target: pullId,
        input: { operationId: 'op-close', expectedRevision: 1 },
        caller: author
      }
    ]);
  });

  it('beforeCommand 拒绝：按扩展的错误回，平台什么都不写；同一个请求的重放不再调它', async () => {
    const seen: unknown[] = [];
    const { call, database } = await desk(seen, ['close']);
    const created = await call(author, '/pulls', {
      operationId: 'op-create',
      sourceRef: 'tasks/t',
      title: '新价目',
      meta: { ticket: 'T-1' }
    });
    const pullId = String(created.body['pullId']);
    const before = structuredClone(database.state);
    const refused = await call(author, `/pulls/${pullId}/close`, { operationId: 'op-close', expectedRevision: 1 });
    expect(refused).toMatchObject({ status: 409, body: { error: 'state', details: { problem: 'ext:closed_by_app' } } });
    expect(database.state).toEqual(before);
    const count = seen.length;
    const again = await call(author, '/pulls', {
      operationId: 'op-create',
      sourceRef: 'tasks/t',
      title: '新价目',
      meta: { ticket: 'T-1' }
    });
    expect(again.body).toEqual(created.body);
    expect(seen).toHaveLength(count);
  });

  it('refineRefusal：平台在这条命令里拒绝时拿到同一份暂存，交回的错误换掉原来的；交回的不是平台错误即扩展的编程错误（500）', async () => {
    const seen: unknown[] = [];
    const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
    for (const [userId, permissions] of Object.entries(matrix)) database.member('acme', userId, permissions);
    let broken = false;
    const refined: TeamServerExtension<DeskTx> = {
      ...extension(seen),
      beforeCommand: async ({ memo }, request) => void memo.set('facts', { command: request.command, current: 7 }),
      refineRefusal: (error, memo, command) => {
        if (broken) return 'not an error' as never;
        expect(command).toBe('close');
        const facts = memo.get('facts') as { command: string; current: number } | undefined;
        if (facts === undefined) return error;
        return teamExtensionError('conflict', 'ext:stale', '数据已经变了，请刷新', {
          current: facts.current,
          was: error.code
        });
      }
    };
    const entry = memoryTeamServer({ database, extension: refined });
    const call = async (userId: string, path: string, body: object) => {
      const response = await entry.fetch(`${entry.url}${base}${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${entry.tokenOf(userId)}`, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    };
    await call(admin, '/workbench/schema', { operationId: 'op-schema', schema: priceSchema });
    await call(author, '/commits', uploadBody('main', null, [rootCommit('root')], 'op-root'));
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    await call(author, '/commits', uploadBody('tasks/t', null, [task], 'op-task'));
    const created = await call(author, '/pulls', {
      operationId: 'op-create',
      sourceRef: 'tasks/t',
      title: 't',
      meta: { ticket: 'T' }
    });
    const pullId = String(created.body['pullId']);
    const stale = await call(author, `/pulls/${pullId}/close`, { operationId: 'op-close', expectedRevision: 9 });
    expect(stale).toMatchObject({
      status: 409,
      body: {
        error: 'conflict',
        message: '数据已经变了，请刷新',
        details: { problem: 'ext:stale', current: 7, was: 'conflict' }
      }
    });
    broken = true;
    const fault = await call(author, `/pulls/${pullId}/close`, { operationId: 'op-close-2', expectedRevision: 9 });
    expect(fault.status).toBe(500);
  });
});
