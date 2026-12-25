import type { TeamRecordKey } from '@aiao/rx-plugin-team';
import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import { checkRecords } from '../checks.js';
import { uuidv7, verifyFingerprints } from '../commit.js';
import { taskCommit, unitsOf } from '../commit.testing.js';
import { type ChangeSet, type Command, type Commit, type DataRow, type Identity, type Records } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import type { AdminCommand } from '../team-commands/families.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { execute, plan } from './engine.js';
import { MemoryWorkspace } from './memory.testing.js';
import { readsOf } from './store-calls.testing.js';
import { acceptedChain } from './team-rules.js';

const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
/** 用例跑在哪种工作台上：都走平台的命令入口与常设扩展，只有核对引擎自己的分工的两条另在只跑引擎的工作区上发 Admin 自己的命令。 */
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
/** 批次的形状在授权与复算指纹之前就判，这是它的拒绝（命令入口原来由 `parseCommand()` 给出的那一份）。 */
const misshapenBatch = { code: 'invalid', message: '版本的父链不连续', details: {} };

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
    // 改了父或种类的两份在批次里先不合形状：平台在复算指纹之前判形状
    const misshapen = [forgeries[2], forgeries[3]];
    for (const forged of misshapen)
      await expect(act(workspace, upload([first, forged]))).rejects.toMatchObject(misshapenBatch);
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
    const calls = workspace.database.lastAdminCalls;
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
    // 以自己为父的版本不合批次的形状，到不了接链的规则
    for (const [name, commits] of chains.slice(0, 2))
      await expect(act(workspace, upload(commits)), name).rejects.toMatchObject(misshapenBatch);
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

