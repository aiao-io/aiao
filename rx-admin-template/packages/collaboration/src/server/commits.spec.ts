import type { TeamRecordKey } from '@aiao/rx-plugin-team';
import type { TeamAppBinding, TeamTaskChain } from '@aiao/rx-plugin-team/server';
import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it, vi } from 'vitest';
import { uuidv7, verifyFingerprints } from '../commit.js';
import { taskCommit, unitsOf } from '../commit.testing.js';
import {
  CollaborationError,
  type ChangeSet,
  type Command,
  type Commit,
  type DataRow,
  type Identity,
  type Records
} from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { execute, plan } from './engine.js';
import { parseCommand } from './input.js';
import { MemoryWorkspace } from './memory.testing.js';
import type { AdminCommandStore } from './team-app-store.js';
import { acceptedChain } from './team-rules.js';

const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
/** 用例跑在哪种工作台上：都走平台的命令入口与常设扩展，只有核对引擎自己的分工的两条只跑引擎。 */
type Bench = AdminTestStack | MemoryWorkspace;
const input = { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema };
const act = (workspace: Bench, command: Omit<Command, 'operationId'> | Record<string, unknown>) =>
  workspace.run(admin, { ...command, operationId: `operation-${++serial}` } as Command, env());
/** 相对 `parent` 的提交内容换算成单元并封上指纹；`parent` 的内容由服务端推导，所以它必须已经上传（根是空记录）。 */
async function commit(workspace: Bench, id: string, parent: string, after: Records, message = id): Promise<Commit> {
  const before = (await workspace.commit(admin, parent)).records;
  return taskCommit({ id, parent, authorId: admin.id, message, changes: diffAssets(before, after) });
}
const category = (name: string, description?: string): DataRow => ({
  entity: 'AssetCategory',
  fields: description === undefined ? { name } : { name, description }
});
/** 一个任务加上它的第一个提交。 */
async function started(workspace: Bench, task: string, commits: Records[]) {
  const base = workspace.state.head;
  await act(workspace, { type: 'task', id: task, name: task, expectedHead: base });
  const sealed: Commit[] = [];
  let parent = base;
  let before: Records = (await workspace.commit(admin, base)).records;
  for (const [index, records] of commits.entries()) {
    const next = taskCommit({
      id: `${task}-c${index + 1}`,
      parent,
      authorId: admin.id,
      message: `${task}-c${index + 1}`,
      changes: diffAssets(before, records)
    });
    sealed.push(next);
    parent = next.commitId;
    before = records;
  }
  await act(workspace, { type: 'upload', register: null, taskId: task, expectedHead: base, commits: sealed });
  return sealed;
}
/** 把任务合并进共享分支（免审批策略）。 */
async function merge(workspace: AdminTestStack, task: string) {
  const pr = `pr-${task}`;
  await act(workspace, { type: 'pr', id: pr, taskId: task, title: task, description: '', target: 'shared' });
  await act(workspace, { type: 'pr_state', prId: pr, status: 'review', expectedRevision: 0 });
  const revision = workspace.state.prs[pr].revision;
  const candidate = await act(workspace, { type: 'candidate', prId: pr, expectedRevision: revision, resolutions: [] });
  const stored = workspace.state.candidates[String(candidate['candidateId'])];
  return act(workspace, {
    type: 'merge',
    prId: pr,
    candidateId: stored.id,
    expectedSource: stored.source,
    expectedTarget: stored.target
  });
}
async function open() {
  const workspace = AdminTestStack.create(input, env());
  await act(workspace, { type: 'policy', stages: [], expectedVersion: 1 });
  return workspace;
}
/** 阶段 C 的命令入口（`parseCommand()`）解析这条命令时的拒绝：批次的形状在授权与复算指纹之前就判。 */
function entryRefusal(command: Record<string, unknown>): Pick<CollaborationError, 'code' | 'message' | 'details'> {
  try {
    parseCommand({ ...command, operationId: 'parsed' });
  } catch (error) {
    if (!(error instanceof CollaborationError)) throw error;
    return { code: error.code, message: error.message, details: error.details };
  }
  throw new Error('the command parses');
}
/** 对存储的一次调用。 */
interface StoreCall {
  readonly name: string;
  readonly args: readonly unknown[];
  readonly result: unknown;
}
/** 从现在起，命令在事务里对平台与 Admin 两边存储的每次调用，按先后。 */
function storeCalls({ database }: AdminTestStack): StoreCall[] {
  const calls: StoreCall[] = [];
  const recorded = <T extends object>(store: T): T =>
    new Proxy(store, {
      get(target, name) {
        const value: unknown = Reflect.get(target, name, target);
        if (typeof value !== 'function') return value;
        return (...args: readonly unknown[]) => {
          const result: unknown = Reflect.apply(value, target, args);
          if (name === 'loader') return recorded(result as object);
          const index = calls.push({ name: String(name), args, result }) - 1;
          if (!(result instanceof Promise)) return result;
          return result.then(answer => {
            calls[index] = { name: String(name), args, result: answer };
            return answer as unknown;
          });
        };
      }
    });
  const bound = (app: TeamAppBinding<AdminCommandStore>) => ({
    read: () => recorded(app.read()),
    write: () => recorded(app.write())
  });
  // 走平台的命令开自己的事务，Admin 自己的命令绑在 Admin 持有的事务上
  const transaction = database.transaction.bind(database);
  vi.spyOn(database, 'transaction').mockImplementation(work =>
    transaction((store, app) => work(recorded(store), bound(app)))
  );
  const boundTransaction = database.boundTransaction.bind(database);
  vi.spyOn(database, 'boundTransaction').mockImplementation(work =>
    boundTransaction((inner, store, app) => work(inner, recorded(store), bound(app)))
  );
  return calls;
}

