/**
 * US-334 AC#1、AC#3、AC#5 的上传部分（内存库，AC#12）：`beforeUpload` 在引用锁、回执与主干种子检查之后、`diverged` 之前拒绝；
 * `afterCommand` 在平台写完之后写应用的状态、交回 `output`，抛错即整笔回滚；重放不再调钩子；`meta` 计入指纹。
 */
import { TeamCommitError } from '../commit-protocol.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { TeamExtensionFault, type TeamServerExtension } from '../server/extension.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import {
  deskMemory,
  deskRules,
  setDesk,
  spied,
  type DeskState,
  type DeskTx,
  type HookCall
} from './extension-fixtures.js';
import { admin, author, merger, now, PriceDesk, prices, priceSchema, priceUnit, taskCommit } from './pull-fixtures.js';

async function rejection(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: unknown) => error
  );
}

/** 价目表：管理员登记清单、作者建出主干（不经扩展）；之后的命令带上测试应用的规则，外面包着记录钩子调用的一层。 */
async function desk(rules: TeamServerExtension<DeskTx> = deskRules()) {
  const database = new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory });
  const plain = new PriceDesk(prices, database);
  await plain.register(admin, priceSchema);
  await plain.upload(author, 'main', null, [rootCommit('root')]);
  const calls: HookCall[] = [];
  return { desk: new PriceDesk(prices, database, spied(rules, database, calls)), database, calls };
}

const p1 = () => [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })];

describe('beforeUpload：在 diverged 之前拒绝', () => {
  it('非所有者带过期的预期头上传：forbidden 与扩展的细节；提交、引用、回执与应用状态都不变，afterCommand 不被调用', async () => {
    const { desk: d, database, calls } = await desk();
    await d.upload(author, 'tasks/a', null, [taskCommit('a-1', 'root', author, p1())]);
    expect(database.state.extension.branches['tasks/a']).toEqual({ owner: author, pastOwners: [] });
    const before = structuredClone(database.state);
    calls.length = 0;
    const error = await rejection(d.upload(merger, 'tasks/a', null, [taskCommit('m-1', 'root', merger, p1())]));
    expect(error).toBeInstanceOf(TeamCommitError);
    expect(error).toMatchObject({
      code: 'forbidden',
      details: { problem: 'ext:not_branch_owner', ref: 'tasks/a', owner: author }
    });
    expect(database.state).toEqual(before);
    expect(calls.map(call => call.hook)).toEqual(['beforeUpload']);
    expect(await d.upload(author, 'tasks/a', 'a-1', [taskCommit('a-2', 'a-1', author, p1())])).toMatchObject({
      head: 'a-2',
      extension: { owner: author, fresh: 1 }
    });
  });

  it('主干的种子检查在钩子之前：推进受保护的主干仍是 protected_ref，钩子不被调用', async () => {
    const refuseAll: TeamServerExtension<DeskTx> = {
      beforeUpload: async () => {
        throw new TeamCommitError('forbidden', 'x', { problem: 'ext:nope' });
      }
    };
    const { desk: d, calls } = await desk(refuseAll);
    const error = await rejection(d.upload(author, 'main', 'root', [taskCommit('x', 'root', author, p1())]));
    expect(error).toMatchObject({ code: 'forbidden', details: { problem: 'protected_ref' } });
    expect(calls).toEqual([]);
  });

  it('钩子运行时这个事务已拿到成员行与引用两把锁；它拿到 meta、目标引用与主干名', async () => {
    const { desk: d, calls } = await desk();
    const body = { ...uploadBody('tasks/b', null, [taskCommit('b-1', 'root', author, p1())], 'op-b'), meta: { a: 1 } };
    await d.uploadBody(author, body);
    const [before] = calls;
    expect(before.locks).toEqual([
      { lock: 'member', key: author },
      { lock: 'ref', key: 'tasks/b' }
    ]);
    expect(before.args[0]).toMatchObject({
      operationId: 'op-b',
      command: { ref: 'tasks/b', meta: { a: 1 } },
      current: null,
      trunk: 'main',
      userId: author,
      partition: prices,
      now
    });
  });
});