// `plan()` 与 `execute()` 的分工是引擎的内部，整套服务端上看不到：工作台先在整套服务端上建好，再把那一刻的状态与历史交给只跑引擎的工作区
describe('the engine decides only on data the repository preloaded', () => {
  /** 一条带一个版本的分支 `t`，与接在它后面另存一个版本的命令。 */
  async function engineOnly() {
    const stack = await open();
    await started(stack, 't', [{ a: category('A') }]);
    const workspace = new MemoryWorkspace(structuredClone(stack.state), stack.store);
    const fork = {
      type: 'fork',
      operationId: 'op',
      id: 'copy',
      name: 'copy',
      taskId: 't',
      expectedHead: 't-c1',
      commits: [await commit(workspace, 'copy-c2', 't-c1', { a: category('B') })]
    } as AdminCommand;
    return { workspace, fork };
  }
  it('declares what a command needs after its own checks, and nothing for a retried operation', async () => {
    const { workspace, fork } = await engineOnly();
    const { root } = workspace.state;
    expect(plan(workspace.state, admin, fork)).toEqual({
      type: 'fork',
      ids: ['copy-c2'],
      chain: [{ id: 'copy-c2', parent: 't-c1' }],
      content: { shared: { head: root, root }, base: root, head: 't-c1', touched: ['a'] }
    });
    expect(() => plan(workspace.state, { ...admin, id: 'stranger' }, fork)).toThrow(/权限/);
    expect(() => plan(workspace.state, admin, { ...fork, taskId: 'missing' } as AdminCommand)).toThrow(/分支不存在/);
    await workspace.run(admin, fork, env());
    expect(plan(workspace.state, admin, fork)).toEqual({ type: 'none' });
  });
  it('treats missing preloaded data as an internal error rather than as an empty answer', async () => {
    const { workspace, fork } = await engineOnly();
    const before = structuredClone(workspace.state);
    expect(() => execute(workspace.state, admin, fork, env())).toThrow(/not preloaded/);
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
    await act(workspace, { type: 'upload', register: null, taskId: 't', expectedHead: head, commits: [last] });
    return readsOf(workspace.database.lastCalls);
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
  it('checking a preview reads the unique keys and the related records of each entity at once, however many records changed', async () => {
    const reads = async (count: number) => {
      const many = (name: string, row: (index: number) => DataRow): Records =>
        Object.fromEntries(Array.from({ length: count }, (_, index) => [`${name}${index}`, row(index)]));
      const asset = (name: string, categoryId: string): DataRow => ({ entity: 'Asset', fields: { name, categoryId } });
      const workspace = await open();
      const shared: Records = {
        ...many('renamed', index => category(`Renamed ${index}`)),
        ...many('kept', index => category(`Kept ${index}`)),
        ...many('owned', index => asset(`Desk ${index}`, `renamed${index}`))
      };
      await started(workspace, 'seed', [shared]);
      await merge(workspace, 'seed');
      // 改名的分类各查一个唯一键（引用它们的资产不受牵连，不读）；新的资产各引用一个没改过的分类；同名的新分类让没改过的那一个受牵连
      const changed: Records = {
        ...shared,
        ...many('renamed', index => category(`Again ${index}`)),
        ...many('added', index => asset(`Chair ${index}`, `kept${index}`)),
        ...many('twin', index => category(`Kept ${index}`))
      };
      await started(workspace, 'edit', [changed]);
      const expectedSource = workspace.state.tasks['edit'].head;
      const submit = { type: 'submit', id: 'pr-edit', taskId: 'edit', title: 'edit', description: '', expectedSource };
      const { candidateId } = await act(workspace, submit);
      const { checks } = workspace.state.candidates[String(candidateId)];
      return { calls: workspace.lastCalls, checks };
    };
    const one = await reads(1);
    const many = await reads(12);
    expect(one.checks).toMatchObject([{ recordId: 'twin0', field: 'name', message: '名称必须唯一' }]);
    expect(many.checks).toHaveLength(12);
    expect(many.calls).toEqual(one.calls);
  });
  it('merging a branch in one step computes the preview and its checks once: it reads no more rows per changed record than submitting it', async () => {
    const reads = async (command: { type: 'submit'; id: string } | { type: 'merge_branch' }, count: number) => {
      const { workspace, records } = await populated(count);
      const edited = Object.entries(records).map(([id, row]) => [id, category(String(row.fields['name']), 'edited')]);
      await started(workspace, 'edit', [Object.fromEntries(edited)]);
      const expectedSource = workspace.state.tasks['edit'].head;
      await act(workspace, { ...command, taskId: 'edit', title: 'edit', description: '', expectedSource });
      const { chains, commits, records: rows } = readsOf(workspace.database.lastCalls);
      return { chains, commits, rows };
    };
    const submit = { type: 'submit', id: 'pr-edit' } as const;
    // 每条改动读两行：主干上的这一条，平台的唯一检查找一次它的名称；名称没改，主干里取它的只有这一条，Admin 的检查不再找
    expect(await reads(submit, 10)).toEqual({ chains: [1], commits: 0, rows: 20 });
    expect(await reads(submit, 100)).toEqual({ chains: [1], commits: 0, rows: 200 });
    expect(await reads({ type: 'merge_branch' }, 10)).toEqual({ chains: [1], commits: 0, rows: 20 });
    expect(await reads({ type: 'merge_branch' }, 100)).toEqual({ chains: [1], commits: 0, rows: 200 });
  });
  it('changing records reads none of the records that refer to them; deleting them does, and reports every one left without its target', async () => {
    const preview = async (referring: number, drop: boolean) => {
      const { workspace, records } = await populated(10);
      const owned = (index: number): DataRow => ({
        entity: 'Asset',
        fields: { name: `Desk ${index}`, categoryId: `c${index % 10}` }
      });
      const assets: Records = Object.fromEntries(
        Array.from({ length: referring }, (_, index) => [`a${String(index).padStart(3, '0')}`, owned(index)])
      );
      await started(workspace, 'assets', [{ ...records, ...assets }]);
      await merge(workspace, 'assets');
      const edited = Object.entries(records).map(([id, row]) => [id, category(String(row.fields['name']), 'edited')]);
      await started(workspace, 'edit', [{ ...(drop ? {} : Object.fromEntries(edited)), ...assets }]);
      const expectedSource = workspace.state.tasks['edit'].head;
      const submit = { type: 'submit', id: 'pr-edit', taskId: 'edit', title: 'edit', description: '', expectedSource };
      const { candidateId } = await act(workspace, submit);
      const { records: rows } = readsOf(workspace.database.lastCalls);
      return { rows, checks: workspace.state.candidates[String(candidateId)].checks.map(check => check.recordId) };
    };
    expect(await preview(20, false)).toEqual({ rows: 20, checks: [] });
    expect(await preview(200, false)).toEqual({ rows: 20, checks: [] });
    const dropped = await preview(20, true);
    expect(dropped.checks).toEqual(Array.from({ length: 20 }, (_, index) => `a${String(index).padStart(3, '0')}`));
  });
  it('inserting records asks once whether their ids are taken by another entity, and reads no record while they are free', async () => {
    const preview = async (count: number) => {
      const { workspace, records } = await populated(10);
      const added = Array.from({ length: count }, (_, index): [string, DataRow] => [
        `a${index}`,
        { entity: 'Asset', fields: { name: `Desk ${index}`, categoryId: `new${index}` } }
      ]);
      const owners = Array.from({ length: count }, (_, index): [string, DataRow] => [
        `new${index}`,
        category(`New ${index}`)
      ]);
      await started(workspace, 'add', [{ ...records, ...Object.fromEntries([...added, ...owners]) }]);
      const expectedSource = workspace.state.tasks['add'].head;
      const submit = { type: 'submit', id: 'pr-add', taskId: 'add', title: 'add', description: '', expectedSource };
      const { candidateId } = await act(workspace, submit);
      expect(workspace.state.candidates[String(candidateId)].checks).toEqual([]);
      return { calls: workspace.lastCalls, rows: readsOf(workspace.database.lastCalls).records };
    };
    const few = await preview(5);
    expect(few.rows).toBe(0);
    expect(await preview(50)).toEqual(few);
  });
  it('a record that keeps its unique value still holds it: whoever takes the value is reported, as checking the whole result does', async () => {
    const { workspace, records } = await populated(10);
    const edited: Records = {
      ...records,
      // 名称没改的几条：别的记录改成了或新增了同样的名称
      c0: category('Category 0', 'edited'),
      c2: category('Category 2', 'edited'),
      c5: category('Category 5', 'edited'),
      c1: category('Category 2'),
      twin: category('Category 0'),
      // 互换名称：都不重复
      c6: category('Category 7'),
      c7: category('Category 6'),
      // 没改动过的记录的名称被占
      c8: category('Category 9')
    };
    await started(workspace, 'edit', [edited]);
    const expectedSource = workspace.state.tasks['edit'].head;
    const submit = { type: 'submit', id: 'pr-edit', taskId: 'edit', title: 'edit', description: '', expectedSource };
    const { candidateId } = await act(workspace, submit);
    const { checks } = workspace.state.candidates[String(candidateId)];
    expect(checks.map(check => check.recordId)).toEqual(['c2', 'c9', 'twin']);
    expect(checks).toEqual(checkRecords(workspace.state.schema, edited));
  });
  it('keeps only the changed records in a candidate, in the merge commit and in the shared rows', async () => {
    const { workspace, records } = await populated(1000);
    const edited: Records = { ...records };
    for (const id of ['c1', 'c2', 'c3']) edited[id] = category(`Category ${id}`, 'edited');
    delete edited['c4'];
    edited['fresh'] = category('Fresh');
    await started(workspace, 'edit', [edited]);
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
    const applied = workspace.database.lastCalls.filter(call => call.name === 'writeRecords');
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