describe('content fingerprint verification', () => {
  it('rejects an upload whose fingerprint does not match its content and stores nothing', async () => {
    const workspace = await open();
    await act(workspace, { type: 'task', id: 't', name: 't', expectedHead: workspace.state.root });
    const honest = await commit(workspace, 'c1', workspace.state.root, { a: category('A') });
    const forged = { ...honest, message: 'Tampered after signing' };
    const before = structuredClone(workspace.state);
    await expect(
      act(workspace, {
        type: 'upload',
        register: null,
        taskId: 't',
        expectedHead: workspace.state.root,
        commits: [forged]
      })
    ).rejects.toMatchObject({ code: 'invalid', message: '版本指纹与内容不一致' });
    expect(workspace.state).toEqual(before);
    expect((await workspace.store.commits(['c1'])).size).toBe(0);
  });
  it('rejects the whole batch when any one commit is forged, whichever content part was altered', async () => {
    const workspace = await open();
    await act(workspace, { type: 'task', id: 't', name: 't', expectedHead: workspace.state.root });
    const first = await commit(workspace, 'c1', workspace.state.root, { a: category('A') });
    const second = taskCommit({
      id: 'c2',
      parent: 'c1',
      authorId: admin.id,
      message: 'Second',
      changes: diffAssets({ a: category('A') }, { a: category('B') })
    });
    const forgeries: Commit[] = [
      { ...second, units: unitsOf(diffAssets({ a: category('A') }, { a: category('Other') }), 'c2') },
      { ...second, authorId: 'someone-else' },
      { ...second, parentIds: [workspace.state.root] },
      { ...second, kind: 'merge' },
      {
        ...second,
        contentFingerprint: computeCommitExchangeRecordFingerprint({ ...second, message: 'Different' })
      },
      { ...second, contentFingerprint: 'f'.repeat(64) }
    ];
    const upload = (commits: Commit[]) => ({
      type: 'upload',
      register: null,
      taskId: 't',
      expectedHead: workspace.state.root,
      commits
    });
    const mismatch = { code: 'invalid', message: '版本指纹与内容不一致' };
    for (const forged of forgeries)
      expect(() => verifyFingerprints([first, forged])).toThrow(expect.objectContaining(mismatch));
    // 改了父或种类的两份在批次里先不合形状：平台与阶段 C 的命令入口都在复算指纹之前判形状，拒绝相同
    const misshapen = [forgeries[2], forgeries[3]];
    for (const forged of misshapen) {
      const command = upload([first, forged]);
      const refusal = entryRefusal(command);
      expect(refusal).toMatchObject({ code: 'invalid', message: '版本的父链不连续' });
      await expect(act(workspace, command)).rejects.toMatchObject(refusal);
    }
    for (const forged of forgeries.filter(item => !misshapen.includes(item)))
      await expect(act(workspace, upload([first, forged]))).rejects.toMatchObject(mismatch);
    // 改了父、批次的形状仍然合格的一份走到复算指纹
    await expect(act(workspace, upload([{ ...first, parentIds: ['elsewhere'] }]))).rejects.toMatchObject(mismatch);
    expect((await workspace.store.commits(['c1', 'c2'])).size).toBe(0);
    expect(workspace.state.tasks['t'].head).toBe(workspace.state.root);
  });
  it('verifies the commits of a fork as well', async () => {
    const workspace = await open();
    await started(workspace, 't', [{ a: category('A') }]);
    const honest = await commit(workspace, 'x1', workspace.state.root, { a: category('Fork') });
    await expect(
      act(workspace, {
        type: 'fork',
        id: 'f',
        name: 'f',
        taskId: 't',
        expectedHead: workspace.state.root,
        commits: [{ ...honest, units: [] }]
      })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(workspace.state.tasks['f']).toBeUndefined();
  });
  it('lets the server-made merge commit carry the platform fingerprint over its kind, parents, author, message and units', async () => {
    const workspace = await open();
    await started(workspace, 't', [{ a: category('A') }]);
    const root = workspace.state.root;
    const merged = await merge(workspace, 't');
    const head = String(merged['head']);
    const stored = workspace.store.record(head)!;
    expect(stored.contentFingerprint).toBe(computeCommitExchangeRecordFingerprint(stored));
    // 压缩合并（ADMIN-US-275）：单父的 normal 版本，父是合并时的主干头，版本行带合并预览
    expect(stored).toMatchObject({ kind: 'normal', parentIds: [root], authorId: 'admin', message: 'Merge t' });
    expect((await workspace.store.commits([head])).get(head)).toMatchObject({ candidateId: expect.any(String) });
  });
});

describe('retransmitted commits', () => {
  it('accepts a fork that repeats existing ancestors unchanged, without writing them again', async () => {
    const workspace = await open();
    const [first, second] = await started(workspace, 't', [
      { a: category('A') },
      { a: category('A'), b: category('B') }
    ]);
    const stored = (await workspace.store.commits([first.commitId, second.commitId])).get(first.commitId)!;
    const extra = await commit(workspace, 'x3', second.commitId, {
      a: category('A'),
      b: category('B'),
      c: category('C')
    });
    const calls = storeCalls(workspace);
    const { versions } = workspace.state.memberUsage[admin.id];
    await act(workspace, {
      type: 'fork',
      id: 'f',
      name: 'f',
      taskId: 't',
      expectedHead: workspace.state.root,
      commits: [first, second, extra]
    });
    expect(workspace.state.tasks['f'].head).toBe('x3');
    const written = calls.filter(call => call.name === 'insertCommits').map(call => call.args[1] as Commit[]);
    expect(written.map(records => records.map(record => record.commitId))).toEqual([['x3']]);
    expect(workspace.state.memberUsage[admin.id].versions).toBe(versions + 1);
    expect((await workspace.store.commits([first.commitId])).get(first.commitId)).toEqual(stored);
    expect((await workspace.commit(admin, 'x3')).records).toEqual({
      a: category('A'),
      b: category('B'),
      c: category('C')
    });
  });
  it('rejects the same commit id with different content or authorship', async () => {
    const workspace = await open();
    const [first] = await started(workspace, 't', [{ a: category('A') }]);
    const again = (change: Partial<{ authorId: string; message: string; changes: readonly ChangeSet[] }>) =>
      taskCommit({
        id: first.commitId,
        parent: first.parentIds[0],
        authorId: change.authorId ?? admin.id,
        message: change.message ?? first.message,
        changes: change.changes ?? first.units
      });
    const changed = again({ changes: diffAssets({}, { a: category('Other') }) });
    const reauthored = again({ authorId: 'mallory' });
    for (const resent of [changed, reauthored, again({ message: 'Renamed' })])
      await expect(
        act(workspace, {
          type: 'fork',
          id: 'f',
          name: 'f',
          taskId: 't',
          expectedHead: workspace.state.root,
          commits: [resent]
        })
      ).rejects.toThrow(/不能修改内容或作者/);
    expect(workspace.state.tasks['f']).toBeUndefined();
  });
  it('rejects an existing commit that belongs to another task', async () => {
    const workspace = await open();
    await started(workspace, 't', [{ a: category('A') }]);
    const [foreign] = await started(workspace, 'other', [{ z: category('Z') }]);
    await expect(
      act(workspace, {
        type: 'fork',
        id: 'f',
        name: 'f',
        taskId: 't',
        expectedHead: workspace.state.root,
        commits: [foreign]
      })
    ).rejects.toThrow(/不能接管/);
    await expect(
      act(workspace, { type: 'upload', register: null, taskId: 't', expectedHead: 't-c1', commits: [foreign] })
    ).rejects.toThrow(/父链|不能接管/);
  });
  it('rejects a chain that repeats a commit id, loops onto itself or skips its parent', async () => {
    const workspace = await open();
    await act(workspace, { type: 'task', id: 't', name: 't', expectedHead: workspace.state.root });
    const first = await commit(workspace, 'c1', workspace.state.root, { a: category('A') });
    const again = taskCommit({
      id: 'c1',
      parent: 'c1',
      authorId: admin.id,
      message: 'c1',
      changes: diffAssets({ a: category('A') }, { a: category('B') })
    });
    const added = diffAssets({}, { c: category('C') });
    const loop = taskCommit({ id: 'c2', parent: 'c2', authorId: admin.id, message: 'c2', changes: added });
    const orphan = taskCommit({ id: 'c3', parent: 'nowhere', authorId: admin.id, message: 'c3', changes: added });
    const chains: [string, Commit[], { code: string; message: string }][] = [
      ['repeat', [first, again], { code: 'idempotency', message: '相同版本 ID 不能修改内容或作者' }],
      ['loop', [loop], { code: 'ancestry', message: '版本的父链不连续' }],
      ['orphan', [orphan], { code: 'ancestry', message: '版本的父链不连续' }]
    ];
    const facts = { existing: new Map(), path: new Set<string>(), content: {}, carriesMerged: false };
    for (const [name, commits, rejection] of chains)
      expect(() => acceptedChain(workspace.state, admin, workspace.state.root, commits, facts), name).toThrow(
        expect.objectContaining(rejection)
      );
    const upload = (commits: Commit[], expectedHead = workspace.state.root) => ({
      type: 'upload',
      register: null,
      taskId: 't',
      expectedHead,
      commits
    });
    // 以自己为父的版本不合批次的形状，到不了接链的规则：平台与阶段 C 的命令入口的拒绝相同
    for (const [name, commits] of chains.slice(0, 2)) {
      const refusal = entryRefusal(upload(commits));
      expect(refusal, name).toMatchObject({ code: 'invalid', message: '版本的父链不连续' });
      await expect(act(workspace, upload(commits)), name).rejects.toMatchObject(refusal);
    }
    await expect(act(workspace, upload([orphan])), 'orphan').rejects.toMatchObject(chains[2][2]);
    expect((await workspace.store.commits(['c1', 'c2', 'c3'])).size).toBe(0);
    // 版本标识已经在云端时，接在它后面、内容不同的同一个标识由接链的规则拒绝
    const next = taskCommit({ id: 'c2', parent: 'c1', authorId: admin.id, message: 'c2', changes: added });
    await act(workspace, upload([first, next]));
    const reused = taskCommit({
      id: 'c1',
      parent: 'c2',
      authorId: admin.id,
      message: 'c1',
      changes: diffAssets({ a: category('A') }, { a: category('B') })
    });
    await expect(act(workspace, upload([reused], 'c2')), 'reused').rejects.toMatchObject(chains[0][2]);
    expect(workspace.store.record('c1')).toEqual(first);
    expect(workspace.state.tasks['t'].head).toBe('c2');
  });
});

// `plan()` 与 `execute()` 的分工是引擎的内部，整套服务端上看不到，这两条只跑引擎
describe('the engine decides only on data the repository preloaded', () => {
  const engineOnly = () => MemoryWorkspace.create(input, env());
  it('declares what a command needs after its own checks, and nothing for a retried operation', async () => {
    const workspace = engineOnly();
    await act(workspace, { type: 'task', id: 't', name: 't', expectedHead: workspace.state.root });
    const first = await commit(workspace, 'c1', workspace.state.root, { a: category('A') });
    const upload = {
      type: 'upload',
      register: null,
      operationId: 'op',
      taskId: 't',
      expectedHead: workspace.state.root,
      commits: [first]
    } as Command;
    const root = workspace.state.root;
    expect(plan(workspace.state, admin, upload)).toEqual({
      type: 'upload',
      register: null,
      ids: ['c1'],
      content: { shared: { head: root, root }, base: root, head: root, touched: ['a'] },
      // 分支上没有审核中的变更请求：不为重新生成合并预览预读三方输入（ADMIN-US-262）
      inputs: null,
      // 已登记的分支不再声明原起点（ADMIN-US-256）：不为核对它预读主干历史
      origin: null
    });
    expect(() => plan(workspace.state, { ...admin, id: 'stranger' }, upload)).toThrow(/权限/);
    expect(() => plan(workspace.state, admin, { ...upload, taskId: 'missing' } as Command)).toThrow(/分支不存在/);
    await workspace.run(admin, upload, env());
    expect(plan(workspace.state, admin, upload)).toEqual({ type: 'none' });
  });
  it('treats missing preloaded data as an internal error rather than as an empty answer', async () => {
    const workspace = engineOnly();
    await started(workspace, 't', [{ a: category('A') }]);
    const upload = {
      type: 'upload',
      register: null,
      operationId: 'op',
      taskId: 't',
      expectedHead: 't-c1',
      commits: [await commit(workspace, 't-c2', 't-c1', { a: category('B') })]
    } as Command;
    const before = structuredClone(workspace.state);
    expect(() => execute(workspace.state, admin, upload, env())).toThrow(/not preloaded/);
    expect(workspace.state).toEqual(before);
  });
});

describe('upload cost', () => {
  /**
   * 建一条 `length` 个提交的任务链，再统计上传一个新提交时对两边存储的调用，与读到的提交数、主干记录数。
   * 新提交要能应用到任务头的内容上，父内容只按它改动的记录推导：沿任务自己在共同起点之后的提交读这几条记录的变更。
   */
  async function readsForOneMoreCommit(length: number) {
    const workspace = await open();
    await act(workspace, { type: 'task', id: 't', name: 't', expectedHead: workspace.state.root });
    let parent = workspace.state.root;
    let head = workspace.state.root;
    let content: Records = {};
    for (let offset = 0; offset < length; offset += 100) {
      const batch: Commit[] = [];
      for (let index = offset; index < Math.min(length, offset + 100); index++) {
        const next: Records = { ...content, [`r${index}`]: category(`Record ${index}`) };
        const sealed = taskCommit({
          id: uuidv7(),
          parent,
          authorId: admin.id,
          message: `c${index}`,
          changes: diffAssets(content, next)
        });
        batch.push(sealed);
        parent = sealed.commitId;
        content = next;
      }
      await act(workspace, { type: 'upload', register: null, taskId: 't', expectedHead: head, commits: batch });
      head = parent;
    }
    const last = taskCommit({
      id: uuidv7(),
      parent,
      authorId: admin.id,
      message: 'one more',
      changes: diffAssets(content, { ...content, extra: category('Extra') })
    });
    const calls = storeCalls(workspace);
    await act(workspace, { type: 'upload', register: null, taskId: 't', expectedHead: head, commits: [last] });
    const chains = calls.flatMap(call => (call.name === 'readTaskChain' ? [call.result as TeamTaskChain] : []));
    const read = (name: string) => calls.filter(call => call.name === name).flatMap(call => call.result as unknown[]);
    return {
      calls: calls.map(call => call.name),
      chains: chains.map(chain => (chain.kind === 'mainline' ? chain.commits.length : chain.kind)),
      commits: [...read('readCommits'), ...read('readCommitRecords'), ...read('readMainlineAfter')].length,
      records: [...read('readRecords'), ...read('findRecords'), ...read('allRecords')].length
    };
  }
  it('uploading one more commit does a constant number of queries; rows grow only with the task chain since its base', async () => {
    const short = await readsForOneMoreCommit(3);
    const long = await readsForOneMoreCommit(500);
    // 任务自己的链一次读完，另读分支头那一个提交；任务从共享分支根起步，根是空记录，不回退主干上的合并，也不读共享记录
    expect(short).toMatchObject({ chains: [3], commits: 1, records: 0 });
    expect(long.calls).toEqual(short.calls);
    // 行数只来自任务自己的链
    expect(long).toMatchObject({ chains: [500], commits: 1, records: 0 });
  });
});

describe('candidates and merges are stored as changes relative to the target', () => {
  /** 共享分支里有 `count` 条分类的工作区。 */
  async function populated(count: number) {
    const workspace = await open();
    const records: Records = Object.fromEntries(
      Array.from({ length: count }, (_, index) => [`c${index}`, category(`Category ${index}`, 'initial')])
    );
    await started(workspace, 'seed', [records]);
    await merge(workspace, 'seed');
    return { workspace, records };
  }
  it('keeps only the changed records in a candidate, in the merge commit and in the shared rows', async () => {
    const { workspace, records } = await populated(1000);
    const edited: Records = { ...records };
    for (const id of ['c1', 'c2', 'c3']) edited[id] = category(`Category ${id}`, 'edited');
    delete edited['c4'];
    edited['fresh'] = category('Fresh');
    await started(workspace, 'edit', [edited]);
    const calls = storeCalls(workspace);
    const stateBefore = JSON.stringify(workspace.state).length;
    const merged = await merge(workspace, 'edit');
    const stored = workspace.state.candidates[workspace.state.prs['pr-edit'].candidateId!];
    expect(stored.changes.map(change => [change.entityId, change.operation])).toEqual([
      ['c1', 'update'],
      ['c2', 'update'],
      ['c3', 'update'],
      ['c4', 'delete'],
      ['fresh', 'insert']
    ]);
    expect(stored.changes[0]).toMatchObject({
      patch: { description: 'edited' },
      inversePatch: { description: 'initial' }
    });
    expect(workspace.state).not.toHaveProperty('records');
    // 状态只多出这次合并涉及的几条记录（PR、候选的变更、审计），与共享分支里的 1000 条记录无关
    expect(JSON.stringify(workspace.state).length - stateBefore).toBeLessThan(20_000);
    const applied = calls.filter(call => call.name === 'writeRecords');
    expect(applied).toHaveLength(1);
    const [, upserts, deletes] = applied[0].args as [unknown, TeamRecordKey[], TeamRecordKey[]];
    expect(upserts.map(record => record.entityId).sort()).toEqual(['c1', 'c2', 'c3', 'fresh']);
    expect(deletes.map(record => record.entityId)).toEqual(['c4']);
    const head = String(merged['head']);
    const [changes] = (await workspace.store.changes([head])).values();
    // 合并提交的单元就是候选的变更（相对共享头）；单元标识由平台逐个生成，整次合并是一笔原子写，单元共用一个事务标识
    const { transactionId } = changes[0];
    expect(transactionId).toEqual(expect.any(String));
    expect(changes).toEqual(
      unitsOf(stored.changes, '').map(unit => ({ ...unit, unitId: expect.any(String), transactionId }))
    );
    expect(new Set(changes.map(unit => unit.unitId)).size).toBe(changes.length);
    expect((await workspace.records(admin)).records).toEqual(edited);
    expect((await workspace.candidate(admin, stored.id)).records).toEqual(edited);
    // 改动记录的前后值只进变更日志，不进命令结果（也就不进回执与审计详情）
    expect(merged).not.toHaveProperty('changes');
    const log = workspace.database.state.extension.changes['team|assets'].at(-1)!;
    expect(log.head).toBe(head);
    expect(log.records.map(change => change.id)).toEqual(['c1', 'c2', 'c3', 'c4', 'fresh']);
    expect(log.records[0]).toEqual({
      id: 'c1',
      before: category('Category 1', 'initial'),
      after: category('Category c1', 'edited')
    });
    expect(log.records.find(change => change.id === 'c4')).toEqual({
      id: 'c4',
      before: category('Category 4', 'initial'),
      after: null
    });
    expect(log.records.at(-1)).toEqual({ id: 'fresh', before: null, after: category('Fresh') });
    expect(JSON.stringify(workspace.state.audit.at(-1))).not.toContain('Category c1');
  });
  it('derives the merge base by reverting the later merges from the shared head', async () => {
    const workspace = await open();
    await started(workspace, 'one', [{ a: category('A', 'v1'), b: category('B', 'v1') }]);
    const first = String((await merge(workspace, 'one'))['head']);
    // 任务在第一次合并之后起步，随后共享分支又被另外两个任务推进
    await started(workspace, 'late', [{ a: category('A', 'v1'), b: category('B', 'late') }]);
    await started(workspace, 'two', [{ a: category('A', 'two'), b: category('B', 'v1') }]);
    const second = String((await merge(workspace, 'two'))['head']);
    await started(workspace, 'three', [{ a: category('A', 'two'), b: category('B', 'v1'), c: category('C') }]);
    const third = String((await merge(workspace, 'three'))['head']);
    expect((await workspace.commit(admin, first)).records).toEqual({ a: category('A', 'v1'), b: category('B', 'v1') });
    expect((await workspace.commit(admin, second)).records).toEqual({
      a: category('A', 'two'),
      b: category('B', 'v1')
    });
    expect((await workspace.commit(admin, third)).records).toEqual({
      a: category('A', 'two'),
      b: category('B', 'v1'),
      c: category('C')
    });
    expect((await workspace.commit(admin, 'late-c1')).records).toEqual({
      a: category('A', 'v1'),
      b: category('B', 'late')
    });
    // 来源改的是 b，目标改的是 a 与新增 c：三方合并必须以第一次合并时的内容为共同起点
    await act(workspace, {
      type: 'pr',
      id: 'pr-late',
      taskId: 'late',
      title: 'late',
      description: '',
      target: 'shared'
    });
    await act(workspace, { type: 'pr_state', prId: 'pr-late', status: 'review', expectedRevision: 0 });
    const result = await act(workspace, { type: 'candidate', prId: 'pr-late', expectedRevision: 1, resolutions: [] });
    const candidate = await workspace.candidate(admin, String(result['candidateId']));
    expect(candidate).toMatchObject({ base: first, source: 'late-c1', target: third, conflicts: [] });
    expect(candidate.records).toEqual({ a: category('A', 'two'), b: category('B', 'late'), c: category('C') });
  });
});

describe('persisted workspace state', () => {
  /** 上传一次插入与两次更新后，工作区状态序列化的字节数。 */
  async function stateBytes(width: number, payload: number) {
    const workspace = await open();
    await act(workspace, { type: 'task', id: 't', name: 't', expectedHead: workspace.state.root });
    let parent = workspace.state.root;
    let content: Records = {};
    for (let index = 0; index < 3; index++) {
      const next: Records = { ...content };
      for (let row = 0; row < width; row++) next[`r${row}`] = category(`N${row}`, `${index}`.padEnd(payload, 'x'));
      const sealed = taskCommit({
        id: uuidv7(),
        parent,
        authorId: admin.id,
        message: `c${index}`,
        changes: diffAssets(content, next)
      });
      await act(workspace, { type: 'upload', register: null, taskId: 't', expectedHead: parent, commits: [sealed] });
      parent = sealed.commitId;
      content = next;
    }
    return JSON.stringify(workspace.state).length;
  }
  it('does not depend on how many records a commit changes or how large they are', async () => {
    const small = await stateBytes(1, 10);
    const large = await stateBytes(100, 4000);
    expect(Math.abs(large - small)).toBeLessThan(200);
  });
});