describe('afterCommand：与平台的写同一个事务', () => {
  it('写完之后抛 limit：整笔回滚；关掉开关之后用同一个操作 ID 重发，作为新请求执行', async () => {
    const { desk: d, database, calls } = await desk();
    setDesk(database, state => state.flags.push('quota'));
    const before = structuredClone(database.state);
    const body = uploadBody('tasks/q', null, [taskCommit('q-1', 'root', author, p1())], 'op-q');
    const error = await rejection(d.uploadBody(author, body));
    expect(error).toMatchObject({ code: 'limit', details: { problem: 'ext:quota', used: 1, quota: 0 } });
    expect(database.state).toEqual(before);
    setDesk(database, state => state.flags.splice(0));
    calls.length = 0;
    expect(await d.uploadBody(author, body)).toEqual({
      ref: 'tasks/q',
      head: 'q-1',
      revision: 1,
      created: 1,
      extension: { owner: author, fresh: 1 }
    });
    expect(calls.map(call => call.hook)).toEqual(['beforeUpload', 'afterCommand']);
    expect(database.state.extension.log).toEqual(['upload:op-q']);
  });

  it('output 进响应与回执；事件带上传前的引用与新写入的提交；上传交回 announce 是编程错误', async () => {
    const { desk: d, database, calls } = await desk();
    const commit = taskCommit('o-1', 'root', author, p1());
    const result = await d.uploadBody(author, uploadBody('tasks/o', null, [commit], 'op-o'));
    expect(result).toMatchObject({ extension: { owner: author, fresh: 1 } });
    expect(database.state.receipts['acme|prices|op-o'].receipt).toEqual(result);
    const after = calls.find(call => call.hook === 'afterCommand');
    expect(after?.args[1]).toMatchObject({
      command: 'upload',
      previous: null,
      fresh: [commit],
      result: { head: 'o-1' }
    });
    expect(after?.args[0]).toMatchObject({ operationId: 'op-o', caller: null });

    const announcing: TeamServerExtension<DeskTx> = {
      afterCommand: async () => ({ announce: { kinds: ['notices'], ids: ['n'] } })
    };
    const noisy = await desk(announcing);
    const before = structuredClone(noisy.database.state);
    const fault = await rejection(
      noisy.desk.upload(author, 'tasks/n', null, [taskCommit('n-1', 'root', author, p1())])
    );
    expect(fault).toBeInstanceOf(TeamExtensionFault);
    expect(fault).toMatchObject({ hook: 'afterCommand' });
    expect(noisy.database.state).toEqual(before);
  });

  it('没有 output 时结果不带 extension 键', async () => {
    const { desk: d } = await desk({ afterCommand: async () => undefined });
    const result = await d.upload(author, 'tasks/z', null, [taskCommit('z-1', 'root', author, p1())]);
    expect(Object.hasOwn(result, 'extension')).toBe(false);
  });
});

describe('重放与 meta 的指纹', () => {
  it('同一操作 ID 重发：只调 beforeReplay，响应与第一次相同；meta 换了值即 idempotency，只换键序照常重放', async () => {
    const { desk: d, database, calls } = await desk();
    const base = uploadBody('tasks/m', null, [taskCommit('m-1', 'root', author, p1())], 'op-m');
    const first = await d.uploadBody(author, { ...base, meta: { a: 1, b: { c: 2, d: 3 } } });
    const log = [...database.state.extension.log];
    calls.length = 0;
    expect(await d.uploadBody(author, { ...base, meta: { b: { d: 3, c: 2 }, a: 1 } })).toEqual(first);
    expect(calls.map(call => call.hook)).toEqual(['beforeReplay']);
    expect(calls[0].args[1]).toMatchObject({ command: 'upload', stored: first, current: { head: 'm-1' } });
    expect(database.state.extension.log).toEqual(log);
    const changed = await rejection(d.uploadBody(author, { ...base, meta: { a: 2, b: { c: 2, d: 3 } } }));
    expect(changed).toMatchObject({ code: 'idempotency' });
    expect(await rejection(d.uploadBody(author, base))).toMatchObject({ code: 'idempotency' });
  });

  it('不装扩展时带 meta：在事务之前以 invalid（field: meta）拒绝', async () => {
    const database = new MemoryTeamDatabase().allow('acme', author);
    const command = parseTeamCommitUpload(prices, { ...uploadBody('tasks/x', null, [rootCommit()]), meta: { a: 1 } });
    const error = await rejection(uploadTeamCommits(database, author, command, { now }));
    expect(error).toMatchObject({ code: 'invalid', details: { problem: 'invalid_request', field: 'meta' } });
    expect(database.transactions).toBe(0);
  });
});
