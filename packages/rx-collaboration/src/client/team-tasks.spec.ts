import { AiaoRxUniqueViolationError, getEntityMetadata, type AiaoRx, type EntityType } from '@aiao/rx';
import { TeamCommitError } from '@aiao/rx-plugin-team';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { firstValueFrom } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { commitBatchLimit, uuidv7 } from '../commit.js';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Identity, type Resolution, type SchemaManifest } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { AdminTestStack } from '../server/admin-stack.testing.js';
import { legacyMerge } from '../server/legacy-merge.testing.js';
import type { WorkspaceReads } from '../server/workspace-reads.testing.js';
import type { UpdatePlan } from './branch-update.js';
import { CommitDownloads } from './commit-download.js';
import { versionLabel } from './format.js';
import { localCopyOf, type MirrorPackage } from './local-copy-repair.js';
import { foldPending } from './pending-rows.js';
import { memoryRepairStore } from './repair-store.js';
import { openLockName, SpaceLock } from './space-lock.js';
import { MemoryChannelHub, MemoryLocks } from './space-lock.testing.js';
import { TaskLedger, uploadCommand, type Context } from './task-ledger.js';
import { openTeamDatabase, type TeamDatabase, type TeamWorkingTree } from './team-database.js';
import { assetEntities, assetEntitiesWith, manifestOf, planningEntities } from './team-entities.testing.js';
import { grantsSession, pgliteTeamFactory, teamIdentity } from './team-fixture.testing.js';
import { memoryCommand, memoryDownload } from './team-server.testing.js';
import {
  sharedBranchId,
  TeamTasks,
  type ExchangeDownload,
  type RemoteTask,
  type SpaceCoordinator,
  type UpdateApplyOptions
} from './team-tasks.js';
import { commitGraphCorrupted, exchangeRecordOf, memoryStorage, MemoryTeamDatabase } from './team.testing.js';
import { testPointsKey } from './test-points.js';
import { writeOrder } from './write-order.js';

/**
 * 团队任务在真实平台 working-tree 上的本机动作（Node + PGlite 内存库 + history + working-tree），服务端是内存里的整套服务端
 * （平台的命令入口加 Admin 的引擎，校验与部署的相同：父链、作者、指纹与前像）。PGlite 与浏览器里 sqlite-wasm 的落库形态不同，
 * 这里的结论只证明协议与提交身份；取值形态以 e2e（真实浏览器 + sqlite-wasm）为准。
 */
const admin: Identity = { id: crypto.randomUUID(), email: 'admin@example.test', verified: true };
const opened: TeamTasks[] = [];
afterEach(async () => {
  for (const tasks of opened.splice(0)) await tasks.logout();
});

/** 云端的一个空工作台，合并不用审批。命令走内存里的整套服务端。 */
async function workspace(schema: SchemaManifest = assetSchema, appId = 'assets') {
  const space = AdminTestStack.create(
    { teamId: 'team', appId, name: 'Team', bootstrapKey: 'seed', admin, schema },
    { now: Date.now(), id: () => crypto.randomUUID() }
  );
  const act = memoryCommand(space);
  await act(admin, { type: 'policy', stages: [], expectedVersion: 1 });
  return { space, act, download: memoryDownload(space) };
}
/** 一台设备：自己的账本与团队库（PGlite 内存库），以 admin 登录；给了 `coordinate` 时带空间锁（像一个标签页）。 */
async function device(
  entities: readonly EntityType[] = assetEntities,
  storage = memoryStorage(),
  directory?: string,
  factory = pgliteTeamFactory(entities, directory),
  coordinate?: SpaceCoordinator
) {
  const tasks = new TeamTasks(
    new TaskLedger(storage),
    scope => openTeamDatabase(factory, scope, teamIdentity(scope), grantsSession(scope).session),
    coordinate
  );
  opened.push(tasks);
  await tasks.login(admin.id);
  return tasks;
}
const contextOf = (taskId: string, appId = 'assets'): Context => ({ userId: admin.id, teamId: 'team', appId, taskId });
const rxOf = (tasks: TeamTasks): AiaoRx => tasks.database!.rx;
const typeOf = (rx: AiaoRx, entity: string) =>
  rx.config.entities.find(type => getEntityMetadata(type).name === entity)!;
/** 在当前分支上经 AiaoRx 新建一条记录（与实体列表的保存同一条写路径）。 */
async function create(tasks: TeamTasks, entity: string, fields: Record<string, unknown>) {
  const rx = rxOf(tasks);
  const instance = rx.entityManager.instantiate(typeOf(rx, entity), fields as never);
  await rx.entityManager.save(instance);
  return String((instance as unknown as { id: string }).id);
}
/** 不经协作的核对直接存成一个版本：还没有这道核对的旧应用就是这样存下的。 */
async function commitAnyway(tasks: TeamTasks, message: string): Promise<string> {
  const { tree } = tasks.database!;
  const status = await tree.status();
  const result = await tree.commit(message, {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: admin.id,
    operationId: uuidv7()
  });
  if (!result.ok) throw new Error('没有存成版本');
  return result.commitId;
}
/** 照内核保存之后的重算，把当前分支的 ↑N 记进本机记录：之后切换时再数一次得到同一个数，「零变化」才比得出来。 */
async function recount(tasks: TeamTasks, context: Context): Promise<void> {
  const { tree } = tasks.database!;
  const { commits } = await tree.exportCommits({ afterCommitId: tasks.ledger.read(context)!.remoteHead });
  const { entries } = await tree.diff();
  const units = [...commits.flatMap(commit => commit.units), ...entries];
  tasks.record({ context, unpushed: foldPending(units).length, saved: entries.length });
}
/** 当前分支上一个实体的全部记录，只取给定字段。 */
async function rows(tasks: TeamTasks, entity: string, fields: readonly string[]) {
  const rx = rxOf(tasks);
  const found = await firstValueFrom(
    rx.entityManager.getRepository(typeOf(rx, entity)).findAll({ where: { combinator: 'and', rules: [] } })
  );
  return found
    .map(row => row as unknown as Record<string, unknown>)
    .map(row => Object.fromEntries(['id', ...fields].map(field => [field, row[field]])))
    .sort((a, b) => String(a['id']).localeCompare(String(b['id'])));
}
/** 改一条记录的字段并保存。 */
async function update(tasks: TeamTasks, entity: string, id: string, fields: Record<string, unknown>) {
  const rx = rxOf(tasks);
  const found = await firstValueFrom(rx.entityManager.getRepository(typeOf(rx, entity)).get(id as never));
  Object.assign(found as object, fields);
  await rx.entityManager.save(found);
}
/** 删除一条记录。 */
async function discardRecord(tasks: TeamTasks, entity: string, id: string): Promise<void> {
  const rx = rxOf(tasks);
  await rx.entityManager.remove(
    (await firstValueFrom(rx.entityManager.getRepository(typeOf(rx, entity)).get(id as never)))!
  );
}
/** 把本机已提交的改动上传到内存服务端（与控制器的同步同一个顺序：取待上传、发上传、确认）。 */
async function upload(tasks: TeamTasks, context: Context, act: ReturnType<typeof memoryCommand>) {
  const next = await tasks.nextUpload(context);
  if (!next) return undefined;
  const result = await act(admin, {
    type: 'upload',
    register: null,
    taskId: context.taskId,
    operationId: next.upload.operationId,
    expectedHead: next.upload.expectedHead,
    commits: next.commits
  });
  await tasks.acknowledge(context, next.upload.operationId, String(result['head']), tasks.epoch);
  return { next, result };
}
async function sync(tasks: TeamTasks, context: Context, act: ReturnType<typeof memoryCommand>, message: string) {
  await tasks.commit(context, message);
  return upload(tasks, context, act);
}
/** 服务端合并一个任务（免审批策略：生成候选即可合并），返回合并提交。 */
async function merge(space: WorkspaceReads, act: ReturnType<typeof memoryCommand>, taskId: string) {
  const prId = `${taskId}-pr`;
  await act(admin, { type: 'pr', id: prId, taskId, title: taskId, description: '', target: 'shared' });
  await act(admin, { type: 'pr_state', prId, status: 'review', expectedRevision: 0 });
  const candidate = await act(admin, { type: 'candidate', prId, expectedRevision: 1, resolutions: [] });
  const merged = await act(admin, {
    type: 'merge',
    prId,
    candidateId: candidate['candidateId'],
    expectedSource: space.state.tasks[taskId].head,
    expectedTarget: space.state.head
  });
  return String(merged['head']);
}
/** 服务端新建一个从当前共享头起步的任务，返回打开它要用的任务行。 */
async function task(space: WorkspaceReads, act: ReturnType<typeof memoryCommand>, id: string) {
  await act(admin, { type: 'task', id, name: id, expectedHead: space.state.head });
  return space.state.tasks[id];
}

// 每个用例都要起 PGlite（WASM）：全量并行跑时冷启动会超过默认的 5 秒
vi.setConfig({ testTimeout: 30000 });
describe('打开分支：镜像共享分支、从共同起点建任务分支、导入任务的已有提交', () => {
  it('第二台设备打开同一任务：提交 ID、父链与作者与服务端一致，工作树干净，不记成拉取者的新提交（AC#1）', async () => {
    const { space, act, download } = await workspace();
    const remote = await task(space, act, 't');
    const first = await device();
    const context = contextOf('t');
    const opened = await first.prepare(context, remote, download);
    expect(opened).toMatchObject({ localHead: space.state.root, remoteHead: space.state.root, saved: 0, unpushed: 0 });
    const category = await create(first, 'AssetCategory', { name: '电脑' });
    expect((await first.view(context)).saved).toBe(1);
    const sent = await sync(first, context, act, '采购电脑');
    expect(sent?.result['head']).toBe(sent?.next.upload.head);
    const head = space.state.tasks['t'].head;
    expect(space.store.record(head)).toMatchObject({
      authorId: admin.id,
      parentIds: [space.state.root],
      kind: 'normal'
    });

    const second = await device();
    const pulled = await second.prepare(context, space.state.tasks['t'], download);
    expect(pulled).toMatchObject({ localHead: head, remoteHead: head, saved: 0, unpushed: 0 });
    expect(pulled.commits).toEqual([
      { id: head, parentId: space.state.root, authorId: admin.id, message: '采购电脑', synced: true }
    ]);
    expect(await rows(second, 'AssetCategory', ['name'])).toEqual([{ id: category, name: '电脑' }]);

    await update(second, 'AssetCategory', category, { name: '笔记本' });
    const continued = await sync(second, context, act, '采购电脑');
    expect(space.store.record(String(continued?.result['head']))).toMatchObject({
      parentIds: [head],
      authorId: admin.id
    });
  });

  it('下发的共享分支导入之后，任务分支起点的业务数据与服务端的共享记录一致', async () => {
    const { space, act, download } = await workspace();
    const first = await device();
    await first.prepare(contextOf('t'), await task(space, act, 't'), download);
    const category = await create(first, 'AssetCategory', { name: '电脑' });
    await create(first, 'Asset', { name: '工作站', categoryId: category, purchasePrice: 120 });
    await sync(first, contextOf('t'), act, '采购');
    await merge(space, act, 't');
    const shared = (await space.records(admin)).records;

    const other = await device();
    const view = await other.prepare(contextOf('u'), await task(space, act, 'u'), download);
    expect(view.localHead).toBe(space.state.head);
    const local = [
      ...(await rows(other, 'AssetCategory', ['name'])),
      ...(await rows(other, 'Asset', ['name', 'categoryId', 'purchasePrice']))
    ];
    const remote = Object.entries(shared).map(([id, row]) => ({
      id,
      ...Object.fromEntries(
        Object.entries(row.fields).filter(([field]) => ['name', 'categoryId', 'purchasePrice'].includes(field))
      )
    }));
    const byId = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      String(a['id']).localeCompare(String(b['id']));
    expect(local.sort(byId)).toEqual(remote.sort(byId));
  });
});

describe('已保存、已提交、已同步三种状态与上传', () => {
  it('保存进工作树，同步形成作者为当前用户的提交，服务端确认后远端头前进；待确认的上传重试交出同一批提交与同一个幂等键', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    const context = contextOf('t');
    await tasks.prepare(context, await task(space, act, 't'), download);
    expect(await tasks.commit(context, '空')).toBeUndefined();
    await create(tasks, 'AssetCategory', { name: '电脑' });
    expect(await tasks.view(context)).toMatchObject({ saved: 1, unpushed: 0 });
    const commitId = await tasks.commit(context, '采购');
    expect(await tasks.view(context)).toMatchObject({ saved: 0, unpushed: 1, localHead: commitId });
    const first = await tasks.nextUpload(context);
    const again = await tasks.nextUpload(context);
    expect(again).toEqual(first);
    expect(first?.commits.map(commit => commit.commitId)).toEqual([commitId]);
    expect(first?.commits[0]).toMatchObject({ authorId: admin.id, parentIds: [space.state.root], kind: 'normal' });
    await expect(tasks.acknowledge(context, first!.upload.operationId, 'other', tasks.epoch)).rejects.toThrow(
      '服务端回执与版本不一致'
    );
    const accepted = await act(admin, {
      type: 'upload',
      register: null,
      taskId: 't',
      operationId: first!.upload.operationId,
      expectedHead: first!.upload.expectedHead,
      commits: first!.commits
    });
    const synced = await tasks.acknowledge(context, first!.upload.operationId, String(accepted['head']), tasks.epoch);
    expect(synced).toMatchObject({ saved: 0, unpushed: 0, remoteHead: commitId, uploads: [] });
    expect(await tasks.nextUpload(context)).toBeUndefined();
  });

  it('多个本机提交按序一次上传，第一个接上远端头', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    const context = contextOf('t');
    await tasks.prepare(context, await task(space, act, 't'), download);
    const category = await create(tasks, 'AssetCategory', { name: '电脑' });
    const first = await tasks.commit(context, '一');
    await update(tasks, 'AssetCategory', category, { name: '笔记本' });
    const second = await tasks.commit(context, '二');
    const next = await tasks.nextUpload(context);
    expect(next?.commits.map(commit => [commit.commitId, commit.parentIds[0]])).toEqual([
      [first, space.state.root],
      [second, first]
    ]);
    await act(admin, {
      type: 'upload',
      register: null,
      taskId: 't',
      operationId: next!.upload.operationId,
      expectedHead: next!.upload.expectedHead,
      commits: next!.commits
    });
    expect(space.state.tasks['t'].head).toBe(second);
  });
});

describe('放弃与恢复回写业务表', () => {
  it('放弃草稿：业务表回到任务头，工作树干净（AC#3）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    const context = contextOf('t');
    await tasks.prepare(context, await task(space, act, 't'), download);
    const category = await create(tasks, 'AssetCategory', { name: '电脑' });
    await sync(tasks, context, act, '采购');
    await update(tasks, 'AssetCategory', category, { name: '草稿里的改名' });
    await create(tasks, 'AssetCategory', { name: '草稿里的新分类' });
    expect((await tasks.view(context)).saved).toBe(2);
    expect(await tasks.discard(context)).toBe(2);
    expect(await rows(tasks, 'AssetCategory', ['name'])).toEqual([{ id: category, name: '电脑' }]);
    expect(await tasks.view(context)).toMatchObject({ saved: 0, restoring: false, unpushed: 0 });
  });

  it('恢复历史版本：业务表变成那个版本的数据，差异成为未提交改动，任务头不动；分支上的版本不随压缩合并下发，平台按不可达拒绝（AC#5）', async () => {
    const { space, act, download } = await workspace();
    const first = await device();
    await first.prepare(contextOf('t'), await task(space, act, 't'), download);
    await create(first, 'AssetCategory', { name: '电脑' });
    await sync(first, contextOf('t'), act, '采购');
    const taskCommit = space.state.tasks['t'].head;
    const before = space.state.head;
    await merge(space, act, 't');
    const restorer = await device();
    const context = contextOf('restore');
    const opened = await restorer.prepare(context, await task(space, act, 'restore'), download);
    expect(await rows(restorer, 'AssetCategory', ['name'])).toHaveLength(1);
    const restored = await restorer.restore(context, before);
    expect(restored).toMatchObject({ ok: true, restoredCount: 1 });
    expect(await rows(restorer, 'AssetCategory', ['name'])).toEqual([]);
    expect(await restorer.view(context)).toMatchObject({ saved: 1, restoring: true, localHead: opened.localHead });
    await restorer.discard(context);
    // 压缩合并（ADMIN-US-275）：分支上的版本不进主干的祖先链，本机主干镜像里没有它；升级前合并带进来的侧枝见下面 AC#6 的用例
    expect(await restorer.restore(context, taskCommit)).toEqual({ ok: false, reason: 'unreachable_target' });
  });
});

describe('另存为新任务与跟随远端（ADMIN-US-206 AC#8、AC#9）', () => {
  it('分叉另存保留本机提交与作者；原任务之后从远端头另起分支并快进到另一台设备的版本', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const deviceA = await device();
    await deviceA.prepare(context, await task(space, act, 't'), download);
    const category = await create(deviceA, 'AssetCategory', { name: '共同起点' });
    await sync(deviceA, context, act, '起点');
    const start = space.state.tasks['t'].head;
    const deviceB = await device();
    await deviceB.prepare(context, space.state.tasks['t'], download);
    await update(deviceB, 'AssetCategory', category, { name: '设备乙版本' });
    await sync(deviceB, context, act, '乙');
    await update(deviceA, 'AssetCategory', category, { name: '设备甲版本' });
    await deviceA.commit(context, '甲');
    await expect(upload(deviceA, context, act)).rejects.toThrow('此分支已分叉，请另存为新分支');
    await expect(deviceA.fastForward(context, download)).rejects.toThrow('本机有修改，请先保留或另存为新分支');

    const plan = await deviceA.forkPlan(context);
    expect(plan.expectedHead).toBe(start);
    const forked = await act(admin, { type: 'fork', id: 'f', name: '保留设备甲', taskId: 't', ...plan });
    await deviceA.adoptFork(context, { id: 'f', name: '保留设备甲' }, String(forked['head']));
    await deviceA.adoptFork(context, { id: 'f', name: '保留设备甲' }, String(forked['head']));
    const fork = await deviceA.prepare(contextOf('f'), space.state.tasks['f'], download);
    expect(fork).toMatchObject({ localHead: forked['head'], remoteHead: forked['head'], unpushed: 0 });
    expect(space.store.record(String(forked['head']))).toMatchObject({ authorId: admin.id, parentIds: [start] });
    expect(await rows(deviceA, 'AssetCategory', ['name'])).toEqual([{ id: category, name: '设备甲版本' }]);

    await deviceA.prepare(context, space.state.tasks['t'], download);
    const followed = await deviceA.fastForward(context, download);
    expect(followed).toMatchObject({ localHead: space.state.tasks['t'].head, unpushed: 0, uploads: [] });
    expect(followed.forkArchive).toBeUndefined();
    expect(await rows(deviceA, 'AssetCategory', ['name'])).toEqual([{ id: category, name: '设备乙版本' }]);
  });

  it('另存落地可以重做：新分支已在此设备上时，之后又存的修改接到它的后面、按单个版本的上限拆开，云端已有的版本不重复；原分支随即跟上（ADMIN-US-232 AC#2）', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const tasks = await device();
    await tasks.prepare(context, await task(space, act, 't'), download);
    await create(tasks, 'AssetCategory', { name: '另存走的' });
    await tasks.commit(context, '甲');
    const plan = await tasks.forkPlan(context);
    const forked = await act(admin, { type: 'fork', id: 'f', name: '另存', taskId: 't', ...plan });
    const landing = [context, { id: 'f', name: '另存' }, String(forked['head'])] as const;
    // 确认之前先从云端取回了新分支，再回到原分支接着改
    await tasks.prepare(contextOf('f'), space.state.tasks['f'], download);
    await tasks.prepare(context, space.state.tasks['t'], download);
    const names = ['乙', '丙', '丁'];
    for (const name of names) await create(tasks, 'AssetCategory', { name, description: name.repeat(130) });
    Reflect.set(globalThis, testPointsKey, { 'push-max-changes': 2, 'push-max-bytes': 4096 + 2600 });
    try {
      expect(await tasks.adoptFork(...landing)).toBe(true);
      expect(await tasks.adoptFork(...landing)).toBe(true);
      const followed = await tasks.followForked(context, download);
      expect(followed).toMatchObject({ localHead: space.state.tasks['t'].head, unpushed: 0, saved: 0 });
      expect(followed.forkArchive).toBeUndefined();
      // 修改都带走了：最早保存时间随之清掉，下一次保存从那时算起（ADMIN-US-234）
      expect(tasks.ledger.read(context)?.unpushedSince).toBeUndefined();
      expect(await rows(tasks, 'AssetCategory', ['name'])).toEqual([]);
      const fork = await tasks.prepare(contextOf('f'), space.state.tasks['f'], download);
      expect(fork).toMatchObject({ remoteHead: forked['head'], unpushed: 2, saved: 0 });
      expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual(
        ['另存走的', ...names].sort()
      );
      expect((await tasks.nextUpload(contextOf('f')))!.commits.length).toBeGreaterThan(0);
      // 新分支是从云端打开的，不是原分支的子分支：原分支换了本机分支之后，它照样放弃得了修改
      const discarded = await tasks.discardUnpushed(contextOf('f'));
      expect(discarded).toMatchObject({ localHead: forked['head'], unpushed: 0, saved: 0 });
      expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['另存走的']);
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it('互换两条记录的唯一名称：装得进一个版本时不拆，照样另存得走；另存发出之后才互换的也落得了地（ADMIN-US-232 AC#2）', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const tasks = await device();
    await tasks.prepare(context, await task(space, act, 't'), download);
    const [one, two] = [
      await create(tasks, 'AssetCategory', { name: '甲' }),
      await create(tasks, 'AssetCategory', { name: '乙' })
    ];
    await sync(tasks, context, act, '起点');
    const swap = async (first: string, second: string) => {
      await update(tasks, 'AssetCategory', one, { name: '让一让' });
      await update(tasks, 'AssetCategory', two, { name: second });
      await update(tasks, 'AssetCategory', one, { name: first });
    };
    await swap('乙', '甲');
    await tasks.commit(context, '互换');
    const plan = await tasks.forkPlan(context);
    expect(plan.commits).toHaveLength(1);
    const forked = await act(admin, { type: 'fork', id: 'f', name: '另存', taskId: 't', ...plan });
    await swap('甲', '乙');
    expect(await tasks.adoptFork(context, { id: 'f', name: '另存' }, String(forked['head']))).toBe(true);
    const fork = await tasks.prepare(contextOf('f'), space.state.tasks['f'], download);
    expect(fork).toMatchObject({ unpushed: 1, saved: 0 });
    const names = new Map((await rows(tasks, 'AssetCategory', ['name'])).map(row => [row['id'], row['name']]));
    expect([names.get(one), names.get(two)]).toEqual(['甲', '乙']);
  });

  it('由字节数决定怎么拆时，拆出的每个版本都装得进一个请求（ADMIN-US-232 AC#2）', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const tasks = await device();
    await tasks.prepare(context, await task(space, act, 't'), download);
    const names = Array.from({ length: 12 }, (_, at) => `分类 ${at}`);
    for (const name of names) await create(tasks, 'AssetCategory', { name });
    Reflect.set(globalThis, testPointsKey, { 'push-max-changes': 100, 'push-max-bytes': 4096 + 2600 });
    try {
      await tasks.commit(context, '很长的分支名'.repeat(10));
      const sizes: number[] = [];
      for (let next = await tasks.nextUpload(context); next; next = await tasks.nextUpload(context)) {
        sizes.push(...next.commits.map(commit => commit.units.length));
        const accepted = await act(admin, { ...uploadCommand('t', next.upload, next.commits) });
        await tasks.acknowledge(context, next.upload.operationId, String(accepted['head']), tasks.epoch);
      }
      expect(sizes.length).toBeGreaterThan(1);
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(names.length);
      expect(await tasks.view(context)).toMatchObject({ unpushed: 0, saved: 0 });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it('有一条修改自己就超过单个版本的上限：另存之前就拒绝并写明原因，修改原样留着，改小之后再另存（ADMIN-US-232 AC#2）', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const tasks = await device();
    await tasks.prepare(context, await task(space, act, 't'), download);
    const huge = await create(tasks, 'AssetCategory', { name: '很大的', description: '字'.repeat(2000) });
    Reflect.set(globalThis, testPointsKey, { 'push-max-bytes': 4096 + 10_600 + 2600 });
    try {
      await expect(tasks.commit(context, '另存')).rejects.toMatchObject({
        code: 'limit',
        message: expect.stringContaining('有一条修改超过单次推送的上限')
      });
      expect(await tasks.view(context)).toMatchObject({ saved: 1, unpushed: 0 });
      await update(tasks, 'AssetCategory', huge, { description: '字' });
      expect(await tasks.commit(context, '另存')).toBeDefined();
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it.each([
    ['放弃原分支上的修改（之前放弃过一次）', true],
    ['删掉原分支在此设备上的副本', false]
  ] as const)(
    '另存的回执丢失、新分支已从云端打开并改过，这时%s：新分支上的修改照样放弃得了、另存得走（ADMIN-US-232 AC#2）',
    { timeout: 120_000 },
    async (_name, discarding) => {
      const { space, act, download } = await workspace();
      const [context, fork] = [contextOf('t'), contextOf('f')];
      const tasks = await device();
      await tasks.prepare(context, await task(space, act, 't'), download);
      await create(tasks, 'AssetCategory', { name: '推送过的' });
      await sync(tasks, context, act, '推送过的');
      if (discarding) {
        await create(tasks, 'AssetCategory', { name: '放弃过的' });
        await tasks.discardUnpushed(context);
      }
      await create(tasks, 'AssetCategory', { name: '另存的' });
      await tasks.commit(context, '另存的');
      await act(admin, { type: 'fork', id: 'f', name: '另存', taskId: 't', ...(await tasks.forkPlan(context)) });
      const openFork = () => tasks.prepare(fork, space.state.tasks['f'], download);
      await openFork();
      await create(tasks, 'AssetCategory', { name: '新分支自己的' });
      if (discarding) {
        await tasks.prepare(context, space.state.tasks['t'], download);
        await tasks.discardUnpushed(context);
        await openFork();
      } else await tasks.removeLocal(context);
      expect(await tasks.discardUnpushed(fork)).toMatchObject({ saved: 0, unpushed: 0 });
      expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual([
        '另存的',
        '推送过的'
      ]);
      await create(tasks, 'AssetCategory', { name: '再改一项' });
      await tasks.commit(fork, '再改一项');
      expect((await tasks.forkPlan(fork)).commits).toHaveLength(1);
    }
  );

  it.each([
    ['确认另存、原分支跟上云端', true],
    ['删掉原分支在此设备上的副本', false]
  ] as const)(
    '首次推送与另存的回执都丢失（此设备不知道这条分支推送过）、新分支已从云端打开，之后%s：新分支上的修改照样放弃得了（ADMIN-US-232 AC#2）',
    { timeout: 120_000 },
    async (_name, confirming) => {
      const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
      const { space, act, download } = await workspace();
      const tasks = await device();
      await tasks.enterSpace(scope, download);
      const { context } = await tasks.createLocal(scope, '原分支', 'user');
      await create(tasks, 'AssetCategory', { name: '另存的' });
      await tasks.commit(context, '另存的');
      const { upload, commits } = (await tasks.nextUpload(context))!;
      const { register, operationId, expectedHead } = upload;
      await act(admin, { type: 'upload', register, taskId: context.taskId, operationId, expectedHead, commits });
      const plan = await tasks.forkPlan(context);
      const forked = await act(admin, { type: 'fork', id: 'f', name: '另存', taskId: context.taskId, ...plan });
      expect(tasks.ledger.read(context)).toMatchObject({ registered: false });
      const fork = contextOf('f');
      await tasks.prepare(fork, space.state.tasks['f'], download);
      if (confirming) {
        await tasks.prepare(context, space.state.tasks[context.taskId], download);
        expect(await tasks.adoptFork(context, { id: 'f', name: '另存' }, String(forked['head']))).toBe(true);
        await tasks.followForked(context, download);
        await tasks.prepare(fork, space.state.tasks['f'], download);
      } else await tasks.removeLocal(context);
      await create(tasks, 'AssetCategory', { name: '新分支自己的' });
      expect(await tasks.discardUnpushed(fork)).toMatchObject({ saved: 0, unpushed: 0 });
      expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['另存的']);
    }
  );

  it('不在这条分支上时放弃它（ADMIN-US-254 AC#9）：存成了版本、没推送成功的修改也丢掉，之后再打开这条分支，它们不会回来', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const tasks = await device();
    await tasks.prepare(context, await task(space, act, 't'), download);
    await create(tasks, 'AssetCategory', { name: '推送过的' });
    await sync(tasks, context, act, '推送过的');
    await create(tasks, 'AssetCategory', { name: '放弃的' });
    await tasks.commit(context, '放弃的');
    expect(await tasks.nextUpload(context)).toBeDefined();
    await tasks.createLocal({ userId: admin.id, teamId: 'team', appId: 'assets' }, '别的', 'user');
    await tasks.removeLocal(context);
    expect(tasks.ledger.read(context)).toBeUndefined();
    expect(await tasks.prepare(context, space.state.tasks['t'], download)).toMatchObject({
      saved: 0,
      unpushed: 0,
      uploads: []
    });
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['推送过的']);
  });

  it('放弃本机修改并跟上（ADMIN-US-232 AC#3）：工作树有修改、另有未上传的版本时照样跟上云端分支头；不发命令，修改与版本都丢掉，本机记录不再引用原本机分支', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const deviceA = await device();
    await deviceA.prepare(context, await task(space, act, 't'), download);
    const category = await create(deviceA, 'AssetCategory', { name: '共同起点' });
    await sync(deviceA, context, act, '起点');
    const deviceB = await device();
    await deviceB.prepare(context, space.state.tasks['t'], download);
    await update(deviceB, 'AssetCategory', category, { name: '设备乙版本' });
    await sync(deviceB, context, act, '乙');
    // 设备甲：1 个未上传的版本（另一条记录）加 2 条工作树修改
    await create(deviceA, 'AssetCategory', { name: '甲的版本里' });
    await deviceA.commit(context, '甲');
    await update(deviceA, 'AssetCategory', category, { name: '设备甲改的' });
    await create(deviceA, 'AssetCategory', { name: '甲没存成版本的' });
    const before = (await deviceA.view(context)).branchId;
    const remoteHead = space.state.tasks['t'].head;
    const followed = await deviceA.follow(context, download);
    expect(followed).toMatchObject({ localHead: remoteHead, remoteHead, unpushed: 0, saved: 0, uploads: [] });
    expect(followed.branchId).not.toBe(before);
    expect(await rows(deviceA, 'AssetCategory', ['name'])).toEqual([{ id: category, name: '设备乙版本' }]);
    // 平台不删还有子分支的分支（新分支建在它的历史上）：它留在库里，但本机记录已不引用它
    expect(deviceA.ledger.list(context.userId).map(entry => entry.branchId)).not.toContain(before);
    // 云端这条分支上的版本保留，头不变
    expect(space.state.tasks['t'].head).toBe(remoteHead);
  });

  it('放弃这条分支的全部未推送修改（ADMIN-US-233 权限变化条目）：工作树修改连同未上传的版本一起丢掉，回到云端已确认的头；不下载、不发命令', async () => {
    const { space, act, download } = await workspace();
    const context = contextOf('t');
    const deviceA = await device();
    await deviceA.prepare(context, await task(space, act, 't'), download);
    const category = await create(deviceA, 'AssetCategory', { name: '共同起点' });
    await sync(deviceA, context, act, '起点');
    const remoteHead = space.state.tasks['t'].head;
    await create(deviceA, 'AssetCategory', { name: '甲的版本里' });
    await deviceA.commit(context, '甲');
    await update(deviceA, 'AssetCategory', category, { name: '设备甲改的' });
    const before = (await deviceA.view(context)).branchId;
    const discarded = await deviceA.discardUnpushed(context);
    expect(discarded).toMatchObject({ localHead: remoteHead, remoteHead, unpushed: 0, saved: 0, uploads: [] });
    expect(discarded.branchId).not.toBe(before);
    expect(await rows(deviceA, 'AssetCategory', ['name'])).toEqual([{ id: category, name: '共同起点' }]);
    expect(deviceA.ledger.list(context.userId).map(entry => entry.branchId)).not.toContain(before);
    expect(space.state.tasks['t'].head).toBe(remoteHead);
  });
});

describe('会话锁定', () => {
  it('退出锁定账本里的全部任务并关库；冷启动只解锁验证过且未锁定的任务，授权过期即拒绝', async () => {
    const { space, act, download } = await workspace();
    const directory = await mkdtemp(join(tmpdir(), 'team-tasks-'));
    const tasks = await device(assetEntities, memoryStorage(), directory);
    const context = contextOf('t');
    await tasks.prepare(context, await task(space, act, 't'), download);
    await create(tasks, 'AssetCategory', { name: '保留的草稿' });
    await tasks.logout();
    expect(tasks.database).toBeUndefined();
    expect(() => tasks.assert(context)).toThrow('工作台里的修改已锁定');
    expect(tasks.ledger.list(admin.id).map(entry => entry.locked)).toEqual([true]);
    expect(await tasks.coldRestore(admin.id, Date.now() + 60000, Date.now())).toEqual([]);
    await expect(tasks.coldRestore(admin.id, 1, Date.now())).rejects.toThrow('会话已过期，请联网登录');
    await tasks.login(admin.id);
    const reopened = await tasks.prepare(context, space.state.tasks['t'], download);
    // 重开同一个团队库：退出之前保存的草稿还在任务分支的工作树里
    expect(reopened.saved).toBe(1);
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['保留的草稿']);
    const restored = await tasks.coldRestore(admin.id, Date.now() + 60000, Date.now());
    expect(restored.map(entry => [entry.context.taskId, entry.locked])).toEqual([['t', false]]);
    await tasks.logout();
    await rm(directory, { recursive: true, force: true });
  });

  describe('联网确认早于另一个标签页的锁定（契约 C01 修订第 ⑥ 项，内存团队库）', () => {
    const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
    /** 一个标签页（内存团队库）：已进入空间、停在一条分支上；同一份存储上的另一个账本是同一浏览器的另一个标签页。 */
    async function tab() {
      const database = new MemoryTeamDatabase(scope);
      const storage = memoryStorage();
      const tasks = new TeamTasks(new TaskLedger(storage), async () => database);
      opened.push(tasks);
      await tasks.login(admin.id);
      await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
      const landed = await tasks.locate(scope);
      // 上次联网验证在很久以前：核对得出这次有没有记下验证时间
      tasks.ledger.write(landed.context, current => ({ ...current!, verifiedAt: 1 }));
      return { database, storage, tasks, landed, otherTab: new TaskLedger(storage) };
    }

    it('定位置带着确认用的团队页读取发出之前的锁定戳：读取在途期间另一个标签页锁上了副本，停到的分支仍锁着、验证时间不动；之后再发出的读取照常解锁', async () => {
      const { tasks, landed, otherTab } = await tab();
      const sent = tasks.ledger.lockStamp(admin.id);
      otherTab.lock(admin.id);
      const again = await tasks.locate(scope, { lockStamp: sent });
      expect(again.context).toEqual(landed.context);
      expect(tasks.ledger.read(landed.context)).toMatchObject({ locked: true, verifiedAt: 1 });
      await tasks.locate(scope, { lockStamp: tasks.ledger.lockStamp(admin.id) });
      expect(tasks.ledger.read(landed.context)?.locked).toBe(false);
      expect(tasks.ledger.read(landed.context)!.verifiedAt).toBeGreaterThan(1);
    });

    it('定位置途中另一个标签页锁上了副本：不给锁定戳时按调用这一刻的，这次定位置不撤回那次锁定', async () => {
      const { database, tasks, landed, otherTab } = await tab();
      const gate = Promise.withResolvers<void>();
      const branchIds = database.branchIds.bind(database);
      const reading = vi.spyOn(database, 'branchIds').mockImplementationOnce(async () => {
        await gate.promise;
        return branchIds();
      });
      const locating = tasks.locate(scope);
      await vi.waitFor(() => expect(reading).toHaveBeenCalled());
      otherTab.lock(admin.id);
      gate.resolve();
      expect((await locating).context).toEqual(landed.context);
      expect(tasks.ledger.read(landed.context)).toMatchObject({ locked: true, verifiedAt: 1 });
    });

    it('打开分支（联网验证之后）带着确认用的读取发出之前的锁定戳：期间另一个标签页锁上了副本，打开的分支仍锁着；戳没变时照常解锁', async () => {
      const { tasks, otherTab } = await tab();
      const created = await tasks.createLocal(scope, '盘点', 'user');
      const task = { id: created.context.taskId, name: '盘点', base: created.base, head: created.base };
      const unused = async () => {
        throw new Error('已有的分支不下载');
      };
      await tasks.trunk(scope);
      const sent = tasks.ledger.lockStamp(admin.id);
      otherTab.lock(admin.id);
      expect((await tasks.prepare(created.context, task, unused, sent)).context).toEqual(created.context);
      expect(tasks.ledger.read(created.context)?.locked).toBe(true);
      await tasks.prepare(created.context, task, unused, tasks.ledger.lockStamp(admin.id));
      expect(tasks.ledger.read(created.context)?.locked).toBe(false);
    });

    it('本页的动作（回到「主干」位置）途中另一个标签页锁上了副本：停到的分支不被这次动作解锁', async () => {
      const { database, tasks, landed, otherTab } = await tab();
      await tasks.createLocal(scope, '盘点', 'user');
      const gate = Promise.withResolvers<void>();
      const branchIds = database.branchIds.bind(database);
      const reading = vi.spyOn(database, 'branchIds').mockImplementationOnce(async () => {
        await gate.promise;
        return branchIds();
      });
      const returning = tasks.trunk(scope);
      await vi.waitFor(() => expect(reading).toHaveBeenCalled());
      otherTab.lock(admin.id);
      gate.resolve();
      expect((await returning).context).toEqual(landed.context);
      expect(tasks.ledger.read(landed.context)?.locked).toBe(true);
    });
  });
});

describe('换一套业务实体：协作代码不改即可编辑、同步与合并（ADMIN-US-221 AC#4）', () => {
  it('项目与里程碑：布尔、整数与日期的取值经提交上传、服务端检查通过、合并后另一台设备导入得到同一份数据', async () => {
    const schema = manifestOf(planningEntities);
    expect(writeOrder(schema)).toEqual(['Project', 'Milestone']);
    const { space, act, download } = await workspace(schema, 'planning');
    const context = contextOf('plan', 'planning');
    const tasks = await device(planningEntities);
    await tasks.prepare(context, await task(space, act, 'plan'), download);
    const project = await create(tasks, 'Project', { title: '发布 1.0', active: true });
    await create(tasks, 'Milestone', {
      label: '冻结',
      points: 3,
      due: new Date('2026-12-01T00:00:00.000Z'),
      projectId: project
    });
    await sync(tasks, context, act, '计划');
    await merge(space, act, 'plan');
    const shared = Object.values((await space.records(admin)).records).map(row => row.entity);
    expect(shared.sort()).toEqual(['Milestone', 'Project']);

    const other = await device(planningEntities);
    await other.prepare(contextOf('next', 'planning'), await task(space, act, 'next'), download);
    expect(await rows(other, 'Project', ['title', 'active'])).toEqual([
      { id: project, title: '发布 1.0', active: true }
    ]);
    expect(await rows(other, 'Milestone', ['label', 'points', 'projectId'])).toMatchObject([
      { label: '冻结', points: 3, projectId: project }
    ]);
  });
});

/**
 * 内存团队库上的一台设备（不起 PGlite）：提交重试、上传分批、下发协议违约与失败回滚这些路径要桩来驱动。
 * 任务 `t` 从本机基线起步，远端还没有提交；`download` 是一直交回空页的下发接口。
 */
async function memoryDevice() {
  const database = new MemoryTeamDatabase({ userId: admin.id, teamId: 'team', appId: 'assets' });
  const tasks = new TeamTasks(new TaskLedger(memoryStorage()), async () => database);
  opened.push(tasks);
  await tasks.login(admin.id);
  const base = database.branch().head;
  const remote: RemoteTask = { id: 't', name: 't', base, head: base };
  const download: ExchangeDownload = async () => ({ head: base, more: false, commits: [] });
  return { database, tasks, remote, download, context: contextOf('t') };
}
/** 下发接口读任务分支时失败（网络断开），共享分支照常。 */
const failingTask =
  (download: ExchangeDownload): ExchangeDownload =>
  async (branch, after) => {
    if ('taskId' in branch) throw new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试');
    return download(branch, after);
  };
/** 捕获位对不上时 `commit()` 的结果。 */
const conflicted = {
  ok: false,
  conflict: { kind: 'working_tree_revision', expected: 1, actual: 2, branchId: 'stale' }
} as unknown as Awaited<ReturnType<TeamWorkingTree['commit']>>;
/** 在当前分支记下 `count` 条每条约 9 KB 的未提交插入，凑出体积大的提交（单个字段不超过 10000 个字符）。 */
function bulky(database: MemoryTeamDatabase, count: number) {
  for (let index = 0; index < count; index++) database.edit(`bulk-${uuidv7()}`);
  database.branch().entries = database.branch().entries.map(unit => ({ ...unit, patch: { name: 'x'.repeat(9000) } }));
}

describe('提交重试与上传分批（内存团队库）', () => {
  it('捕获位对不上时重读状态再试，同一次逻辑提交的重试带同一个 operationId；重读后工作树已干净就不提交', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    const commit = vi.spyOn(database.tree, 'commit').mockResolvedValueOnce(conflicted);
    const id = await tasks.commit(context, '一');
    expect(id).toBe(database.branch().head);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(commit.mock.calls[1][1].operationId).toBe(commit.mock.calls[0][1].operationId);
    database.edit('b');
    // 两次尝试之间另一个页面提交了全部改动：重读之后没有可提交的
    commit.mockImplementationOnce(async () => {
      database.branch().entries = [];
      return conflicted;
    });
    expect(await tasks.commit(context, '二')).toBeUndefined();
    expect(database.branch().head).toBe(id);
  });
  it('三次都对不上按草稿已被修改拒绝，工作树原样保留', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    const commit = vi.spyOn(database.tree, 'commit').mockResolvedValue(conflicted);
    await expect(tasks.commit(context, '一')).rejects.toMatchObject({ code: 'stale' });
    expect(commit).toHaveBeenCalledTimes(3);
    expect(database.branch().entries).toHaveLength(1);
  });
  it('一次上传最多 100 个提交，从最早的开始，多出的留到下一批', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    for (let index = 0; index <= commitBatchLimit; index++) {
      database.edit(`r${index}`);
      await tasks.commit(context, `第 ${index} 个`);
    }
    const next = await tasks.nextUpload(context);
    expect(next?.commits).toHaveLength(commitBatchLimit);
    expect(next?.commits[0].parentIds).toEqual([remote.base]);
    expect(next?.upload).toMatchObject({ expectedHead: remote.base, head: next?.commits.at(-1)?.commitId });
  });
  it('只在工作树里的记录数只在推送待确认时记下：没有待确认的上传不记，确认上传之后清除（ADMIN-US-272 AC#4）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    tasks.record({ context, unpushed: 1, saved: 1 });
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 1 });
    expect(tasks.ledger.read(context)?.unpushedSaved).toBeUndefined();
    database.edit('a');
    await tasks.commit(context, '一');
    const next = await tasks.nextUpload(context);
    tasks.record({ context, unpushed: 2, saved: 1 });
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 2, unpushedSaved: 1 });
    // 不给这个数时沿用推送待确认期间记下的
    tasks.record({ context, unpushed: 2 });
    expect(tasks.ledger.read(context)?.unpushedSaved).toBe(1);
    await tasks.acknowledge(context, next!.upload.operationId, next!.upload.head, tasks.epoch);
    expect(tasks.ledger.read(context)?.unpushedSaved).toBeUndefined();
  });
  it('离开分支时按库里此刻的修改记：没传完的版本与工作树里的合在一起、一条记录算一项，另记下只在工作树里的；上次记错的数随之改对（ADMIN-US-234）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    database.edit('b');
    await tasks.commit(context, '一');
    await tasks.nextUpload(context);
    database.edit('b');
    database.edit('c');
    tasks.record({ context, unpushed: 9, saved: 9 });
    await tasks.trunk(context);
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 3, unpushedSaved: 2 });
    // 停在「主干」位置上再切走：原分支的数不动，未命名的工作分支没有修改
    await tasks.resume(context);
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 3, unpushedSaved: 2 });
  });
  it('没推送的版本分几批传、第一批还没确认时离开：另记下的是不在这一批里的条数，后面几个版本里的也算（ADMIN-US-272 AC#4）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    for (let index = 0; index <= commitBatchLimit; index++) {
      database.edit(`r${index}`);
      await tasks.commit(context, `第 ${index} 个`);
    }
    await tasks.nextUpload(context);
    await tasks.trunk(context);
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: commitBatchLimit + 1, unpushedSaved: 1 });
  });
  it.each([
    ['字段', 'x'.repeat(10_001), '说明', /的「name」有 10001 个字符，最多 10000 个/],
    ['说明', '短', 'x'.repeat(10_001), /版本说明有 10001 个字符，最多 10000 个/]
  ])(
    '%s超过服务端收的长度：推送与另存都在存版本之前拒绝，修改原样留在工作树里（ADMIN-US-229 AC#7）',
    async (_what, name, message, reason) => {
      const { database, tasks, remote, download, context } = await memoryDevice();
      await tasks.prepare(context, remote, download);
      database.edit('a');
      Object.assign(database.branch().entries[0]!, { patch: { name } });
      const refused = { code: 'limit', message: expect.stringMatching(reason) };
      const captured = await database.tree.status();
      await expect(tasks.commitConfirmed(context, message, captured)).rejects.toMatchObject(refused);
      await expect(tasks.commit(context, message)).rejects.toMatchObject(refused);
      expect(database.branch()).toMatchObject({ head: remote.base, entries: [{ entityId: 'a' }] });
    }
  );
  it('另一个标签页已切到别的分支：存版本交回 stale、也没有要放回的，不在别的分支上核对、不抛错（ADMIN-US-229、ADMIN-US-250）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    const captured = await database.tree.status();
    const { userId, teamId, appId } = context;
    await tasks.createLocal({ userId, teamId, appId }, '别的', 'user');
    const exporting = vi.spyOn(database.tree, 'exportCommits');
    expect(await tasks.commitConfirmed(context, '说明', captured)).toEqual({ kind: 'stale' });
    expect(await tasks.reopenRefused(context, async () => assetSchema)).toEqual({ kind: 'none' });
    expect(exporting).not.toHaveBeenCalled();
  });
  it('已存成的版本服务端不收：取下一批时照样拒绝，但不记成待确认的上传（ADMIN-US-229）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    Object.assign(database.branch().entries[0]!, { patch: { name: 'x'.repeat(10_001) } });
    await commitAnyway(tasks, '旧版本存下的');
    await expect(tasks.nextUpload(context)).rejects.toMatchObject({ code: 'limit' });
    expect(tasks.ledger.read(context)?.uploads).toEqual([]);
  });
  it('放回推不上去的版本只在确有这样的版本时做：都合格时不动；前一批还没确认、它自己合格时先不动；已另存出去的不动（ADMIN-US-229）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    const { branchId } = tasks.ledger.read(context)!;
    database.edit('a');
    await tasks.commit(context, '一');
    expect(await tasks.reopenRefused(context, async () => assetSchema)).toEqual({ kind: 'none' });
    await tasks.nextUpload(context);
    database.edit('b');
    Object.assign(database.branch().entries[0]!, { patch: { name: 'x'.repeat(10_001) } });
    await commitAnyway(tasks, '二');
    expect(await tasks.reopenRefused(context, async () => assetSchema)).toEqual({ kind: 'none' });
    const [upload] = tasks.ledger.read(context)!.uploads;
    await tasks.acknowledge(context, upload!.operationId, upload!.head, tasks.epoch);
    tasks.ledger.write(context, entry => ({ ...entry!, forkArchive: { taskId: 'fork', head: 'x' } }));
    expect(await tasks.reopenRefused(context, async () => assetSchema)).toEqual({ kind: 'none' });
    expect(tasks.ledger.read(context)).toMatchObject({ branchId });
  });
  it('放回推不上去的版本时撞上几个字段合起来唯一的约束：写明是哪几个字段，回到原分支、本机记录不变（ADMIN-US-229 AC#7）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    const change = { operation: 'insert', entity: 'AssetCategory', id: 'c1' } as const;
    const fields = { name: '办公', description: 'x'.repeat(10_001) };
    await database.writeChanges([{ ...change, fields }], writeOrder(assetSchema));
    await commitAnyway(tasks, '旧版本存下的');
    await tasks.view(context);
    const before = tasks.ledger.read(context)!;
    vi.spyOn(database, 'writeChanges').mockRejectedValueOnce(
      new AiaoRxUniqueViolationError('assets', 'Asset', 'name', new Error('duplicate key'), ['name', 'categoryId'])
    );
    await expect(tasks.reopenRefused(context, async () => assetSchema)).rejects.toMatchObject({
      code: 'limit',
      message: expect.stringContaining('「Asset」的「名称、分类」与另一条记录重复')
    });
    expect(await database.currentBranch()).toBe(before.branchId);
    expect(tasks.ledger.read(context)).toMatchObject({ branchId: before.branchId, uploads: [] });
  });
  it.each([
    ['只在工作树里', ['a'], [], 1],
    ['已存成版本、还没上传：至少 1 项', [], ['a', 'b'], 1],
    ['版本与工作树里都有：至少是工作树里的', ['b', 'c'], ['a', 'b'], 2]
  ] as const)(
    '自动清理已在别处删除的分支：本机记录写着 0、库里还有没推送的修改（旧版本漏记的，%s）时不删，记下条数，不切过去数——切换会让开着的表单存不进去；用户点的删除照删（ADMIN-US-253 AC#17、ADMIN-US-234）',
    async (_where, saved, stored, unpushed) => {
      const { database, tasks, remote, download, context } = await memoryDevice();
      await tasks.prepare(context, remote, download);
      const { branchId } = tasks.ledger.read(context)!;
      stored.forEach(id => database.edit(id));
      await tasks.commit(context, '旧应用另存时存下的');
      saved.forEach(id => database.edit(id));
      await tasks.trunk(context);
      tasks.record({ context, unpushed: 0 });
      const switched = vi.spyOn(database, 'switchBranch');
      expect(await tasks.removeLocal(context, { unattended: true })).toBe(false);
      expect(switched).not.toHaveBeenCalled();
      expect(tasks.ledger.read(context)).toMatchObject({ unpushed, unpushedSince: expect.any(Number) });
      expect(await database.branchIds()).toContain(branchId);
      expect(await tasks.removeLocal(context)).toBe(true);
      expect(tasks.ledger.read(context)).toBeUndefined();
    }
  );
  it('自动清理已在别处删除的分支：它自己的版本图损坏、切不过去，还有修改时照样留着并记下条数，退出账号会列出它（ADMIN-US-253 AC#17、ADMIN-US-236）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    const { branchId } = tasks.ledger.read(context)!;
    database.edit('a');
    await tasks.trunk(context);
    tasks.record({ context, unpushed: 0 });
    database.corrupt(branchId);
    expect(await tasks.removeLocal(context, { unattended: true })).toBe(false);
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 1 });
    expect(await database.branchIds()).toContain(branchId);
  });
  it('自动清理已在别处删除的分支：修改都已另存出去、之后没有再改的照删，不切过去数（ADMIN-US-253 AC#17）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    const head = (await tasks.commit(context, '另存'))!;
    await tasks.adoptFork(context, { id: 'forked', name: '另存出的' }, head);
    await tasks.trunk(context);
    tasks.record({ context, unpushed: 0 });
    const switched = vi.spyOn(database, 'switchBranch');
    await tasks.removeLocal(context, { unattended: true });
    expect(tasks.ledger.read(context)).toBeUndefined();
    expect(switched).not.toHaveBeenCalled();
  });
  it('关库时另一个标签页正好切走：两次读库读到的不是同一条分支，不拿那边的数改这条的本机记录（ADMIN-US-234、ADMIN-US-250）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    const { branchId } = tasks.ledger.read(context)!;
    database.edit('a');
    tasks.record({ context, unpushed: 1 });
    const read = database.currentBranch.bind(database);
    vi.spyOn(database, 'currentBranch').mockImplementationOnce(async () => {
      const position = await read();
      await database.switchBranch('main');
      return position;
    });
    await tasks.detach();
    expect(branchId).not.toBe('main');
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 1 });
  });
  it('自动清理已在别处删除的分支：已放弃的照删（ADMIN-US-253 AC#17、ADMIN-US-235）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    const { branchId } = tasks.ledger.read(context)!;
    database.edit('a');
    await tasks.trunk(context);
    tasks.ledger.write(context, entry => ({ ...entry!, mergedMove: { state: 'discarded' } }));
    await tasks.removeLocal(context, { unattended: true });
    expect(tasks.ledger.read(context)).toBeUndefined();
    expect(await database.branchIds()).not.toContain(branchId);
  });
  it('版本图损坏的分支照样离得开：没传完的版本读不出来，先前记下的与工作树里的取多的那个；别的读库错误照常抛出、停在原分支上（ADMIN-US-234、ADMIN-US-236）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    const { branchId } = tasks.ledger.read(context)!;
    vi.spyOn(database.tree, 'diff').mockRejectedValueOnce(new Error('disk I/O error'));
    await expect(tasks.trunk(context)).rejects.toThrow('disk I/O error');
    expect(await database.currentBranch()).toBe(branchId);
    database.corrupt(branchId);
    await tasks.trunk(context);
    expect(await database.currentBranch()).not.toBe(branchId);
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 1 });
  });
  it('版本图损坏、先前记下的比工作树里的多：离开时不减少', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('a');
    tasks.record({ context, unpushed: 5 });
    database.corrupt(tasks.ledger.read(context)!.branchId);
    await tasks.trunk(context);
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 5 });
  });
  it('确切的条数照记 0：推送回执之后（待确认上传已出队）内核重算出 0，↑N 与最早保存时间随之归零', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    tasks.record({ context, unpushed: 2 });
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 2 });
    expect(tasks.ledger.read(context)?.unpushedSince).toEqual(expect.any(Number));
    database.edit('a');
    await tasks.commit(context, '一');
    const next = await tasks.nextUpload(context);
    await tasks.acknowledge(context, next!.upload.operationId, next!.upload.head, tasks.epoch);
    expect(tasks.ledger.read(context)).toMatchObject({ uploads: [] });
    // 回执之后重算出 0：没有待确认上传，也要归零
    tasks.record({ context, unpushed: 0 });
    expect(tasks.ledger.read(context)).toMatchObject({ unpushed: 0 });
    expect(tasks.ledger.read(context)?.unpushedSince).toBeUndefined();
  });
  it('确切的条数在本机记录里没有这条分支时什么都不做', async () => {
    const { tasks, context } = await memoryDevice();
    tasks.record({ context, unpushed: 3 });
    expect(tasks.ledger.read(context)).toBeUndefined();
  });
  it('一次上传的请求不超过 4 MiB：按字节截断到放得下的提交，单个提交就放不下时明确拒绝', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    bulky(database, 300);
    const first = await tasks.commit(context, '大一');
    bulky(database, 300);
    await tasks.commit(context, '大二');
    const next = await tasks.nextUpload(context);
    expect(next?.commits.map(commit => commit.commitId)).toEqual([first]);

    const other = await memoryDevice();
    await other.tasks.prepare(other.context, other.remote, other.download);
    bulky(other.database, 480);
    await other.tasks.commit(other.context, '太大');
    await expect(other.tasks.nextUpload(other.context)).rejects.toMatchObject({
      code: 'limit',
      message: '请求不能超过 4 MiB'
    });
  });
});

describe('下发违约与失败回滚：不留孤儿分支，账本与库保持一致（内存团队库）', () => {
  it('下发接口说还有更多却交回空页或同一页时按响应格式不正确拒绝，不抛裸异常也不无限重读', async () => {
    const { tasks, remote, context } = await memoryDevice();
    const empty: ExchangeDownload = async () => ({ head: remote.base, more: true, commits: [] });
    const protocol = { code: 'invalid', message: '协作服务尚未配置或响应格式不正确' };
    await expect(tasks.prepare(context, remote, empty)).rejects.toMatchObject(protocol);
    const record = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: remote.base, authorId: admin.id, message: '远端', changes: [] })
    );
    let calls = 0;
    const repeating: ExchangeDownload = async () => {
      calls++;
      if (calls > 5) throw new Error('同一页被反复读取');
      return { head: record.commitId, more: true, commits: [record] };
    };
    await expect(tasks.prepare(context, remote, repeating)).rejects.toMatchObject(protocol);
    expect(calls).toBe(2);
  });
  it('首次打开时任务分支下发失败或被取消：切回共享分支、删掉刚建的分支，账本里没有它；之后照常打开', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await expect(tasks.prepare(context, remote, failingTask(download))).rejects.toMatchObject({ code: 'unavailable' });
    expect([...database.branches.keys()]).toEqual(['main']);
    expect(database.active).toBe('main');
    expect(tasks.ledger.read(context)).toBeUndefined();
    const cancelling: ExchangeDownload = async (branch, after) => {
      if ('taskId' in branch) void tasks.logout();
      return download(branch, after);
    };
    await expect(tasks.prepare(context, remote, cancelling)).rejects.toMatchObject({ code: 'cancelled' });
    expect([...database.branches.keys()]).toEqual(['main']);
    expect(tasks.ledger.read(context)).toBeUndefined();
    await tasks.login(admin.id);
    const view = await tasks.prepare(context, remote, download);
    expect([...database.branches.keys()]).toEqual(['main', view.branchId]);
  });
  it('切到此设备已有的分支走到注入点「switch-branch」：注入抛错模拟平台拒绝切换，位置与本机记录不变，撤去注入后再切成功（ADMIN-US-249 AC#15 的注入）', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    const view = await tasks.prepare(context, remote, download);
    await database.switchBranch('main');
    const before = tasks.ledger.read(context);
    const reached: string[] = [];
    Reflect.set(globalThis, testPointsKey, {
      'switch-branch': () => {
        reached.push(database.active);
        throw new Error('平台拒绝切换');
      }
    });
    try {
      await expect(tasks.prepare(context, remote, download)).rejects.toThrow('平台拒绝切换');
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    expect(reached).toEqual(['main']);
    expect(database.active).toBe('main');
    expect(tasks.ledger.read(context)).toEqual(before);
    expect((await tasks.prepare(context, remote, download)).branchId).toBe(view.branchId);
    expect(database.active).toBe(view.branchId);
  });
  it('另存之后跟随远端时新分支下发失败：切回原分支、删掉新分支，之后照常读状态，联网后照常跟随', async () => {
    const { database, tasks, remote, download, context } = await memoryDevice();
    await tasks.prepare(context, remote, download);
    database.edit('kept');
    const head = await tasks.commit(context, '本机');
    await tasks.adoptFork(context, { id: 'f', name: '另存' }, head!);
    const original = tasks.ledger.read(context)!.branchId;
    const branches = [...database.branches.keys()];
    await expect(tasks.fastForward(context, failingTask(download))).rejects.toMatchObject({ code: 'unavailable' });
    expect([...database.branches.keys()]).toEqual(branches);
    expect(database.active).toBe(original);
    expect(await tasks.view(context)).toMatchObject({ branchId: original, localHead: head, forkArchive: { head } });
    const followed = await tasks.fastForward(context, download);
    expect(followed).toMatchObject({ localHead: remote.base, remoteHead: remote.base, unpushed: 0 });
    expect(followed.branchId).not.toBe(original);
    expect(followed.forkArchive).toBeUndefined();
  });
});

describe('进入空间即开库（ADMIN-US-237）', () => {
  it('此设备首次进入时把主干载入本机主干镜像并记下已载入；再进入不再下载；中途失败不记，下次进入按首次处理', async () => {
    const { download } = await workspace();
    const storage = memoryStorage();
    const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
    const failing = await device(assetEntities, storage);
    const broken: ExchangeDownload = vi.fn(async () => {
      throw new CollaborationError('unavailable', '服务暂时不可用，请稍后按原请求重试');
    });
    await expect(failing.enterSpace(scope, broken)).rejects.toMatchObject({ code: 'unavailable' });
    expect(failing.ledger.spaceLoaded(scope)).toBe(false);
    await failing.logout();

    const first = await device(assetEntities, storage);
    const counted = vi.fn(download);
    await expect(first.enterSpace(scope, counted)).resolves.toEqual({ firstLoad: true });
    expect(counted).toHaveBeenCalled();
    expect(first.ledger.spaceLoaded(scope)).toBe(true);
    expect(await first.database!.currentBranch()).toBe('main');
    counted.mockClear();
    await expect(first.enterSpace(scope, counted)).resolves.toEqual({ firstLoad: false });
    expect(counted).not.toHaveBeenCalled();
  });
  it('两个标签页同时进入从未载入过的空间：首次载入只做一次，另一页排队等它；两页停在同一个位置，本机只有一条工作分支（ADMIN-US-250 AC#14）', async () => {
    const { download } = await workspace();
    const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
    const storage = memoryStorage();
    const shared = new MemoryTeamDatabase(scope);
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab = async (id: string) => {
      const tasks = new TeamTasks(
        new TaskLedger(storage),
        async () => {
          shared.closed = false;
          return shared;
        },
        space => new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), id, locks, hub.open())
      );
      opened.push(tasks);
      await tasks.login(admin.id);
      return tasks;
    };
    const [a, b] = [await tab('a'), await tab('b')];
    const { promise: landed, resolve: land } = Promise.withResolvers<void>();
    const counted = vi.fn<ExchangeDownload>(async (branch, after) => {
      await landed;
      return download(branch, after);
    });
    const first = a.enterSpace(scope, counted);
    const second = b.enterSpace(scope, counted);
    await vi.waitFor(() => expect(counted).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(counted).toHaveBeenCalledTimes(1);
    land();
    await expect(first).resolves.toEqual({ firstLoad: true });
    await expect(second).resolves.toEqual({ firstLoad: false });
    expect(counted).toHaveBeenCalledTimes(1);
    const [left, right] = await Promise.all([a.locate(scope), b.locate(scope)]);
    expect(right.branchId).toBe(left.branchId);
    expect(a.ledger.list(admin.id).filter(entry => entry.nameSource === 'unnamed')).toHaveLength(1);
  });
});

describe('首次载入过程保留当前分支（ADMIN-US-239）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  const parked = 'task/jia/0001';
  /** 当前分支有本机修改的库（内存桩）：主干镜像还没载入，分支上有 2 条已保存未同步的修改。 */
  async function parkedDatabase(): Promise<MemoryTeamDatabase> {
    const database = new MemoryTeamDatabase(scope);
    await database.tree.createBranchFromCommit(parked, database.branch().head);
    await database.switchBranch(parked);
    database.edit();
    database.edit();
    return database;
  }
  /** 一个标签页：这份本机记录与这个本机库（关掉页面再打开拿到的还是它们）。 */
  async function tab(storage: ReturnType<typeof memoryStorage>, database: MemoryTeamDatabase): Promise<TeamTasks> {
    const tasks = new TeamTasks(new TaskLedger(storage), async () => {
      database.closed = false;
      return database;
    });
    await tasks.login(admin.id);
    return tasks;
  }

  it('载入途中本机记录里记着载入前的分支；中途失败或正常载完都切回它并清掉标记，之后定位置停在它上面、修改都在', async () => {
    const { download } = await workspace();
    const storage = memoryStorage();
    const database = await parkedDatabase();
    const tasks = await tab(storage, database);
    opened.push(tasks);
    const during: unknown[] = [];
    const watched =
      (broken: boolean): ExchangeDownload =>
      async (branch, after) => {
        during.push([database.active, tasks.ledger.loadOrigin(scope)]);
        if (broken) throw new CollaborationError('network', '网络已断开');
        return download(branch, after);
      };
    await expect(tasks.enterSpace(scope, watched(true))).rejects.toMatchObject({ code: 'network' });
    expect(database.active).toBe(parked);
    expect(tasks.ledger.loadOrigin(scope)).toBeNull();
    await expect(tasks.enterSpace(scope, watched(false))).resolves.toEqual({ firstLoad: true });
    expect(during).toEqual([
      ['main', parked],
      ['main', parked]
    ]);
    expect(database.active).toBe(parked);
    expect(tasks.ledger.loadOrigin(scope)).toBeNull();
    expect(tasks.ledger.spaceLoaded(scope)).toBe(true);
    expect(await tasks.locate(scope)).toMatchObject({ branchId: parked, saved: 2 });
  });

  it('载入途中标签页被关（切回之前就停住）：库停在主干镜像上、标记还在；再进入续完载入之后切回载入前的分支并清掉标记，定位置回到它、修改都在', async () => {
    const { download } = await workspace();
    const storage = memoryStorage();
    const database = await parkedDatabase();
    const closing = await tab(storage, database);
    // 导入第一页时停住、不再返回：像页面在载入途中被关掉，载入结束时切回原分支的收尾不会执行
    const { promise: reached, resolve: reach } = Promise.withResolvers<void>();
    vi.spyOn(database.tree, 'importCommits').mockImplementationOnce(() => {
      reach();
      return new Promise(() => undefined);
    });
    void closing.enterSpace(scope, download);
    await reached;
    expect(database.active).toBe('main');
    expect(closing.ledger.loadOrigin(scope)).toBe(parked);
    closing.dispose();

    const again = await tab(storage, database);
    opened.push(again);
    await expect(again.enterSpace(scope, download)).resolves.toEqual({ firstLoad: true });
    expect(database.active).toBe(parked);
    expect(again.ledger.loadOrigin(scope)).toBeNull();
    expect(again.ledger.spaceLoaded(scope)).toBe(true);
    expect(await again.locate(scope)).toMatchObject({ branchId: parked, saved: 2 });
    expect(again.ledger.list(admin.id).map(entry => entry.branchId)).toEqual([parked]);
  });

  it('记着的载入前分支已不在库里、或库已不在主干镜像上：按库里当前的分支载入，载完切回它，标记清除', async () => {
    const { download } = await workspace();
    const gone = new MemoryTeamDatabase(scope);
    const first = await tab(memoryStorage(), gone);
    opened.push(first);
    first.ledger.setLoadOrigin(scope, 'task/gone/0001');
    await expect(first.enterSpace(scope, download)).resolves.toEqual({ firstLoad: true });
    expect(gone.active).toBe('main');
    expect(first.ledger.loadOrigin(scope)).toBeNull();
    expect(await first.locate(scope)).toMatchObject({ nameSource: 'unnamed', saved: 0 });

    const moved = await parkedDatabase();
    await moved.tree.createBranchFromCommit('task/yi/0002', moved.branch().head);
    const second = await tab(memoryStorage(), moved);
    opened.push(second);
    second.ledger.setLoadOrigin(scope, 'task/yi/0002');
    await expect(second.enterSpace(scope, download)).resolves.toEqual({ firstLoad: true });
    expect(moved.active).toBe(parked);
    expect(second.ledger.loadOrigin(scope)).toBeNull();
  });
});

describe('首次载入的进度与续传（ADMIN-US-239 步骤一）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 服务端主干上合并两条分支：主干有根与两个压缩合并版本，共 3 个版本。 */
  async function threeVersions() {
    const { space, act } = await workspace();
    const author = await device();
    for (const id of ['a', 'b']) {
      const remote = await task(space, act, id);
      const context = contextOf(id);
      await author.prepare(context, remote, memoryDownload(space));
      await create(author, 'AssetCategory', { name: id });
      await sync(author, context, act, id);
      await merge(space, act, id);
    }
    await author.logout();
    return space;
  }

  it('逐页报告已载入与总数（总数 = 已载入 + 服务端给出的剩余版本数），进度记进本机记录；载完记下已完成、不再有进度', async () => {
    const space = await threeVersions();
    const tasks = await device();
    const seen: unknown[] = [];
    await expect(tasks.enterSpace(scope, memoryDownload(space, 1), progress => seen.push(progress))).resolves.toEqual({
      firstLoad: true
    });
    expect(seen).toEqual([
      { loaded: 0, total: null },
      { loaded: 1, total: 3 },
      { loaded: 2, total: 3 },
      { loaded: 3, total: 3 }
    ]);
    expect(tasks.ledger.spaceLoaded(scope)).toBe(true);
    expect(tasks.ledger.spaceLoadProgress(scope)).toBeNull();
    expect(tasks.ledger.mainHead(scope)).toBe(space.state.head);
  });

  it('中途失败之后重新进入（关闭页面再打开）：进度从已载入的数量继续，已载入的版本不再下载；服务端不给剩余数时总数未知', async () => {
    const space = await threeVersions();
    const storage = memoryStorage();
    const download = memoryDownload(space, 1);
    let calls = 0;
    const flaky: ExchangeDownload = async (branch, after) => {
      if (++calls === 2) throw new CollaborationError('network', '网络已断开');
      return download(branch, after);
    };
    // 同一个本机库目录：关闭页面再打开时库还在
    const directory = await mkdtemp(join(tmpdir(), 'first-load-'));
    const factory = pgliteTeamFactory(assetEntities, directory);
    const first = await device(assetEntities, storage, directory, factory);
    await expect(first.enterSpace(scope, flaky)).rejects.toMatchObject({ code: 'network' });
    expect(first.ledger.spaceLoaded(scope)).toBe(false);
    expect(first.ledger.spaceLoadProgress(scope)).toEqual({ loaded: 1, total: 3 });
    await first.logout();
    const again = await device(assetEntities, storage, directory, factory);
    const asked: (string | null)[] = [];
    const seen: unknown[] = [];
    // 上一版服务端没有剩余数：总数未知，只报已载入的版本数
    const legacy: ExchangeDownload = async (branch, after) => {
      asked.push(after);
      const page = await download(branch, after);
      return { head: page.head, more: page.more, commits: page.commits };
    };
    await again.enterSpace(scope, legacy, progress => seen.push(progress));
    // 已载入的根不再下载：从它之后接着读
    expect(asked[0]).toBe(space.state.root);
    expect(seen).toEqual([
      { loaded: 1, total: null },
      { loaded: 2, total: null },
      { loaded: 3, total: null }
    ]);
    expect(again.ledger.spaceLoaded(scope)).toBe(true);
    await again.logout();
    await rm(directory, { recursive: true, force: true });
  });

  it('测试注入点 first-load-page 在读到一页之后、导入之前（AC#11 注入本机写入失败）：它抛错时这一页不导入，进度停在上一页', async () => {
    const space = await threeVersions();
    const tasks = await device();
    let pages = 0;
    vi.stubGlobal(testPointsKey, {
      'first-load-page': () => {
        if (++pages === 2) throw new DOMException('存储空间不足', 'QuotaExceededError');
      }
    });
    await expect(tasks.enterSpace(scope, memoryDownload(space, 1))).rejects.toMatchObject({
      name: 'QuotaExceededError'
    });
    expect(tasks.ledger.spaceLoadProgress(scope)).toEqual({ loaded: 1, total: 3 });
    vi.unstubAllGlobals();
    await expect(tasks.enterSpace(scope, memoryDownload(space, 1))).resolves.toEqual({ firstLoad: true });
    expect(tasks.ledger.mainHead(scope)).toBe(space.state.head);
  });

  it('另一个标签页正在载入时排队、不另起下载；它载到一半中断后本页拿到锁也不自己续传，按已暂停报出（network），点重试（resume）才续传', async () => {
    const space = await threeVersions();
    const storage = memoryStorage();
    const shared = new MemoryTeamDatabase(scope);
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tab = async (id: string) => {
      const tasks = new TeamTasks(
        new TaskLedger(storage),
        async () => {
          shared.closed = false;
          return shared;
        },
        space => new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), id, locks, hub.open())
      );
      opened.push(tasks);
      await tasks.login(admin.id);
      return tasks;
    };
    const [a, b] = [await tab('a'), await tab('b')];
    const download = memoryDownload(space, 1);
    const { promise: cut, resolve: cutNow } = Promise.withResolvers<void>();
    let calls = 0;
    const dropping: ExchangeDownload = async (branch, after) => {
      if (++calls === 2) {
        await cut;
        throw new CollaborationError('network', '网络已断开');
      }
      return download(branch, after);
    };
    const first = a.enterSpace(scope, dropping);
    await vi.waitFor(() => expect(calls).toBe(2));
    const waiting = vi.fn<ExchangeDownload>(download);
    const second = b.enterSpace(scope, waiting);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(waiting).not.toHaveBeenCalled();
    cutNow();
    await expect(first).rejects.toMatchObject({ code: 'network' });
    await expect(second).rejects.toMatchObject({ code: 'network' });
    expect(waiting).not.toHaveBeenCalled();
    expect(b.ledger.spaceLoadProgress(scope)).toEqual({ loaded: 1, total: 3 });
    await expect(b.enterSpace(scope, waiting, undefined, { resume: true })).resolves.toEqual({ firstLoad: true });
    expect(b.ledger.spaceLoaded(scope)).toBe(true);
  });
});

describe('下载从哪里接着读（ADMIN-US-290 阶段 E2：平台的提交交换只收一个已知提交）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 记下每次下载送出的分支与已知提交，照常交回内存服务端的页。 */
  function watched(space: WorkspaceReads, pageSize?: number) {
    const asked: unknown[] = [];
    const inner = memoryDownload(space, pageSize);
    const download: ExchangeDownload = (branch, after) => {
      asked.push(['taskId' in branch ? branch.taskId : branch.branch, after]);
      return inner(branch, after);
    };
    return { asked, download };
  }
  /** 同事新建一条分支、存一个版本并推送，`landed` 时再合并进主干；返回分支头与主干头。 */
  async function colleague(space: WorkspaceReads, act: ReturnType<typeof memoryCommand>, id: string, landed = true) {
    const author = await device();
    await author.prepare(contextOf(id), await task(space, act, id), memoryDownload(space));
    await create(author, 'AssetCategory', { name: id });
    await sync(author, contextOf(id), act, id);
    if (landed) await merge(space, act, id);
    return { source: space.state.tasks[id].head, head: space.state.head };
  }

  it('首次载入从头开始（null），逐页以上一页最后一个版本接着读；之后主干从本机主干头、任务分支从云端已确认的头接着读', async () => {
    const { space, act } = await workspace();
    const root = space.state.root;
    const first = (await colleague(space, act, 'a')).head;
    const second = (await colleague(space, act, 'b')).head;
    const tasks = await device();
    const loading = watched(space, 1);
    await tasks.enterSpace(scope, loading.download);
    expect(loading.asked).toEqual([
      ['shared', null],
      ['shared', root],
      ['shared', first]
    ]);
    await tasks.locate(scope);

    // 首次打开云端已有版本的分支：主干从本机主干头、分支从它的起点（已在本机）接着读
    const pushed = await colleague(space, act, 't', false);
    const opening = watched(space);
    await tasks.prepare(contextOf('t'), space.state.tasks['t'], opening.download);
    expect(opening.asked).toEqual([
      ['shared', second],
      ['t', second]
    ]);
    expect(tasks.ledger.read(contextOf('t'))?.remoteHead).toBe(pushed.source);

    // 同事又推送了一个版本：从本机记下的云端已确认的头接着读
    const author = await device();
    await author.prepare(contextOf('t'), space.state.tasks['t'], memoryDownload(space));
    await create(author, 'AssetCategory', { name: '同事的' });
    await sync(author, contextOf('t'), act, '同事的');
    const following = watched(space);
    await tasks.fastForward(contextOf('t'), following.download);
    expect(following.asked).toEqual([['t', pushed.source]]);
    expect(tasks.ledger.read(contextOf('t'))?.remoteHead).toBe(space.state.tasks['t'].head);

    // 拉取：主干从本机主干头接着读，几页都落地
    const third = (await colleague(space, act, 'c')).head;
    const fourth = (await colleague(space, act, 'd')).head;
    const pulling = watched(space, 1);
    const pulled = await tasks.pullMain(contextOf('t'), pulling.download);
    expect(pulling.asked).toEqual([
      ['shared', second],
      ['shared', third]
    ]);
    expect(pulled.summary.versions.map(version => version.id)).toEqual([fourth, third]);
    expect(tasks.ledger.mainHead(scope)).toBe(fourth);
  });

  it('主干还没有任何合并：已载入过空间的设备从主干的根接着读，不从头再下载', async () => {
    const { space, act } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, memoryDownload(space));
    const { asked, download } = watched(space);
    await tasks.prepare(contextOf('t'), await task(space, act, 't'), download);
    expect(asked).toEqual([
      ['shared', space.state.root],
      ['t', space.state.root]
    ]);
  });

  it('主干的页带的压缩合并进拉取摘要：各页的压缩合并版本带着合并预览标识，不看位置也认得出是「合并：〈标题〉」（ADMIN-US-275）', async () => {
    const { space, act } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, memoryDownload(space));
    const position = await tasks.locate(scope);
    await colleague(space, act, 'a');
    await colleague(space, act, 'b');
    const { summary } = await tasks.pullMain(position.context, memoryDownload(space, 1));
    expect(summary.versions.map(version => version.candidateId)).toEqual(
      ['b-pr', 'a-pr'].map(id => space.state.prs[id].candidateId)
    );
    expect(summary.versions.map(version => version.kind)).toEqual(['normal', 'normal']);
    expect(summary.versions.map(version => versionLabel(version, []).text)).toEqual(['合并：b', '合并：a']);
  });

  it('本机主干头不在云端主干的第一父链上：按本机副本需要重新载入拒绝，只问一次、不改从头下载，本机主干头与位置都不变', async () => {
    const { space } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, memoryDownload(space));
    const position = await tasks.locate(scope);
    const root = space.state.root;
    // 云端换成了另一份历史（主干是重建的）：本机的主干头它不认识
    const { asked, download } = watched((await workspace()).space);
    await expect(tasks.pullMain(position.context, download)).rejects.toMatchObject({
      code: 'local-copy',
      message: '本机副本与云端对不上，需要重新载入',
      details: { subkind: 'reload', cause: 'ancestry', commitId: root }
    });
    expect(asked).toEqual([['shared', root]]);
    expect(tasks.ledger.mainHead(scope)).toBe(root);
    expect(await tasks.database!.currentBranch()).toBe(position.branchId);
    expect((await tasks.database!.tree.listCommits({ limit: 1 })).headCommitId).toBe(root);
  });

  it('云端已确认的头不在任务分支的第一父链上：跟上云端同样按需要重新载入拒绝，分支与本机记录不变', async () => {
    const { space, act } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, memoryDownload(space));
    const pushed = await colleague(space, act, 't', false);
    await tasks.prepare(contextOf('t'), space.state.tasks['t'], memoryDownload(space));
    const before = tasks.ledger.read(contextOf('t'));
    // 云端的分支回到了起点：本机已确认的那个版本不在它上面
    space.state.tasks['t'].head = space.state.tasks['t'].base;
    const { asked, download } = watched(space);
    await expect(tasks.fastForward(contextOf('t'), download)).rejects.toMatchObject({
      code: 'local-copy',
      details: { subkind: 'reload', cause: 'ancestry', commitId: pushed.source }
    });
    expect(asked).toEqual([['t', pushed.source]]);
    expect(tasks.ledger.read(contextOf('t'))).toEqual(before);
  });

  it('不是这个团队的可读成员（平台交回空的一页）：首次载入与拉取都按没有操作权限拒绝，不记已载入、主干头不变', async () => {
    const { space } = await workspace();
    const { teamId, appId } = scope;
    const revoked = new CommitDownloads(() => ({
      download: async () => {
        throw new TeamCommitError('forbidden', '不是这个团队的可读成员');
      }
    }));
    const denied: ExchangeDownload = (branch, after) => revoked.page({ teamId, appId }, branch, after);
    const refusal = { code: 'forbidden', message: '当前用户没有操作权限' };
    const outsider = await device();
    await expect(outsider.enterSpace(scope, denied)).rejects.toMatchObject(refusal);
    expect(outsider.ledger.spaceLoaded(scope)).toBe(false);
    const tasks = await device();
    await tasks.enterSpace(scope, memoryDownload(space));
    const position = await tasks.locate(scope);
    await expect(tasks.pullMain(position.context, denied)).rejects.toMatchObject(refusal);
    expect(tasks.ledger.mainHead(scope)).toBe(space.state.root);
  });
});

describe('位置模型：进入空间即停在一条工作分支上（ADMIN-US-249 阶段 A）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 进入空间并确定位置。 */
  async function entered() {
    const { download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    return { tasks, download };
  }

  it('本机主干头上建一条未命名、未登记的工作分支并切过去；再进入回到同一条，不再新建', async () => {
    const { tasks } = await entered();
    const first = await tasks.locate(scope);
    expect(first).toMatchObject({ name: '', nameSource: 'unnamed', registered: false, saved: 0, unpushed: 0 });
    expect(first.remoteHead).toBe(first.base);
    expect(await tasks.database!.currentBranch()).toBe(first.branchId);
    const again = await tasks.locate(scope);
    expect(again.context.taskId).toBe(first.context.taskId);
    expect(tasks.ledger.list(admin.id)).toHaveLength(1);
  });

  it('保存即得名：未命名且有修改时写上「<显示名>的修改」（系统起名），与我已有的分支重名时加序号；没有修改时不改名', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    expect((await tasks.nameOnSave(position.context, 'admin')).nameSource).toBe('unnamed');
    await create(tasks, 'AssetCategory', { name: '甲' });
    const named = await tasks.nameOnSave(position.context, 'admin');
    expect(named).toMatchObject({ name: 'admin的修改', nameSource: 'system', saved: 1 });
    // 再保存一次：名称不变
    await create(tasks, 'AssetCategory', { name: '乙' });
    expect((await tasks.nameOnSave(position.context, 'admin')).name).toBe('admin的修改');
    // 另一条本机分支也得名：与已有的重名，加序号
    const other = await tasks.createLocal(scope, '', 'unnamed');
    await create(tasks, 'AssetCategory', { name: '丙' });
    expect((await tasks.nameOnSave(other.context, 'admin')).name).toBe('admin的修改 2');
  });

  it('保存即得名走到注入点「save-written」：写入已在、名称还没写，注入点结束后才得名（AC#8 的注入）', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '甲' });
    const seen: string[] = [];
    Reflect.set(globalThis, testPointsKey, {
      'save-written': () => {
        seen.push(tasks.ledger.read(position.context)!.nameSource);
      }
    });
    try {
      expect(await tasks.nameOnSave(position.context, 'admin')).toMatchObject({ name: 'admin的修改' });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    expect(seen).toEqual(['unnamed']);
  });

  it('两个标签页同时保存同一条未命名分支：另一个标签页在取名与写入之间先得了名，本页保持那个名字，不再取名、不得到带序号的第二个名字（ADMIN-US-250 AC#14）', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '甲' });
    Reflect.set(globalThis, testPointsKey, {
      // 注入：另一个标签页（共用本机记录）在这一步里先写下了名称
      'save-written': () => {
        tasks.ledger.write(position.context, current => ({ ...current!, name: 'admin的修改', nameSource: 'system' }));
      }
    });
    try {
      expect(await tasks.nameOnSave(position.context, 'admin')).toMatchObject({
        name: 'admin的修改',
        nameSource: 'system'
      });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    expect(tasks.ledger.list(admin.id).map(entry => entry.name)).toEqual(['admin的修改']);
  });

  it('新建本机分支：在本机主干头建，起点与远端头都是本机主干头，不登记；原分支的修改留在原分支', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '留在原分支' });
    const created = await tasks.createLocal(scope, '调价', 'user');
    expect(created).toMatchObject({ name: '调价', nameSource: 'user', registered: false, saved: 0 });
    expect(created.base).toBe(position.base);
    expect(await rows(tasks, 'AssetCategory', ['name'])).toEqual([]);
    await tasks.resume(position.context);
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['留在原分支']);
  });

  it('记录缺失时的找回：激活的是记录不认识、有修改的平台分支时补一条「找回的修改」并留在上面；没有修改的不找回', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '找回' });
    tasks.ledger.remove(position.context);
    const recovered = await tasks.locate(scope);
    expect(recovered).toMatchObject({
      name: '找回的修改',
      nameSource: 'system',
      registered: false,
      branchId: position.branchId,
      saved: 1
    });
    expect(recovered.context.taskId).toBe(position.context.taskId);
    // 没有修改的平台分支：不找回，按下一条新建工作分支
    const blank = await tasks.createLocal(scope, '', 'unnamed');
    tasks.ledger.remove(blank.context);
    const fresh = await tasks.locate(scope);
    expect(fresh.branchId).not.toBe(blank.branchId);
    expect(fresh.nameSource).toBe('unnamed');
  });

  it('未登记的本机分支第一次推送带上名称与起点，服务端登记之后远端头前进、记为已登记；之后的推送不再带登记信息（ADMIN-US-229 AC#4）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    const position = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '首次推送' });
    await tasks.nameOnSave(position.context, 'admin');
    const first = await tasks.commit(position.context, '首次推送');
    const next = await tasks.nextUpload(position.context);
    expect(next?.upload).toMatchObject({
      expectedHead: position.base,
      register: { name: 'admin的修改', base: position.base }
    });
    // 待确认的上传重试交出同一份登记信息
    expect((await tasks.nextUpload(position.context))?.upload).toEqual(next?.upload);
    const accepted = await act(admin, { ...uploadCommand(position.context.taskId, next!.upload, next!.commits) });
    const synced = await tasks.acknowledge(
      position.context,
      next!.upload.operationId,
      String(accepted['head']),
      tasks.epoch
    );
    expect(synced).toMatchObject({ registered: true, remoteHead: first, unpushed: 0 });
    expect(space.state.tasks[position.context.taskId]).toMatchObject({ name: 'admin的修改', base: position.base });
    await create(tasks, 'AssetCategory', { name: '第二次' });
    await tasks.commit(position.context, '第二次');
    expect((await tasks.nextUpload(position.context))?.upload.register).toBeNull();
  });

  it('修改清零：系统起名、没登记的分支没有修改也没有版本时回到未命名；用户起名的保留名称；还有修改时不动（AC#5、AC#6）', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '要放弃' });
    await tasks.nameOnSave(position.context, 'admin');
    expect((await tasks.settleName(position.context)).nameSource).toBe('system');
    await tasks.discard(position.context);
    expect(await tasks.settleName(position.context)).toMatchObject({ name: '', nameSource: 'unnamed', saved: 0 });
    const named = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '也放弃' });
    await tasks.discard(named.context);
    expect(await tasks.settleName(named.context)).toMatchObject({ name: '调价', nameSource: 'user' });
  });

  it('改名只对仅在此设备的分支：去掉首尾空白，空白与和我已有的分支重名都拦下并写明原因；第一次推送的结果未确认时停用（AC#4）', async () => {
    const { tasks } = await entered();
    await tasks.createLocal(scope, '盘点', 'user');
    const current = await tasks.createLocal(scope, '', 'unnamed');
    await create(tasks, 'AssetCategory', { name: '改名' });
    await tasks.nameOnSave(current.context, 'admin');
    expect(await tasks.rename(current.context, '  调价 ')).toMatchObject({
      name: '调价',
      nameSource: 'user',
      saved: 1
    });
    await expect(tasks.rename(current.context, '')).rejects.toMatchObject({ code: 'invalid', message: '名称不能为空' });
    await expect(tasks.rename(current.context, '   ')).rejects.toMatchObject({ code: 'invalid' });
    await expect(tasks.rename(current.context, '盘点')).rejects.toMatchObject({
      code: 'conflict',
      message: '与我已有的分支重名'
    });
    expect(tasks.ledger.read(current.context)?.name).toBe('调价');
    // 第一次推送已发出、回执未确认：登记信息里带着原名称，改名停用
    await tasks.commit(current.context, '调价');
    await tasks.nextUpload(current.context);
    await expect(tasks.rename(current.context, '新名')).rejects.toMatchObject({
      code: 'pending',
      message: '上次推送的结果尚未确认'
    });
  });

  it('分支页上管理仅在此设备的分支（ADMIN-US-253 AC#2、AC#4）：不是当前分支也能改名、归档、恢复与删除，只写那条分支的本机记录，当前分支的数据与位置不动；当前分支不能归档与删除', async () => {
    const { tasks } = await entered();
    const other = await tasks.createLocal(scope, '盘点', 'user');
    await create(tasks, 'AssetCategory', { name: '留在盘点' });
    const current = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '调价里的' });
    tasks.renameLocal(other.context, '  年中盘点 ');
    expect(tasks.ledger.read(other.context)).toMatchObject({ name: '年中盘点', nameSource: 'user' });
    expect(() => tasks.renameLocal(other.context, '   ')).toThrow(expect.objectContaining({ code: 'invalid' }));
    expect(() => tasks.renameLocal(other.context, '调价')).toThrow(
      expect.objectContaining({ code: 'conflict', message: '与我已有的分支重名' })
    );
    expect(() => tasks.renameLocal(other.context, '云端的', ['云端的'])).toThrow(
      expect.objectContaining({ code: 'conflict' })
    );
    tasks.archiveLocal(other.context, true, current.context.taskId);
    expect(tasks.ledger.read(other.context)?.archivedAt).toEqual(expect.any(Number));
    tasks.archiveLocal(other.context, false, current.context.taskId);
    expect(tasks.ledger.read(other.context)?.archivedAt).toBeUndefined();
    expect(() => tasks.archiveLocal(current.context, true, current.context.taskId)).toThrow(
      expect.objectContaining({ code: 'state', message: '这是当前所在的分支：先切到别的分支' })
    );
    await expect(tasks.removeLocal(current.context)).rejects.toMatchObject({ code: 'state' });
    await tasks.removeLocal(other.context);
    expect(tasks.ledger.read(other.context)).toBeUndefined();
    expect(await tasks.database!.branchIds()).not.toContain(other.branchId);
    expect(await rows(tasks, 'AssetCategory', ['name'])).toMatchObject([{ name: '调价里的' }]);
    expect(tasks.ledger.read(current.context)?.name).toBe('调价');
  });

  it('删除曾被另存出新分支的仅在此设备的分支（ADMIN-US-253 AC#5）：平台以有子分支拒绝时本机记录照样删掉、不再参与重名判定，平台分支留着；其余拒绝原样抛出，记录不动', async () => {
    const { tasks } = await entered();
    const parent = await tasks.createLocal(scope, '原分支', 'user');
    await tasks.createLocal(scope, '另存的', 'user');
    const database = tasks.database!;
    const remove = vi
      .spyOn(database, 'removeBranch')
      .mockRejectedValueOnce(new Error(`Cannot remove branch '${parent.branchId}' because it has child branches`));
    await tasks.removeLocal(parent.context);
    expect(tasks.ledger.read(parent.context)).toBeUndefined();
    expect(await database.branchIds()).toContain(parent.branchId);
    // 已删除的不算重名
    const again = await tasks.createLocal(scope, '临时', 'user');
    tasks.renameLocal(again.context, '原分支');
    remove.mockRejectedValueOnce(new Error('disk full'));
    const third = await tasks.createLocal(scope, '第三', 'user');
    await tasks.createLocal(scope, '第四', 'user');
    await expect(tasks.removeLocal(third.context)).rejects.toThrow('disk full');
    expect(tasks.ledger.read(third.context)).toMatchObject({ name: '第三' });
  });

  it('回到「主干」位置：复用这个空间里未命名的工作分支并切过去，离开的分支记下未推送条数；没有就新建一条', async () => {
    const { tasks } = await entered();
    const trunk = await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '留在调价' });
    const back = await tasks.trunk(scope);
    expect(back.context.taskId).toBe(trunk.context.taskId);
    expect(await rows(tasks, 'AssetCategory', ['name'])).toEqual([]);
    expect(tasks.ledger.read(branch.context)?.unpushed).toBe(1);
    tasks.ledger.remove(trunk.context);
    await tasks.resume(branch.context);
    const fresh = await tasks.trunk(scope);
    expect(fresh.nameSource).toBe('unnamed');
    expect(fresh.context.taskId).not.toBe(trunk.context.taskId);
  });

  it('新建分支把修改带过去：系统起名的原分支改名、不再单独列出；用户起名的原分支名称留在一条新建的空分支上（AC#20、AC#21）', async () => {
    const { tasks } = await entered();
    const system = await tasks.locate(scope);
    await create(tasks, 'AssetCategory', { name: '带走' });
    await tasks.nameOnSave(system.context, 'admin');
    const carried = await tasks.carry(system.context, '调价');
    expect(carried).toMatchObject({ name: '调价', nameSource: 'user', saved: 1, branchId: system.branchId });
    expect(tasks.ledger.list(admin.id).map(entry => entry.name)).toEqual(['调价']);
    const carriedAgain = await tasks.carry(carried.context, '补货');
    expect(carriedAgain).toMatchObject({ name: '补货', saved: 1, branchId: system.branchId });
    const kept = tasks.ledger.list(admin.id).find(entry => entry.name === '调价')!;
    expect(kept.branchId).not.toBe(system.branchId);
    expect(kept).toMatchObject({ nameSource: 'user', registered: false, unpushed: 0 });
    await expect(tasks.carry(carriedAgain.context, '调价')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('拉取主干：版本落到主干镜像；停在「主干」位置时在新的本机主干头重建它，看到合并进来的数据；停在分支上时修改原样保留、落后数增加（ADMIN-US-230）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    const trunk = await tasks.locate(scope);
    // 另一台设备在云端合并了一个版本
    const other = await device();
    const remote = await task(space, act, 'r');
    await other.prepare(contextOf('r'), remote, download);
    await create(other, 'AssetCategory', { name: '合并进来的' });
    await sync(other, contextOf('r'), act, '合并进来的');
    const before = space.state.head;
    const mergedHead = await merge(space, act, 'r');
    const first = (await tasks.pullMain(trunk.context, download)).summary;
    expect(first.versions).toHaveLength(1);
    // 压缩合并（ADMIN-US-275 AC#5）：单父的 normal 版本，父是合并前的主干头
    expect(first.versions[0]).toMatchObject({ id: mergedHead, kind: 'normal', parentId: before });
    expect(first.versions[0].message.startsWith('Merge ')).toBe(true);
    // 本机库里这一版本的父只有前一个主干版本，分支上的版本没有随它导入
    const landed = (await tasks.database!.tree.exportCommits({ afterCommitId: before })).commits;
    expect(landed.map(commit => [commit.commitId, commit.parentIds])).toEqual([[mergedHead, [before]]]);
    expect(first).toMatchObject({ added: 1, modified: 0, removed: 0 });
    expect([...first.updated.keys()]).toHaveLength(1);
    const rebuilt = await tasks.view(trunk.context);
    expect(rebuilt).toMatchObject({ base: mergedHead, remoteHead: mergedHead, nameSource: 'unnamed', saved: 0 });
    expect(rebuilt.branchId).not.toBe(trunk.branchId);
    expect(await tasks.database!.branchIds()).not.toContain(trunk.branchId);
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['合并进来的']);
    // 停在分支上：修改原样保留，落后数增加
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    const second = await task(space, act, 'r2');
    await other.prepare(contextOf('r2'), second, download);
    await create(other, 'AssetCategory', { name: '又一个' });
    await sync(other, contextOf('r2'), act, '又一个');
    await merge(space, act, 'r2');
    const pulled = await tasks.pullMain(branch.context, download);
    expect(pulled.summary.versions).toHaveLength(1);
    expect(pulled.view).toMatchObject({ name: '调价', saved: 1, behind: 1, base: mergedHead });
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual([
      '合并进来的',
      '我的修改'
    ]);
    expect((await tasks.pullMain(branch.context, download)).summary.versions).toEqual([]);
    // 回到「主干」：未命名的工作分支还在旧头上，换一条建在新的本机主干头上，看到两次合并的数据
    const back = await tasks.trunk(scope);
    expect(back).toMatchObject({ nameSource: 'unnamed', base: tasks.ledger.mainHead(scope), saved: 0 });
    expect(back.branchId).not.toBe(rebuilt.branchId);
    expect(await tasks.database!.branchIds()).not.toContain(rebuilt.branchId);
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual([
      '又一个',
      '合并进来的'
    ]);
  });

  it('合并之后的本机落地只到这次合并：之前没拉取的版本一并落地，之后别人的合并不落地；本机主干头已不是发出合并时的那个时不动（ADMIN-US-235 AC#1、AC#6）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    const trunk = await tasks.locate(scope);
    const from = tasks.ledger.mainHead(scope)!;
    const other = await device();
    const remoteMerge = async (id: string, name: string) => {
      await other.prepare(contextOf(id), await task(space, act, id), download);
      await create(other, 'AssetCategory', { name });
      await sync(other, contextOf(id), act, name);
      return merge(space, act, id);
    };
    const first = await remoteMerge('r1', '他人一');
    const second = await remoteMerge('r2', '他人二');
    const mine = await remoteMerge('m', '我合并的');
    // 我的合并回执返回之后、落地开始之前，另一位合并人又合并了一条
    const later = await remoteMerge('r3', '之后的');
    // 一页一个主干版本：逐页读到含这次合并的那一页为止
    const landed = await tasks.landMerge(trunk.context, memoryDownload(space, 1), { head: mine, from });
    expect(landed?.summary.versions.map(version => version.id)).toEqual([mine, second, first]);
    expect(tasks.ledger.mainHead(scope)).toBe(mine);
    expect(landed?.view).toMatchObject({ nameSource: 'unnamed', base: mine, saved: 0 });
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual([
      '他人一',
      '他人二',
      '我合并的'
    ]);
    // 本机主干头已不是发出合并时记下的那个（其间拉取过或已落地）：不动
    expect(await tasks.landMerge(landed!.view.context, download, { head: later, from })).toBeNull();
    expect(tasks.ledger.mainHead(scope)).toBe(mine);
    // 之后照常拉取：只落地之后的那一次
    const pulled = await tasks.pullMain(landed!.view.context, download);
    expect(pulled.summary.versions.map(version => version.id)).toEqual([later]);
  });

  it('合并之后的本机落地：停在分支上时修改原样保留、落后数增加；下发到最后一页也没有这次合并时按响应格式不正确拒绝（ADMIN-US-235）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    const from = tasks.ledger.mainHead(scope)!;
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    const other = await device();
    await other.prepare(contextOf('r'), await task(space, act, 'r'), download);
    await create(other, 'AssetCategory', { name: '合并进来的' });
    await sync(other, contextOf('r'), act, '合并进来的');
    const head = await merge(space, act, 'r');
    await expect(tasks.landMerge(branch.context, download, { head: 'missing', from })).rejects.toMatchObject({
      code: 'invalid'
    });
    expect(tasks.ledger.mainHead(scope)).toBe(from);
    const landed = await tasks.landMerge(branch.context, download, { head, from });
    expect(landed?.view).toMatchObject({ name: '调价', saved: 1, behind: 1, base: from });
    expect(tasks.ledger.mainHead(scope)).toBe(head);
  });

  it('升级前的双父合并版本与压缩合并版本同在主干上：停在更早主干头的设备照常拉取导入，本机的父与服务端一致；跨两种版本恢复成立，旧合并带进来的侧枝照旧按侧枝拒绝（ADMIN-US-275 AC#6）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    const trunk = await tasks.locate(scope);
    const root = space.state.head;
    const other = await device();
    // 升级前：旧形状的合并（两个父，第二父是分支头）
    await other.prepare(contextOf('old'), await task(space, act, 'old'), download);
    await create(other, 'AssetCategory', { name: '旧合并带来的' });
    await sync(other, contextOf('old'), act, '旧合并带来的');
    const side = space.state.tasks['old'].head;
    await act(admin, { type: 'pr', id: 'old-pr', taskId: 'old', title: 'old', description: '', target: 'shared' });
    await act(admin, { type: 'pr_state', prId: 'old-pr', status: 'review', expectedRevision: 0 });
    await act(admin, { type: 'candidate', prId: 'old-pr', expectedRevision: 1, resolutions: [] });
    const legacy = await legacyMerge(space, 'old-pr', admin, { now: Date.now(), id: () => crypto.randomUUID() });
    // 升级后：压缩合并
    await other.prepare(contextOf('new'), await task(space, act, 'new'), download);
    await create(other, 'AssetCategory', { name: '压缩合并带来的' });
    await sync(other, contextOf('new'), act, '压缩合并带来的');
    const squash = await merge(space, act, 'new');
    const pulled = await tasks.pullMain(trunk.context, download);
    expect(pulled.summary.versions.map(version => [version.id, version.kind, version.parentId])).toEqual([
      [squash, 'normal', legacy],
      [legacy, 'merge', root]
    ]);
    const landed = (await tasks.database!.tree.exportCommits({ afterCommitId: root })).commits;
    expect(Object.fromEntries(landed.map(commit => [commit.commitId, commit.parentIds]))).toEqual({
      [side]: [root],
      [legacy]: [root, side],
      [squash]: [legacy]
    });
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual(
      ['压缩合并带来的', '旧合并带来的'].sort()
    );
    // 从旧版本恢复：沿第一父撤销压缩合并版本，回到旧合并之后的数据
    expect(await tasks.restore(trunk.context, legacy)).toMatchObject({ ok: true, restoredCount: 1 });
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name'])).toEqual(['旧合并带来的']);
    await tasks.discard(trunk.context);
    expect(await tasks.restore(trunk.context, side)).toEqual({ ok: false, reason: 'side_branch_target' });
  });

  it('拉取到一半断网：已落地的版本不回退，本机主干头与落后数照记，停在原分支、修改都在；再拉只补剩下的（ADMIN-US-230 AC#7）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    const other = await device();
    const heads: string[] = [];
    for (const id of ['p1', 'p2']) {
      const remote = await task(space, act, id);
      await other.prepare(contextOf(id), remote, download);
      await create(other, 'AssetCategory', { name: id });
      await sync(other, contextOf(id), act, id);
      heads.push(await merge(space, act, id));
    }
    // 第一页只到第一个合并版本（批次以新头结尾），第二页断网
    let calls = 0;
    const flaky: ExchangeDownload = async (target, after) => {
      calls++;
      if (calls > 1) throw new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试');
      const page = await download(target, after);
      const cut = page.commits.findIndex(commit => commit.commitId === heads[0]);
      return { head: page.head, more: true, commits: page.commits.slice(0, cut + 1) };
    };
    await expect(tasks.pullMain(branch.context, flaky)).rejects.toMatchObject({ code: 'unavailable' });
    expect(tasks.ledger.mainHead(scope)).toBe(heads[0]);
    expect(await tasks.view(branch.context)).toMatchObject({ name: '调价', saved: 1, behind: 1 });
    expect(await tasks.database!.currentBranch()).toBe(branch.branchId);
    const resumed = await tasks.pullMain(branch.context, download);
    expect(resumed.summary.versions.map(version => version.id)).toEqual([heads[1]]);
    expect(resumed.view).toMatchObject({ behind: 2, saved: 1 });
    expect(tasks.ledger.mainHead(scope)).toBe(heads[1]);
  });

  it('进入时的位置自检：停在主干镜像上、镜像有本机修改时拒绝（mirror-dirty），不切走、不放弃（ADMIN-US-250 AC#7）', async () => {
    const { tasks } = await entered();
    await tasks.locate(scope);
    await tasks.database!.switchBranch('main');
    await create(tasks, 'AssetCategory', { name: '写到了镜像上' });
    await expect(tasks.locate(scope)).rejects.toMatchObject({ code: 'mirror-dirty' });
    expect(await tasks.database!.currentBranch()).toBe('main');
    expect((await tasks.database!.tree.status()).entryCount).toBe(1);
  });

  it('拉取在落地途中被打断（库停在主干镜像上、镜像没有本机修改）：再进入时先回到拉取前的那条分支，修改都在；标记随之清除（ADMIN-US-250 AC#4、AC#6）', async () => {
    const { tasks } = await entered();
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    // 注入：拉取已记下原位置、切到了主干镜像，页面在落地途中被关
    tasks.ledger.setPullOrigin(scope, branch.branchId);
    await tasks.database!.switchBranch('main');
    const view = await tasks.locate(scope);
    expect(view).toMatchObject({ name: '调价', saved: 1 });
    expect(await tasks.database!.currentBranch()).toBe(branch.branchId);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    // 没有拉取进行中的标记时停在主干镜像上照旧落到「主干」位置
    await tasks.database!.switchBranch('main');
    expect((await tasks.locate(scope)).nameSource).toBe('unnamed');
  });

  it('拉取的下载停住、不报错：超过时限按中途失败结束（network），回到拉取前的分支、修改都在，标记已清除（ADMIN-US-250 AC#13）', async () => {
    const { download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    vi.stubGlobal(testPointsKey, { 'pull-stall-ms': 20 });
    try {
      const stalled: ExchangeDownload = () => new Promise(() => undefined);
      await expect(tasks.pullMain(branch.context, stalled)).rejects.toMatchObject({ code: 'network' });
    } finally {
      vi.unstubAllGlobals();
    }
    expect(await tasks.database!.currentBranch()).toBe(branch.branchId);
    expect(await tasks.view(branch.context)).toMatchObject({ name: '调价', saved: 1 });
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
  });

  it('授权函数答不上来（授权来源没连上）时进入空间照样停到「主干」位置：建分支不等远端（ADMIN-US-238 AC#9）', async () => {
    const { download } = await workspace();
    const factory = pgliteTeamFactory(assetEntities);
    const tasks = new TeamTasks(new TaskLedger(memoryStorage()), target => {
      const grants = grantsSession(target);
      grants.grantsUnavailable();
      return openTeamDatabase(factory, target, teamIdentity(target), grants.session);
    });
    opened.push(tasks);
    await tasks.login(admin.id);
    await tasks.enterSpace(scope, download);
    expect(tasks.database!.grantsStatus()).toBe('unknown');
    expect((await tasks.locate(scope)).nameSource).toBe('unnamed');
  });

  it('未命名记录指向的平台分支不存在（建分支中途被打断）：删掉这条记录，另建工作分支', async () => {
    const { tasks } = await entered();
    const position = await tasks.locate(scope);
    const dangling = { ...position.context, taskId: crypto.randomUUID() };
    tasks.ledger.write(dangling, () => ({
      ...tasks.ledger.read(position.context)!,
      context: dangling,
      branchId: `task/${dangling.taskId}/dead`,
      createdAt: Date.now() + 1
    }));
    tasks.ledger.remove(position.context);
    await tasks.database!.switchBranch('main');
    const next = await tasks.locate(scope);
    expect(tasks.ledger.read(dangling)).toBeUndefined();
    expect(next.nameSource).toBe('unnamed');
    expect(await tasks.database!.currentBranch()).toBe(next.branchId);
  });
});

describe('把已推送分支上的未推送修改带到新分支（ADMIN-US-273）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /**
   * 主干上先有「办公」（另一台设备合并进来），此设备首次进入空间，在本机主干头建分支「乙」、新增「乙的分类」并推送（已登记）。
   */
  async function pushedBranch() {
    const { space, act, download } = await workspace();
    const other = await device();
    await other.prepare(contextOf('seed'), await task(space, act, 'seed'), download);
    const office = await create(other, 'AssetCategory', { name: '办公', description: '旧说明' });
    await sync(other, contextOf('seed'), act, '办公');
    await merge(space, act, 'seed');
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = (await tasks.createLocal(scope, '乙', 'user')).context;
    const pushed = await create(tasks, 'AssetCategory', { name: '乙的分类' });
    await tasks.commit(branch, '乙');
    const next = await tasks.nextUpload(branch);
    const accepted = await act(admin, { ...uploadCommand(branch.taskId, next!.upload, next!.commits) });
    await tasks.acknowledge(branch, next!.upload.operationId, String(accepted['head']), tasks.epoch);
    return { space, act, download, other, tasks, branch, office, pushed };
  }
  /** 零变化的核对口径：平台分支、当前分支、本机记录、原分支的状态与它上面的分类。 */
  async function snapshot(tasks: TeamTasks, context: Context) {
    return {
      branches: (await tasks.database!.branchIds()).sort(),
      current: await tasks.database!.currentBranch(),
      entries: tasks.ledger.list(admin.id),
      view: await tasks.view(context),
      rows: await rows(tasks, 'AssetCategory', ['name', 'description'])
    };
  }
  const pick = (found: Record<string, unknown>[], ids: readonly string[]) =>
    found.filter(row => ids.includes(String(row['id'])));

  it('整组带走：新分支建在本机主干头，两项修改都在上面、取值与带走之前相同，仅在此设备；原分支回到已推送的版本、未推送 0，云端不变（AC#1）', async () => {
    const { space, tasks, branch, office, pushed } = await pushedBranch();
    const remoteHead = space.state.tasks[branch.taskId].head;
    const pushedRows = await rows(tasks, 'AssetCategory', ['name', 'description']);
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    const fresh = await create(tasks, 'AssetCategory', { name: '新增的' });
    const original = await tasks.view(branch);
    expect(original).toMatchObject({ registered: true, saved: 2, unpushed: 0 });
    const carriedRows = pick(await rows(tasks, 'AssetCategory', ['name', 'description']), [office, fresh]);
    const carried = await tasks.carryPushed(branch, '  调价 ', [], assetSchema);
    expect(carried).toMatchObject({
      name: '调价',
      nameSource: 'user',
      registered: false,
      saved: 2,
      base: tasks.ledger.mainHead(scope),
      remoteHead: tasks.ledger.mainHead(scope)
    });
    expect(carried.branchId).not.toBe(original.branchId);
    expect(await tasks.database!.currentBranch()).toBe(carried.branchId);
    expect(tasks.ledger.read(branch)).toMatchObject({ unpushed: 0 });
    expect(tasks.ledger.read(branch)?.unpushedSince).toBeUndefined();
    // 新分支上：本机主干的数据加这两项修改，不带本分支已推送的「乙的分类」
    const landed = await rows(tasks, 'AssetCategory', ['name', 'description']);
    expect(pick(landed, [office, fresh])).toEqual(carriedRows);
    expect(landed.map(row => row['id'])).not.toContain(pushed);
    // 原分支：回到已推送的版本，未推送 0，仍是已登记；进行中标记已清
    const back = await tasks.resume(branch);
    expect(back).toMatchObject({ registered: true, saved: 0, unpushed: 0, remoteHead });
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(pushedRows);
    expect(tasks.ledger.read(branch)).toMatchObject({ unpushed: 0, registered: true });
    expect(tasks.ledger.read(branch)?.carrying).toBeUndefined();
    // 没有向云端发命令：云端乙不变，也没有登记新分支
    expect(space.state.tasks[branch.taskId].head).toBe(remoteHead);
    expect(space.state.tasks[carried.context.taskId]).toBeUndefined();
  });

  it('已合并分支的搬到新分支（ADMIN-US-235 AC#3，merged）：没被云端接受的版本里的修改与工作树条目一并带走，带走之后清掉待上传记录；不带 merged 时照旧以 pending 拒绝', async () => {
    const { tasks, branch, office } = await pushedBranch();
    // 一项在存成了却没被接受的版本里（上传没送到），一项是工作树里已保存的修改
    const unsent = await create(tasks, 'AssetCategory', { name: '上传没完成的' });
    await tasks.commit(branch, '没传上去');
    expect(await tasks.nextUpload(branch)).toBeDefined();
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    await expect(tasks.carryPushed(branch, '调价', [], assetSchema)).rejects.toMatchObject({ code: 'pending' });
    const carried = await tasks.carryPushed(branch, '调价（合并后的修改）', [], assetSchema, { merged: true });
    expect(carried).toMatchObject({ registered: false, saved: 2 });
    const landed = await rows(tasks, 'AssetCategory', ['name', 'description']);
    expect(
      pick(landed, [unsent, office])
        .map(row => [row['name'], row['description']])
        .sort()
    ).toEqual(
      [
        ['上传没完成的', null],
        ['办公', '我的说明']
      ].sort()
    );
    expect(tasks.ledger.read(branch)?.uploads).toEqual([]);
  });

  it('改的是本分支已推送的版本里才新增的那条：不建分支、零变化，用记录显示名写明依赖已推送的内容（AC#2）', async () => {
    const { tasks, branch, pushed } = await pushedBranch();
    await update(tasks, 'AssetCategory', pushed, { description: '改了说明' });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    await expect(tasks.carryPushed(branch, '调价', [], assetSchema)).rejects.toMatchObject({
      code: 'carry',
      details: { problems: [{ kind: 'depends', recordId: pushed, name: '乙的分类' }] }
    });
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('两项里一项依赖已推送的内容：整组都不带、零变化，只写明那一项，另一项也留在原分支上（AC#3）', async () => {
    const { tasks, branch, pushed } = await pushedBranch();
    await update(tasks, 'AssetCategory', pushed, { description: '改了说明' });
    await create(tasks, 'AssetCategory', { name: '新增的' });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    const refused = await tasks.carryPushed(branch, '调价', [], assetSchema).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: 'carry' });
    expect((refused as CollaborationError).details['problems']).toEqual([
      { kind: 'depends', entity: 'AssetCategory', recordId: pushed, name: '乙的分类' }
    ]);
    expect(await snapshot(tasks, branch)).toEqual(before);
    expect(before.view.saved).toBe(2);
  });

  it('与本机主干同一字段取值不同：零变化，写明记录与字段；只改了本机主干没改的字段时照常带走（AC#4）', async () => {
    const { space, act, download, other, tasks, branch, office } = await pushedBranch();
    // 另一台设备把「办公」的说明改成「主干说明」并合并；此设备拉取：本机主干上是新说明，乙还在旧主干上
    await other.prepare(contextOf('seed2'), await task(space, act, 'seed2'), download);
    await update(other, 'AssetCategory', office, { description: '主干说明' });
    await sync(other, contextOf('seed2'), act, '主干说明');
    await merge(space, act, 'seed2');
    await tasks.pullMain(branch, download);
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    await create(tasks, 'AssetCategory', { name: '新增的' });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    await expect(tasks.carryPushed(branch, '调价', [], assetSchema)).rejects.toMatchObject({
      code: 'carry',
      details: { problems: [{ kind: 'field', recordId: office, name: '办公', label: '说明' }] }
    });
    expect(await snapshot(tasks, branch)).toEqual(before);
    // 放弃之后只改名称（本机主干没改它）：照常带走，新分支上是本机主干的说明加我改的名称
    await tasks.discard(branch);
    await update(tasks, 'AssetCategory', office, { name: '办公室' });
    const carried = await tasks.carryPushed(branch, '调价', [], assetSchema);
    expect(carried.saved).toBe(1);
    expect(pick(await rows(tasks, 'AssetCategory', ['name', 'description']), [office])).toEqual([
      { id: office, name: '办公室', description: '主干说明' }
    ]);
  });

  it('有存成了却没确认上传的版本：拒绝并写明先重试或确认上次推送，零变化（AC#5）', async () => {
    const { tasks, branch } = await pushedBranch();
    await create(tasks, 'AssetCategory', { name: '已存成的' });
    await tasks.commit(branch, '已存成的');
    await tasks.nextUpload(branch);
    await create(tasks, 'AssetCategory', { name: '另一项' });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    await expect(tasks.carryPushed(branch, '调价', [], assetSchema)).rejects.toMatchObject({
      code: 'pending',
      message: '上次推送的结果尚未确认，先重试或确认上次推送'
    });
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('写入被本机库拒绝（新分支上撞了唯一键）：删掉新分支与它的记录、回到原分支，零变化', async () => {
    const { space, act, download, other, tasks, branch } = await pushedBranch();
    // 本机主干后来有了「同名」；乙还在旧主干上，在乙上也新增一条「同名」：判定不管唯一键，写到新分支时被拒
    await other.prepare(contextOf('seed2'), await task(space, act, 'seed2'), download);
    await create(other, 'AssetCategory', { name: '同名' });
    await sync(other, contextOf('seed2'), act, '同名');
    await merge(space, act, 'seed2');
    await tasks.pullMain(branch, download);
    await create(tasks, 'AssetCategory', { name: '同名' });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    const writes = vi.spyOn(tasks.database!, 'writeChanges');
    const failed = await tasks.carryPushed(branch, '调价', [], assetSchema).catch((error: unknown) => error);
    expect(failed).not.toMatchObject({ code: 'carry' });
    expect(writes).toHaveBeenCalledOnce();
    await expect(writes.mock.results[0]!.value).rejects.toBe(failed);
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('新分支已写入、原分支尚未放弃时被打断：下次进入补做放弃并停到新分支，没有一项修改丢失或重复（AC#6）', async () => {
    const { space, download, tasks, branch, office } = await pushedBranch();
    const pushedRows = await rows(tasks, 'AssetCategory', ['name', 'description']);
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    const fresh = await create(tasks, 'AssetCategory', { name: '新增的' });
    const carriedRows = pick(await rows(tasks, 'AssetCategory', ['name', 'description']), [office, fresh]);
    const database = tasks.database!;
    // 注入点停在「新分支已写入」：这个会话停在那里不再动库，像页面被关掉一样
    const reached = new Promise<void>(resolve => {
      Reflect.set(globalThis, testPointsKey, {
        'carry-written': () => {
          resolve();
          return new Promise(() => undefined);
        }
      });
    });
    try {
      void tasks.carryPushed(branch, '调价', [], assetSchema);
      await reached;
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    const marker = tasks.ledger.read(branch)?.carrying;
    expect(marker).toMatchObject({ count: 2 });
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    // 重新打开同一空间：同一份本机记录与本机库
    const again = new TeamTasks(tasks.ledger, async () => database);
    opened.push(again);
    await again.login(admin.id);
    await again.enterSpace(scope, download);
    const located = await again.locate(scope);
    expect(located).toMatchObject({ name: '调价', registered: false, saved: 2, branchId: marker!.branchId });
    expect(pick(await rows(again, 'AssetCategory', ['name', 'description']), [office, fresh])).toEqual(carriedRows);
    expect(again.ledger.read(branch)?.carrying).toBeUndefined();
    // 切回乙（本会话联网打开已登记的分支）：回到已推送的版本
    const back = await again.prepare(branch, space.state.tasks[branch.taskId], download);
    expect(back).toMatchObject({ registered: true, saved: 0, unpushed: 0 });
    expect(await rows(again, 'AssetCategory', ['name', 'description'])).toEqual(pushedRows);
    expect(again.ledger.list(admin.id).filter(entry => ['乙', '调价'].includes(entry.name))).toHaveLength(2);
  });

  it('被打断时新分支还没写完或还没建：下次进入删掉新分支与它的记录，修改都还在原分支上（AC#6）', async () => {
    const { tasks, branch, office } = await pushedBranch();
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    const database = tasks.database!;
    const original = tasks.ledger.read(branch)!;
    /** 打断在写入之前：原分支上有标记、新分支的记录已写；`built` 时新分支已在本机主干头建好（空的）。 */
    async function interrupted(built: boolean) {
      const carried = { ...branch, taskId: crypto.randomUUID() };
      const branchId = `task/${carried.taskId}/cut`;
      tasks.ledger.write(branch, current => ({
        ...current!,
        carrying: { taskId: carried.taskId, branchId, count: 1 }
      }));
      tasks.ledger.write(carried, () => ({ ...original, context: carried, name: '调价', registered: false, branchId }));
      if (built) {
        await database.switchBranch('main');
        const head = (await database.tree.listCommits({ limit: 1 })).headCommitId!;
        expect(await database.tree.createBranchFromCommit(branchId, head)).toMatchObject({ ok: true });
        await database.switchBranch(branchId);
      }
      return { carried, branchId };
    }
    for (const built of [true, false]) {
      const { carried, branchId } = await interrupted(built);
      const located = await tasks.locate(scope);
      expect(located).toMatchObject({ name: '乙', registered: true, saved: 1 });
      expect(await database.branchIds()).not.toContain(branchId);
      expect(tasks.ledger.read(carried)).toBeUndefined();
      expect(tasks.ledger.read(branch)?.carrying).toBeUndefined();
    }
  });
});

// 每个用例先在两台设备之间合并三个主干版本：负载高时超过 30 秒
describe(
  '恢复到主干上的某个版本：纯本机，结果是一条仅在此设备的新分支（ADMIN-US-258 步骤三）',
  { timeout: 180_000 },
  () => {
    const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
    /**
     * 主干上依次合并了 V1（新增甲、乙）、V2（甲改名）、V3（乙改名），此设备首次进入时载到 V3；停在用户起名的分支 A 上，有 2 项未推送修改。
     */
    async function trunkHistory() {
      const { space, act, download } = await workspace();
      const other = await device();
      const versions: string[] = [];
      await other.prepare(contextOf('v1'), await task(space, act, 'v1'), download);
      const first = await create(other, 'AssetCategory', { name: '甲' });
      const second = await create(other, 'AssetCategory', { name: '乙' });
      await sync(other, contextOf('v1'), act, 'V1');
      versions.push(await merge(space, act, 'v1'));
      await other.prepare(contextOf('v2'), await task(space, act, 'v2'), download);
      await update(other, 'AssetCategory', first, { name: '甲二' });
      await sync(other, contextOf('v2'), act, 'V2');
      versions.push(await merge(space, act, 'v2'));
      await other.prepare(contextOf('v3'), await task(space, act, 'v3'), download);
      await update(other, 'AssetCategory', second, { name: '乙二' });
      await sync(other, contextOf('v3'), act, 'V3');
      versions.push(await merge(space, act, 'v3'));
      const tasks = await device();
      await tasks.enterSpace(scope, download);
      await tasks.locate(scope);
      const branch = (await tasks.createLocal(scope, 'A', 'user')).context;
      await create(tasks, 'AssetCategory', { name: 'A 的一' });
      await create(tasks, 'AssetCategory', { name: 'A 的二' });
      const names = async () => (await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort();
      return { space, act, download, other, tasks, branch, versions, names };
    }
    /** 零变化的核对口径：平台分支、当前分支、本机记录与原分支的状态。 */
    async function snapshot(tasks: TeamTasks, context: Context) {
      return {
        branches: (await tasks.database!.branchIds()).sort(),
        current: await tasks.database!.currentBranch(),
        entries: tasks.ledger.list(admin.id).map(entry => entry.name),
        view: await tasks.view(context)
      };
    }

    it('在本机主干头建新分支并恢复：仅在此设备、系统起名，修改是目标与本机主干头之间的差异、数据等于目标版本；原分支修改都在；再恢复一次在名称末尾加序号（AC#4、AC#9）', async () => {
      const { tasks, branch, versions, names } = await trunkHistory();
      const mainHead = tasks.ledger.mainHead(scope);
      expect(mainHead).toBe(versions[2]);
      const restored = await tasks.restoreAt(branch, versions[0], '恢复到 合并：v1');
      expect(restored.ok).toBe(true);
      if (!restored.ok) return;
      expect(restored.restored).toBe(2);
      expect(restored.view).toMatchObject({
        name: '恢复到 合并：v1',
        nameSource: 'system',
        registered: false,
        saved: 2,
        restoring: true,
        base: mainHead,
        remoteHead: mainHead,
        unpushed: 0
      });
      expect(await tasks.database!.currentBranch()).toBe(restored.view.branchId);
      expect(await names()).toEqual(['乙', '甲']);
      expect(tasks.ledger.restoring(scope)).toBeNull();
      // 主干镜像不动
      expect(tasks.ledger.mainHead(scope)).toBe(mainHead);
      // 切回 A：2 项修改都在
      const back = await tasks.resume(branch);
      expect(back).toMatchObject({ name: 'A', saved: 2 });
      expect(await names()).toEqual(['A 的一', 'A 的二', '乙二', '甲二']);
      // 再恢复一次：与已有的重名，在末尾加序号；云端登记的我的分支名称也算重名
      const again = await tasks.restoreAt(branch, versions[0], '恢复到 合并：v1', ['恢复到 合并：v1 2']);
      expect(again.ok && again.view.name).toBe('恢复到 合并：v1 3');
    });

    it('恢复之后继续编辑：再保存照样记进这条分支，存版本结束恢复会话；全部放弃后回到「主干」、不再列出（AC#9）', async () => {
      const { tasks, branch, versions } = await trunkHistory();
      const restored = await tasks.restoreAt(branch, versions[1], '恢复到 合并：v2');
      if (!restored.ok) throw new Error('restore failed');
      const context = restored.view.context;
      await create(tasks, 'AssetCategory', { name: '恢复后新增' });
      expect(await tasks.view(context)).toMatchObject({ saved: 2 });
      await tasks.commit(context, '恢复后');
      expect(await tasks.view(context)).toMatchObject({ saved: 0, restoring: false, unpushed: 1 });
      // 第一条恢复分支放弃全部修改：系统起名、没登记、没有版本，回到未命名
      const other = await tasks.restoreAt(branch, versions[0], '恢复到 合并：v1');
      if (!other.ok) throw new Error('restore failed');
      await tasks.discard(other.view.context);
      expect(await tasks.settleName(other.view.context)).toMatchObject({ nameSource: 'unnamed', name: '' });
    });

    it('没有可恢复的改动（目标就是本机主干头）、目标不在本机主干的历史里：零变化，回到原分支、不留新分支与本机记录（AC#5）', async () => {
      const { tasks, branch, versions } = await trunkHistory();
      const before = await snapshot(tasks, branch);
      expect(await tasks.restoreAt(branch, versions[2], '恢复到 合并：v3')).toEqual({ ok: false, reason: 'nothing' });
      expect(await snapshot(tasks, branch)).toEqual(before);
      expect(await tasks.restoreAt(branch, 'not-pulled', '恢复到 未拉取')).toEqual({
        ok: false,
        reason: 'unreachable_target'
      });
      expect(await snapshot(tasks, branch)).toEqual(before);
      expect(tasks.ledger.restoring(scope)).toBeNull();
    });

    it('恢复写入本机时出错：回到原分支、删掉新分支，原分支的修改都在，错误原样交回、可以重试（AC#6）', async () => {
      const { tasks, branch, versions, names } = await trunkHistory();
      const before = await snapshot(tasks, branch);
      Reflect.set(globalThis, testPointsKey, {
        'restore-switched': () => Promise.reject(new CollaborationError('internal', '本机写入失败'))
      });
      try {
        await expect(tasks.restoreAt(branch, versions[0], '恢复到 合并：v1')).rejects.toMatchObject({
          code: 'internal'
        });
      } finally {
        Reflect.deleteProperty(globalThis, testPointsKey);
      }
      expect(await snapshot(tasks, branch)).toEqual(before);
      expect(await names()).toEqual(['A 的一', 'A 的二', '乙二', '甲二']);
      expect(tasks.ledger.restoring(scope)).toBeNull();
      expect((await tasks.restoreAt(branch, versions[0], '恢复到 合并：v1')).ok).toBe(true);
    });

    it('新分支已建好、已切过去、尚未登记进本机记录时被打断：下次进入回到原分支，修改都在，删掉那条新分支；随后可以重新恢复（AC#10）', async () => {
      const { download, tasks, branch, versions } = await trunkHistory();
      const database = tasks.database!;
      const reached = new Promise<void>(resolve => {
        Reflect.set(globalThis, testPointsKey, {
          'restore-switched': () => {
            resolve();
            return new Promise(() => undefined);
          }
        });
      });
      try {
        void tasks.restoreAt(branch, versions[0], '恢复到 合并：v1');
        await reached;
      } finally {
        Reflect.deleteProperty(globalThis, testPointsKey);
      }
      const marker = tasks.ledger.restoring(scope);
      expect(marker).not.toBeNull();
      expect(await database.currentBranch()).toBe(marker!.branchId);
      tasks.dispose();
      opened.splice(opened.indexOf(tasks), 1);
      const again = new TeamTasks(tasks.ledger, async () => database);
      opened.push(again);
      await again.login(admin.id);
      await again.enterSpace(scope, download);
      const located = await again.locate(scope);
      expect(located).toMatchObject({ name: 'A', saved: 2 });
      expect(await database.branchIds()).not.toContain(marker!.branchId);
      expect(again.ledger.restoring(scope)).toBeNull();
      expect(again.ledger.list(admin.id).map(entry => entry.name)).not.toContain('恢复到 合并：v1');
      const retried = await again.restoreAt(located.context, versions[0], '恢复到 合并：v1');
      expect(retried.ok && retried.view).toMatchObject({ name: '恢复到 合并：v1', saved: 2 });
    });
  }
);

// 每个用例在 PGlite 上先联网推送、再离线切换几次：负载高时超过 30 秒
describe('离线开工（ADMIN-US-252）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 离线时的下发：一调用就失败，用来断言离线动作不访问网络。 */
  const offline: ExchangeDownload = async () => {
    throw new CollaborationError('network', '网络已断开');
  };
  const names = async (tasks: TeamTasks) => (await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']);

  it('离线在此设备已有的分支之间切换：新建的「盘点」、已推送过的甲与「主干」位置，各自的修改都在、不访问网络；本机没有的分支按不存在拒绝（AC#2）', async () => {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const pushed = contextOf('t');
    await tasks.prepare(pushed, await task(space, act, 't'), download);
    await create(tasks, 'AssetCategory', { name: '甲的修改' });
    // 断网之后：新建分支起点是此设备上次拉取到的主干
    const created = await tasks.createLocal(scope, '盘点', 'user');
    expect(created).toMatchObject({ registered: false, base: tasks.ledger.mainHead(scope) });
    await create(tasks, 'AssetCategory', { name: '盘点一' });
    await create(tasks, 'AssetCategory', { name: '盘点二' });
    expect((await tasks.openLocal(pushed)).saved).toBe(1);
    expect(await names(tasks)).toEqual(['甲的修改']);
    expect((await tasks.openLocal(created.context)).saved).toBe(2);
    expect((await names(tasks)).sort()).toEqual(['盘点一', '盘点二']);
    await tasks.trunk(scope);
    expect(await names(tasks)).toEqual([]);
    await expect(tasks.openLocal(contextOf('never-fetched'))).rejects.toMatchObject({ code: 'missing' });
    // 再次进入（离线冷启动）不下载：首次载入已完成
    await expect(tasks.enterSpace(scope, offline)).resolves.toEqual({ firstLoad: false });
  });

  it('离线新建、从没联网的分支：关闭后离线重开即可打开；身份过期时拒绝、联网登录后回到它；主动退出锁定之后离线打不开，联网验证后解锁；三种情形都仍是仅在此设备、没有被推送（AC#7）', async () => {
    const { space, download } = await workspace();
    const storage = memoryStorage();
    const directory = await mkdtemp(join(tmpdir(), 'offline-start-'));
    const factory = pgliteTeamFactory(assetEntities, directory);
    const first = await device(assetEntities, storage, directory, factory);
    await first.enterSpace(scope, download);
    await first.locate(scope);
    // 断网之后新建「盘点」、保存两条
    const created = await first.createLocal(scope, '盘点', 'user');
    await create(first, 'AssetCategory', { name: '盘点一' });
    await create(first, 'AssetCategory', { name: '盘点二' });
    await first.release();
    // 第一种：关闭浏览器后离线重开
    const reopened = await device(assetEntities, storage, directory, factory);
    const restored = await reopened.coldRestore(admin.id, Date.now() + 60_000, Date.now());
    expect(restored.map(entry => entry.context.taskId)).toContain(created.context.taskId);
    await reopened.enterSpace(scope, offline);
    expect(await reopened.locate(scope, { verified: false })).toMatchObject({ name: '盘点', saved: 2 });
    // 第二种：本机记下的身份过期——离线不解锁；联网登录后回到「盘点」，修改都在
    await reopened.release();
    const expired = await device(assetEntities, storage, directory, factory);
    await expect(expired.coldRestore(admin.id, 1, Date.now())).rejects.toThrow('会话已过期，请联网登录');
    await expired.enterSpace(scope, download);
    expect(await expired.locate(scope)).toMatchObject({ name: '盘点', saved: 2 });
    // 第三种：主动退出——本机记录锁定，离线冷启动不交出它、打不开；联网验证后解锁
    await expired.logout();
    const relogin = await device(assetEntities, storage, directory, factory);
    expect(await relogin.coldRestore(admin.id, Date.now() + 60_000, Date.now())).toEqual([]);
    await expect(relogin.openLocal(created.context)).rejects.toMatchObject({ code: 'locked' });
    await relogin.enterSpace(scope, download);
    expect(await relogin.locate(scope)).toMatchObject({ name: '盘点', saved: 2, registered: false });
    expect(relogin.ledger.read(created.context)).toMatchObject({ locked: false, registered: false });
    expect(space.state.tasks[created.context.taskId]).toBeUndefined();
    await relogin.logout();
    await rm(directory, { recursive: true, force: true });
  });
});

describe('本机副本自检：拉取时的检测点（ADMIN-US-236 步骤一）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 停在分支「调价」上、带一条自己的修改；另一台设备在云端合并了 `count` 个主干版本（各新增一条分类）。 */
  async function onBranch(count = 1) {
    const { space, act, download } = await workspace();
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    const other = await device();
    const heads: string[] = [];
    for (let index = 0; index < count; index++) {
      const id = `m${index}`;
      await other.prepare(contextOf(id), await task(space, act, id), download);
      await create(other, 'AssetCategory', { name: id });
      await sync(other, contextOf(id), act, id);
      heads.push(await merge(space, act, id));
    }
    return { space, download, tasks, branch, heads };
  }
  /** 注入：库切到主干镜像、经 AiaoRx 写进去（切换窗口里落到镜像上的保存），再切回原分支。 */
  async function writeOnMirror(tasks: TeamTasks, names: readonly string[], back: string) {
    await tasks.database!.switchBranch(sharedBranchId);
    for (const name of names) await create(tasks, 'AssetCategory', { name });
    await tasks.database!.switchBranch(back);
  }

  it('拉取时主干镜像有本机修改：不导入、停在主干镜像、保留拉取前的位置', async () => {
    const { download, tasks, branch } = await onBranch();
    await writeOnMirror(tasks, ['误写一', '误写二'], branch.branchId);
    const mainHead = tasks.ledger.mainHead(scope);
    const fetch = vi.fn(download);
    await expect(tasks.pullMain(branch.context, fetch)).rejects.toMatchObject({
      code: 'local-copy',
      message: '本机副本需要修复，修改没有丢',
      details: { subkind: 'mirror', cause: 'mirror-write', entryCount: 2 }
    });
    // 不导入：没读下发，本机主干头不变；库停在主干镜像上，拉取前的位置还记着
    expect(fetch).not.toHaveBeenCalled();
    expect(tasks.ledger.mainHead(scope)).toBe(mainHead);
    expect(await tasks.database!.currentBranch()).toBe(sharedBranchId);
    expect((await tasks.database!.tree.listCommits({ limit: 1 })).headCommitId).toBe(mainHead);
    expect(tasks.ledger.pullOrigin(scope)).toBe(branch.branchId);
    // 再进入：位置自检照样拦下，带上镜像上的条目数
    await expect(tasks.locate(scope)).rejects.toMatchObject({ code: 'mirror-dirty', details: { entryCount: 2 } });
  });

  it('拉取期间的保存留在工作分支上（US-332）：拉取不切到主干镜像，两页都落地，主干镜像上没有本机修改，不起误写', async () => {
    const { download, tasks, branch, heads } = await onBranch(2);
    let calls = 0;
    const paged: ExchangeDownload = async (target, after) => {
      calls++;
      const page = await download(target, after);
      if (calls === 1) {
        const cut = page.commits.findIndex(commit => commit.commitId === heads[0]);
        return { head: page.head, more: true, commits: page.commits.slice(0, cut + 1) };
      }
      // 第二页下载期间，实体页的一次保存：库一直停在「调价」上，保存落在它上面
      await create(tasks, 'AssetCategory', { name: '拉取期间的保存' });
      return page;
    };
    const pulled = await tasks.pullMain(branch.context, paged);
    expect(calls).toBe(2);
    expect(pulled.summary.versions.map(version => version.id)).toEqual([heads[1], heads[0]]);
    expect(pulled.view).toMatchObject({ name: '调价', saved: 2, behind: 2 });
    expect(tasks.ledger.mainHead(scope)).toBe(heads[1]);
    expect(await tasks.database?.currentBranch()).toBe(branch.branchId);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    const summary = await tasks.database?.tree.branchSummary(sharedBranchId);
    expect(summary?.branches.find(item => item.branchId === sharedBranchId)).toMatchObject({
      headCommitId: heads[1],
      entryCount: 0
    });
    expect((await rows(tasks, 'AssetCategory', ['name'])).map(row => row['name']).sort()).toEqual(
      ['我的修改', '拉取期间的保存'].sort()
    );
  });

  it('向主干镜像导入被拒（前像不符/不能快进/缺父/同标识不同内容/指纹不符）：留在原分支，抛出需要重新载入', async () => {
    const { database, tasks } = await memoryDevice();
    await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    database.edit('mine');
    const root = database.branches.get(sharedBranchId)!.head;
    const record = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: root, authorId: admin.id, message: '云端', changes: [] })
    );
    const remote: ExchangeDownload = async () => ({ head: record.commitId, more: false, commits: [record] });
    const rejections = [
      { ok: false, reason: 'precondition_mismatch', commitId: record.commitId },
      { ok: false, reason: 'not_fast_forward', headCommitId: root },
      { ok: false, reason: 'missing_parent', commitId: record.commitId },
      { ok: false, reason: 'commit_id_conflict', commitId: record.commitId },
      { ok: false, reason: 'fingerprint_mismatch', commitId: record.commitId }
    ] as const;
    for (const rejection of rejections) {
      vi.spyOn(database.tree, 'importCommitsToBranch').mockResolvedValueOnce(rejection as never);
      await expect(tasks.pullMain(branch.context, remote), rejection.reason).rejects.toMatchObject({
        code: 'local-copy',
        message: '本机副本与云端对不上，需要重新载入',
        details: { subkind: 'reload', cause: rejection.reason }
      });
      // 零写入：主干镜像不动，一直在原分支上、修改都在，没有拉取进行中的标记
      expect(database.branches.get(sharedBranchId)!.head).toBe(root);
      expect(await database.currentBranch()).toBe(branch.branchId);
      expect(await tasks.view(branch.context)).toMatchObject({ name: '调价', saved: 1 });
      expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    }
  });

  it('向当前分支导入 not_fast_forward 仍按分叉', async () => {
    const { database, tasks, remote, context } = await memoryDevice();
    const record = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: remote.base, authorId: admin.id, message: '远端', changes: [] })
    );
    const download: ExchangeDownload = async branch =>
      'taskId' in branch ?
        { head: record.commitId, more: false, commits: [record] }
      : { head: remote.base, more: false, commits: [] };
    const outcomes = [
      ['not_fast_forward', { code: 'conflict' }],
      ['dirty_working_tree', { code: 'dirty' }],
      ['precondition_mismatch', { code: 'local-copy', details: { subkind: 'reload' } }]
    ] as const;
    for (const [reason, expected] of outcomes) {
      vi.spyOn(database.tree, 'importCommits').mockResolvedValueOnce({
        ok: false,
        reason,
        commitId: record.commitId,
        headCommitId: remote.base
      } as never);
      await expect(
        tasks.prepare(context, { ...remote, head: record.commitId }, download),
        reason
      ).rejects.toMatchObject(expected);
      // 新建的分支没用上：切回主干镜像并删掉，账本里没有它
      expect(await database.currentBranch()).toBe(sharedBranchId);
      expect(tasks.ledger.read(context)).toBeUndefined();
    }
  });
});

describe('轻修复「搬到新分支」（ADMIN-US-236 步骤二）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /**
   * 真实团队库：主干上有「办公」「仓储」两条分类（另一台设备合并进来）；此设备停在「调价」上、带一条自己的修改；之后主干镜像上被写进
   * 新增、修改、删除各一条（切换窗口里的保存），点拉取时被拦下（库停在主干镜像上、拉取前的位置记着）。
   */
  async function misplaced(repairs = memoryRepairStore()) {
    const { space, act, download } = await workspace();
    const other = await device();
    await other.prepare(contextOf('seed'), await task(space, act, 'seed'), download);
    const office = await create(other, 'AssetCategory', { name: '办公', description: '旧说明' });
    const storage = await create(other, 'AssetCategory', { name: '仓储' });
    await sync(other, contextOf('seed'), act, '种子');
    await merge(space, act, 'seed');
    const ledger = new TaskLedger(memoryStorage());
    const factory = pgliteTeamFactory(assetEntities);
    const tasks = new TeamTasks(
      ledger,
      scope => openTeamDatabase(factory, scope, teamIdentity(scope), grantsSession(scope).session),
      () => undefined,
      repairs
    );
    opened.push(tasks);
    await tasks.login(admin.id);
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    await create(tasks, 'AssetCategory', { name: '我的修改' });
    const clean = await rows(tasks, 'AssetCategory', ['name', 'description']);
    await tasks.database!.switchBranch(sharedBranchId);
    const mainRows = await rows(tasks, 'AssetCategory', ['name', 'description']);
    const added = await create(tasks, 'AssetCategory', { name: '误写的新增', description: '新' });
    await update(tasks, 'AssetCategory', office, { description: '误写的说明' });
    await discardRecord(tasks, 'AssetCategory', storage);
    const dirtyRows = await rows(tasks, 'AssetCategory', ['name', 'description']);
    await tasks.database!.switchBranch(branch.branchId);
    await expect(tasks.pullMain(branch.context, download)).rejects.toMatchObject({ code: 'local-copy' });
    return { space, download, tasks, branch, repairs, clean, mainRows, dirtyRows, office, storage, added };
  }

  it('搬到新分支：主干镜像上的新增、修改、删除成为新分支上的未推送修改，取值逐一相同，主干镜像干净，回到原分支', async () => {
    const { download, tasks, branch, repairs, clean, mainRows, dirtyRows, office, added } = await misplaced();
    const mainHead = tasks.ledger.mainHead(scope);
    const moved = await tasks.moveMirror(scope, { schema: assetSchema, name: '找回 12月3日 10:00', verified: true });
    // 回到拉取前的「调价」，它的修改不变
    expect(moved).toMatchObject({ count: 3, name: '找回 12月3日 10:00' });
    expect(moved.view).toMatchObject({ name: '调价', saved: 1, branchId: branch.branchId });
    expect(await tasks.database!.currentBranch()).toBe(branch.branchId);
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(clean);
    // 新分支：仅在此设备、系统起名，起点是本机主干头，三项未推送的修改，数据与搬之前的主干镜像逐一相同
    const found = tasks.ledger.list(admin.id).find(entry => entry.name === '找回 12月3日 10:00')!;
    expect(found).toMatchObject({ nameSource: 'system', registered: false, base: mainHead, remoteHead: mainHead });
    const rescued = await tasks.openLocal(found.context);
    expect(rescued).toMatchObject({ saved: 3, unpushed: 0 });
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(dirtyRows);
    const kinds = (await tasks.database!.tree.diff()).entries.map(entry => [entry.entityId, entry.operation]);
    expect(kinds).toEqual(
      expect.arrayContaining([
        [added, 'insert'],
        [office, 'update']
      ])
    );
    expect(kinds.map(([, operation]) => operation).sort()).toEqual(['delete', 'insert', 'update']);
    // 主干镜像干净、数据回到本机主干头；拉取前的位置与修复包都已清掉
    await tasks.database!.switchBranch(sharedBranchId);
    expect((await tasks.database!.tree.status()).entryCount).toBe(0);
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(mainRows);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    expect(await repairs.get(scope)).toBeUndefined();
    // 之后拉取照常
    await tasks.resume(branch.context);
    await expect(tasks.pullMain(branch.context, download)).resolves.toMatchObject({ view: { name: '调价' } });
  });

  it('中途被打断（新分支已写入、主干镜像尚未放弃）：下次进入续做，修改不丢也不重复', async () => {
    const { download, tasks, branch, repairs, dirtyRows, mainRows } = await misplaced();
    const database = tasks.database!;
    // 打断在放弃之前：这一步永远不结束，像页面被关掉一样
    const discard = vi.spyOn(database.tree, 'discard').mockReturnValue(new Promise(() => undefined));
    void tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true });
    await vi.waitFor(() => expect(discard).toHaveBeenCalled(), 25_000);
    discard.mockRestore();
    const pending = await repairs.get(scope);
    expect(pending).toMatchObject({ kind: 'mirror', step: 'written', name: '找回', origin: branch.branchId });
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    // 重新打开同一工作台：同一份本机记录、本机库与修复包
    const again = new TeamTasks(
      tasks.ledger,
      async () => database,
      () => undefined,
      repairs
    );
    opened.push(again);
    await again.login(admin.id);
    await again.enterSpace(scope, download);
    expect(await again.locate(scope)).toMatchObject({ name: '调价', saved: 1 });
    expect(await repairs.get(scope)).toBeUndefined();
    // 续做完了：误写条目已解决（控制器据此撤下落盘的条目），读一次即清
    expect(again.takeSettledMirrorMove(scope)).toBe(true);
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
    const rescued = again.ledger.list(admin.id).filter(entry => entry.name === '找回');
    expect(rescued).toHaveLength(1);
    expect(await again.openLocal(rescued[0]!.context)).toMatchObject({ saved: 3 });
    expect(await rows(again, 'AssetCategory', ['name', 'description'])).toEqual(dirtyRows);
    await database.switchBranch(sharedBranchId);
    expect((await database.tree.status()).entryCount).toBe(0);
    expect(await rows(again, 'AssetCategory', ['name', 'description'])).toEqual(mainRows);
  });
});

describe('轻修复的边界（ADMIN-US-236 步骤二，内存团队库）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  const order = writeOrder(assetSchema);
  /**
   * 内存团队库（带空间锁，像一个标签页）：停在「调价」上（一条自己的修改），主干镜像上被写进两条新增分类，库停在主干镜像上、拉取前的
   * 位置记着。
   */
  async function stubbed() {
    const database = new MemoryTeamDatabase(scope);
    const repairs = memoryRepairStore();
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const tasks = new TeamTasks(
      new TaskLedger(memoryStorage()),
      async () => database,
      space => new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), 'a', locks, hub.open()),
      repairs
    );
    opened.push(tasks);
    await tasks.login(admin.id);
    await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    database.edit('mine');
    await database.switchBranch(sharedBranchId);
    await database.writeChanges(
      [
        { operation: 'insert', entity: 'AssetCategory', id: 'a', fields: { name: '甲', description: null } },
        { operation: 'insert', entity: 'AssetCategory', id: 'b', fields: { name: '乙', description: null } }
      ],
      order
    );
    tasks.ledger.setPullOrigin(scope, branch.branchId);
    return { database, repairs, tasks, branch };
  }
  const mirrorIds = (database: MemoryTeamDatabase) =>
    database.branches.get(sharedBranchId)!.entries.map(entry => entry.entityId);

  it('在独占段里执行（遮罩写明动作），结束时清撤销栈；没有编辑权时不搬，零变化', async () => {
    const { database, repairs, tasks } = await stubbed();
    const events: string[] = [];
    tasks.onSpace(event => events.push(event.type === 'busy' ? `busy:${event.operation}` : event.type));
    database.grants = ['read'];
    await expect(tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true })).rejects.toMatchObject({
      code: 'forbidden',
      message: '没有编辑权，修改放不回分支：重新载入本机副本时可以先导出再放弃'
    });
    expect(mirrorIds(database)).toEqual(['a', 'b']);
    expect(await repairs.get(scope)).toBeUndefined();
    database.grants = ['read', 'edit'];
    const resets = database.sessionResets;
    const moved = await tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true });
    expect(moved).toMatchObject({ count: 2, view: { name: '调价', saved: 1 } });
    expect(database.sessionResets).toBe(resets + 1);
    // 人已回到「调价」，新分支上的条数照样记下：退出确认与「此设备上的数据」才列得出它（ADMIN-US-234）
    expect(tasks.ledger.list(admin.id).find(entry => entry.name === '找回')).toMatchObject({ unpushed: 2 });
    // 独占段的动作名取空间锁占用表的「本机副本修复」（`repair`）：其他标签页的遮罩写明它
    expect(events).toEqual(['busy:repair', 'idle', 'busy:repair', 'idle']);
    expect(mirrorIds(database)).toEqual([]);
  });

  it('主干镜像已干净时（上次的搬动已做完）：按 stale 拒绝、写明主干镜像上已没有要搬的修改，不建新分支、不留修复包，库停回原来的位置', async () => {
    const { database, repairs, tasks, branch } = await stubbed();
    await tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true });
    const before = tasks.ledger.list(admin.id).map(entry => entry.context.taskId);
    const again = () => tasks.moveMirror(scope, { schema: assetSchema, name: '再找回', verified: true });
    // 误写条目据这条拒绝的错误码与原文认出自己已过时（`sync-workbench.ts` 的 `mirrorCleanRefusal`）
    await expect(again()).rejects.toMatchObject({ code: 'stale', message: '主干镜像上已没有要搬的修改' });
    // 切到主干镜像看过之后切回来：不把人留在镜像上（控制器随后重新定位置，回到的仍是这条分支）
    expect(await database.currentBranch()).toBe(branch.branchId);
    expect(tasks.ledger.list(admin.id).map(entry => entry.context.taskId)).toEqual(before);
    expect(mirrorIds(database)).toEqual([]);
    expect(await repairs.get(scope)).toBeUndefined();
    // 本来就停在主干镜像上（遮罩已过时）：照样拒绝，位置不动
    await database.switchBranch(sharedBranchId);
    await expect(again()).rejects.toMatchObject({ code: 'stale' });
    expect(await database.currentBranch()).toBe(sharedBranchId);
  });

  it('期间主干镜像上又有写入（捕获之后、放弃之前）：撤掉新分支与它的记录，零变化，按其他页面改动过拒绝', async () => {
    const { database, repairs, tasks } = await stubbed();
    const before = tasks.ledger.list(admin.id).map(entry => entry.context.taskId);
    const write = database.writeChanges.bind(database);
    vi.spyOn(database, 'writeChanges').mockImplementationOnce(async (changes, writeOrder) => {
      await write(changes, writeOrder);
      // 另一处写入落在主干镜像上
      const mirror = database.branches.get(sharedBranchId)!;
      mirror.entries.push({ ...mirror.entries[0]!, entityId: 'c', unitId: uuidv7() });
      mirror.workingTreeRevision++;
    });
    await expect(tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true })).rejects.toMatchObject({
      code: 'stale'
    });
    expect(mirrorIds(database)).toEqual(['a', 'b', 'c']);
    expect(tasks.ledger.list(admin.id).map(entry => entry.context.taskId)).toEqual(before);
    expect(await database.branchIds()).toHaveLength(before.length + 1);
    expect(await repairs.get(scope)).toBeUndefined();
    expect(await database.currentBranch()).toBe(sharedBranchId);
  });

  it('中途被打断（新分支建了、还没写完）：下次进入撤回到误写之前——删掉新分支与它的记录，修改都还在主干镜像上', async () => {
    const { database, repairs, tasks } = await stubbed();
    const writing = vi.spyOn(database, 'writeChanges').mockReturnValue(new Promise(() => undefined));
    void tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true });
    await vi.waitFor(() => expect(writing).toHaveBeenCalled());
    writing.mockRestore();
    const pending = (await repairs.get(scope)) as MirrorPackage;
    expect(pending.step).toBe('captured');
    expect(await database.branchIds()).toContain(pending.branchId);
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    const again = new TeamTasks(
      tasks.ledger,
      async () => database,
      () => undefined,
      repairs
    );
    opened.push(again);
    await again.login(admin.id);
    await expect(again.locate(scope)).rejects.toMatchObject({ code: 'mirror-dirty', details: { entryCount: 2 } });
    expect(mirrorIds(database)).toEqual(['a', 'b']);
    expect(await database.branchIds()).not.toContain(pending.branchId);
    expect(again.ledger.list(admin.id).some(entry => entry.name === '找回')).toBe(false);
    expect(await repairs.get(scope)).toBeUndefined();
    // 撤回不是续做完：误写条目照旧成立
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  /** 搬到一半被打断：新分支已写入、修复包记到 `written`，放弃主干镜像这一步永远不结束；交回重开同一工作台的办法。 */
  async function interrupted() {
    const setup = await stubbed();
    const { database, repairs, tasks } = setup;
    const discard = vi.spyOn(database.tree, 'discard').mockReturnValue(new Promise(() => undefined));
    void tasks.moveMirror(scope, { schema: assetSchema, name: '找回', verified: true });
    await vi.waitFor(() => expect(discard).toHaveBeenCalled(), 25_000);
    discard.mockRestore();
    const pending = (await repairs.get(scope)) as MirrorPackage;
    expect(pending.step).toBe('written');
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    const reopen = async () => {
      const again = new TeamTasks(
        tasks.ledger,
        async () => database,
        () => undefined,
        repairs
      );
      opened.push(again);
      await again.login(admin.id);
      return again;
    };
    return { ...setup, pending, mirror: database.branches.get(sharedBranchId)!, reopen };
  }

  it('进入时续做完中断的搬动（主干镜像放弃干净）：记下误写条目已解决，只对这个工作台、读一次即清，之后的定位不再记', async () => {
    const { database, branch, reopen } = await interrupted();
    const again = await reopen();
    expect(await again.locate(scope)).toMatchObject({ branchId: branch.branchId });
    expect(mirrorIds(database)).toEqual([]);
    expect(again.takeSettledMirrorMove({ ...scope, appId: 'other' })).toBe(false);
    expect(again.takeSettledMirrorMove(scope)).toBe(true);
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
    // 再定位置（跟随、重开）：没有修复包要续做，不再记
    await again.locate(scope);
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  it('续做完之后这次定位置又出错：记下的不丢，下一次定位置之后照样读到', async () => {
    const { reopen } = await interrupted();
    const again = await reopen();
    // 续做之后的一步（撤回中断的恢复）读本机记录出错
    vi.spyOn(again.ledger, 'restoring').mockImplementationOnce(() => {
      throw new Error('本机记录读不出');
    });
    await expect(again.locate(scope)).rejects.toThrow('本机记录读不出');
    await again.locate(scope);
    expect(again.takeSettledMirrorMove(scope)).toBe(true);
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  it('进入时没续做成（读修复包出错）、随后「搬到新分支」自己续做完：主干镜像已干净按 stale 拒绝，同样记下误写条目已解决，读一次即清', async () => {
    const { database, repairs, branch, reopen } = await interrupted();
    const again = await reopen();
    vi.spyOn(repairs, 'get').mockRejectedValueOnce(new Error('读不到修复包'));
    await expect(again.locate(scope)).rejects.toThrow('读不到修复包');
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
    await expect(
      again.moveMirror(scope, { schema: assetSchema, name: '再找回', verified: true })
    ).rejects.toMatchObject({
      code: 'stale',
      message: '主干镜像上已没有要搬的修改'
    });
    expect(mirrorIds(database)).toEqual([]);
    expect(await repairs.get(scope)).toBeUndefined();
    expect(await database.currentBranch()).toBe(branch.branchId);
    // 控制器随这条拒绝重新定位置，据此登记已解决（遮罩上的「搬到新分支」不经内核撤下条目的那条路）
    expect(again.takeSettledMirrorMove(scope)).toBe(true);
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  it('续做时主干镜像又有了别的写入、修复包的修改仍都在镜像上（没放弃过）：撤回新分支，修改都留在镜像上交给遮罩，不重复', async () => {
    const { database, repairs, pending, mirror, reopen } = await interrupted();
    mirror.entries.push({ ...mirror.entries[0]!, entityId: 'c', unitId: uuidv7() });
    mirror.workingTreeRevision++;
    const again = await reopen();
    await expect(again.locate(scope)).rejects.toMatchObject({ code: 'mirror-dirty', details: { entryCount: 3 } });
    expect(mirrorIds(database)).toEqual(['a', 'b', 'c']);
    expect(await database.branchIds()).not.toContain(pending.branchId);
    expect(again.ledger.list(admin.id).some(entry => entry.name === '找回')).toBe(false);
    expect(await repairs.get(scope)).toBeUndefined();
    // 撤回不是续做完：误写条目照旧成立
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  it('续做时主干镜像已放弃过、之后又写进一条：留下新分支（修改都在上面），停在镜像上交给遮罩，拉取前的位置留着', async () => {
    const { database, repairs, pending, mirror, reopen, branch } = await interrupted();
    // 放弃已经做了（修复包还没删就被打断），随后又有一次写入落在镜像上
    mirror.entries = [{ ...mirror.entries[0]!, entityId: 'c', unitId: uuidv7() }];
    mirror.workingTreeRevision += 2;
    const again = await reopen();
    await expect(again.locate(scope)).rejects.toMatchObject({ code: 'mirror-dirty', details: { entryCount: 1 } });
    expect(await repairs.get(scope)).toBeUndefined();
    expect(again.ledger.pullOrigin(scope)).toBe(branch.branchId);
    const rescued = again.ledger.list(admin.id).find(entry => entry.name === '找回')!;
    expect(rescued.branchId).toBe(pending.branchId);
    expect(database.branches.get(pending.branchId)!.entries.map(entry => entry.entityId)).toEqual(['a', 'b']);
    // 镜像上仍有本机修改：误写条目照旧成立，不记已解决
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  it('续做时主干镜像已放弃过、之后同样两条记录又被写了一次：按捕获时的条目认出放弃过，留下新分支，不因记录相同撤掉它', async () => {
    const { database, repairs, pending, mirror, reopen, branch } = await interrupted();
    // 放弃已经做了（修复包还没删就被打断），随后另一处又保存了同样两条记录：同一实体与记录标识，新的条目
    mirror.entries = mirror.entries.map(entry => ({
      ...entry,
      unitId: uuidv7(),
      patch: { name: '之后又写', description: null }
    }));
    mirror.workingTreeRevision += 2;
    const again = await reopen();
    await expect(again.locate(scope)).rejects.toMatchObject({ code: 'mirror-dirty', details: { entryCount: 2 } });
    expect(await repairs.get(scope)).toBeUndefined();
    expect(again.ledger.pullOrigin(scope)).toBe(branch.branchId);
    const rescued = again.ledger.list(admin.id).find(entry => entry.name === '找回')!;
    expect(rescued.branchId).toBe(pending.branchId);
    const kept = database.branches.get(pending.branchId)!.entries;
    expect(kept.map(entry => [entry.entityId, entry.patch?.['name']])).toEqual([
      ['a', '甲'],
      ['b', '乙']
    ]);
    // 镜像上仍有本机修改：误写条目照旧成立，不记已解决
    expect(again.takeSettledMirrorMove(scope)).toBe(false);
  });

  it('刷新后进入时被位置自检拦下（本会话没打开过「调价」）：身份联网确认过时搬完回到「调价」；离线进入时不停上去，停到「主干」位置', async () => {
    for (const verified of [true, false]) {
      const { database, repairs, tasks, branch } = await stubbed();
      const trunk = tasks.ledger.list(admin.id).find(entry => entry.nameSource === 'unnamed')!;
      tasks.dispose();
      opened.splice(opened.indexOf(tasks), 1);
      const again = new TeamTasks(
        tasks.ledger,
        async () => database,
        () => undefined,
        repairs
      );
      opened.push(again);
      await again.login(admin.id);
      await expect(again.locate(scope, { verified })).rejects.toMatchObject({ code: 'mirror-dirty' });
      const moved = await again.moveMirror(scope, { schema: assetSchema, name: '找回', verified });
      expect(moved.view.branchId, String(verified)).toBe(verified ? branch.branchId : trunk.branchId);
      expect(await database.currentBranch()).toBe(moved.view.branchId);
      expect(mirrorIds(database)).toEqual([]);
      expect(again.ledger.pullOrigin(scope)).toBeNull();
    }
  });
});

describe('团队库桩的注入：导入被拒与版本图损坏（ADMIN-US-236，内存团队库）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 停在分支「调价」上、带一条自己的修改；云端主干上多了一个版本。 */
  async function onBranch() {
    const { database, tasks } = await memoryDevice();
    await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
    await tasks.locate(scope);
    const branch = await tasks.createLocal(scope, '调价', 'user');
    database.edit('mine');
    const root = database.branches.get(sharedBranchId)!.head;
    const record = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: root, authorId: admin.id, message: '云端', changes: [] })
    );
    const remote: ExchangeDownload = async () => ({ head: record.commitId, more: false, commits: [record] });
    return { database, tasks, branch, root, record, remote };
  }

  it('注入一次前像不符（rejectNextImport）：拉取时向主干镜像导入被拒，归需要重新载入；零写入、留在原分支；只拒下一次，再拉取照常落地', async () => {
    const { database, tasks, branch, root, record, remote } = await onBranch();
    database.rejectNextImport({
      ok: false,
      reason: 'precondition_mismatch',
      commitId: record.commitId,
      unitId: uuidv7(),
      namespace: 'test',
      entity: 'Item',
      entityId: 'x',
      operation: 'update'
    });
    await expect(tasks.pullMain(branch.context, remote)).rejects.toMatchObject({
      code: 'local-copy',
      details: { subkind: 'reload', cause: 'precondition_mismatch' }
    });
    expect(database.branches.get(sharedBranchId)!.head).toBe(root);
    expect(await database.currentBranch()).toBe(branch.branchId);
    expect(await tasks.view(branch.context)).toMatchObject({ name: '调价', saved: 1 });
    await tasks.pullMain(branch.context, remote);
    expect(database.branches.get(sharedBranchId)!.head).toBe(record.commitId);
    expect(tasks.ledger.mainHead(scope)).toBe(record.commitId);
  });

  it('浏览器用例的注入点 mirror-import（ADMIN-US-230 AC#7）：返回平台的拒绝结果时不调用导入，按同一条归类抛需要重新载入、零写入、留在原分支；返回 null 或不是拒绝结果时照常导入', async () => {
    const { database, tasks, branch, root, record, remote } = await onBranch();
    const imported = vi.spyOn(database.tree, 'importCommitsToBranch');
    let outcome: unknown = { ok: false, reason: 'precondition_mismatch', commitId: 'injected' };
    Reflect.set(globalThis, testPointsKey, { 'mirror-import': () => outcome });
    try {
      await expect(tasks.pullMain(branch.context, remote)).rejects.toMatchObject({
        code: 'local-copy',
        details: { subkind: 'reload', cause: 'precondition_mismatch', commitId: 'injected' }
      });
      expect(imported).not.toHaveBeenCalled();
      expect(database.branches.get(sharedBranchId)!.head).toBe(root);
      expect(await database.currentBranch()).toBe(branch.branchId);
      expect(await tasks.view(branch.context)).toMatchObject({ name: '调价', saved: 1 });
      outcome = { ok: true };
      await tasks.pullMain(branch.context, remote);
      expect(database.branches.get(sharedBranchId)!.head).toBe(record.commitId);
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it('拉取全程不切换（US-332）：停在分支上时库一直在原分支上、版本导入非激活的主干镜像；停在「主干」位置时只切一次，到从新的本机主干头另建的分支上', async () => {
    const { database, tasks } = await memoryDevice();
    await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
    const trunk = await tasks.locate(scope);
    const root = database.branch().head;
    const first = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: root, authorId: admin.id, message: '云端一', changes: [] })
    );
    database.log.length = 0;
    const landed = await tasks.pullMain(trunk.context, async () => ({
      head: first.commitId,
      more: false,
      commits: [first]
    }));
    // 「主干」位置：不先切到主干镜像，从它的新头另建一条、切过去，删掉旧的
    expect(database.log.filter(line => /^(switch|branch|remove):/.test(line))).toEqual([
      `branch:${landed.view.branchId}@${first.commitId}`,
      `switch:${landed.view.branchId}`,
      `remove:${trunk.branchId}`
    ]);
    expect(landed.view).toMatchObject({ nameSource: 'unnamed', base: first.commitId });
    // 停在分支上：一次都不切，版本导入主干镜像，分支上的修改原样
    const branch = await tasks.createLocal(scope, '调价', 'user');
    database.edit('mine');
    const second = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: first.commitId, authorId: admin.id, message: '云端二', changes: [] })
    );
    database.log.length = 0;
    const pulled = await tasks.pullMain(branch.context, async () => ({
      head: second.commitId,
      more: false,
      commits: [second]
    }));
    expect(database.log.filter(line => line.startsWith('switch:'))).toEqual([]);
    expect(database.log).toContain(`import:${second.commitId}`);
    expect(database.branches.get(sharedBranchId)).toMatchObject({ head: second.commitId, entries: [] });
    expect(await database.currentBranch()).toBe(branch.branchId);
    expect(pulled.view).toMatchObject({ name: '调价', saved: 1, behind: 1 });
    expect(pulled.summary.versions.map(version => version.id)).toEqual([second.commitId]);
  });

  /** 停在「主干」位置（未命名、没有修改）；云端主干上多了一个版本。 */
  async function onTrunk() {
    const { database, tasks } = await memoryDevice();
    await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
    const trunk = await tasks.locate(scope);
    const root = database.branch().head;
    const record = exchangeRecordOf(
      taskCommit({ id: uuidv7(), parent: root, authorId: admin.id, message: '云端', changes: [] })
    );
    return { database, tasks, trunk, root, record };
  }

  it('停在「主干」位置拉取、下载期间保存落在这条未命名分支上（拉取不切换，US-332）：导入之后按此刻重新判定，有修改就不重建、不删分支，记录还在、计入 ↑N，随后照常保存即得名（ADMIN-US-249）', async () => {
    const { database, tasks, trunk, root, record } = await onTrunk();
    let saved = false;
    database.log.length = 0;
    const pulled = await tasks.pullMain(trunk.context, async () => {
      // 下载途中：库仍停在这条分支上、可写，本页或另一个标签页的保存照常写进它
      if (!saved) database.edit('saved-during-pull');
      saved = true;
      return { head: record.commitId, more: false, commits: [record] };
    });
    expect(database.branches.get(sharedBranchId)!.head).toBe(record.commitId);
    expect(tasks.ledger.mainHead(scope)).toBe(record.commitId);
    // 按停在分支上的落地：一次都不切、不建也不删，保存的记录留在原分支上
    expect(database.log.filter(line => /^(switch|branch|remove):/.test(line))).toEqual([]);
    expect(await database.currentBranch()).toBe(trunk.branchId);
    expect(database.branches.get(trunk.branchId)?.entries.map(entry => entry.entityId)).toEqual(['saved-during-pull']);
    expect(pulled.view).toMatchObject({ branchId: trunk.branchId, base: root, saved: 1 });
    expect(await tasks.nameOnSave(trunk.context, 'admin')).toMatchObject({
      name: 'admin的修改',
      nameSource: 'system',
      branchId: trunk.branchId,
      saved: 1
    });
  });

  it('停在「主干」位置拉取、重建时保存落进旧分支（建新分支与切过去的间隙里）：删之前核对出旧分支有修改，切回旧分支、删掉新建的空分支，有修改的分支不删', async () => {
    const { database, tasks, trunk, root, record } = await onTrunk();
    const create = database.tree.createBranchFromCommit;
    vi.spyOn(database.tree, 'createBranchFromCommit').mockImplementationOnce(async (...args) => {
      // 重新判定之后、切到新分支之前：库仍停在旧分支上，另一个标签页的保存还能写进它
      database.edit('saved-while-branching');
      return create(...args);
    });
    database.log.length = 0;
    const pulled = await tasks.pullMain(trunk.context, async () => ({
      head: record.commitId,
      more: false,
      commits: [record]
    }));
    const moves = database.log.filter(line => /^(switch|branch|remove):/.test(line));
    const fresh = moves[0].replace(/^branch:/, '').replace(/@.*$/, '');
    expect(moves).toEqual([
      `branch:${fresh}@${record.commitId}`,
      `switch:${fresh}`,
      `switch:${trunk.branchId}`,
      `remove:${fresh}`
    ]);
    expect(await database.branchIds()).not.toContain(fresh);
    expect(await database.currentBranch()).toBe(trunk.branchId);
    expect(database.branches.get(trunk.branchId)?.entries.map(entry => entry.entityId)).toEqual([
      'saved-while-branching'
    ]);
    expect(pulled.view).toMatchObject({ branchId: trunk.branchId, base: root, saved: 1 });
    expect(tasks.ledger.read(trunk.context)).toMatchObject({ branchId: trunk.branchId, base: root });
  });

  it('注入版本图损坏（corrupt）：损坏分支上存版本、放弃与导出都抛平台的 commit_graph_corrupted（带分支与版本），归需要重新载入；读状态与差异、切离照常，切回被拒', async () => {
    const { database, tasks, branch } = await onBranch();
    const head = database.branch().head;
    database.corrupt(branch.branchId);
    const reload = { subkind: 'reload', cause: 'commit_graph_corrupted', branchId: branch.branchId, commitId: head };
    const failed = async (work: () => Promise<unknown>) =>
      localCopyOf(
        await work().then(
          () => null,
          error => error
        )
      );
    expect(await failed(() => tasks.commit(branch.context, '存一版'))).toMatchObject(reload);
    expect(await failed(() => tasks.discard(branch.context))).toMatchObject(reload);
    expect(await failed(() => database.tree.exportCommits({ afterCommitId: head }))).toMatchObject(reload);
    expect(await database.tree.status()).toMatchObject({ branchId: branch.branchId, entryCount: 1 });
    expect((await database.tree.diff()).entries.map(entry => entry.entityId)).toEqual(['mine']);
    await database.switchBranch(sharedBranchId);
    expect(await failed(() => database.switchBranch(branch.branchId))).toMatchObject(reload);
    expect(await database.currentBranch()).toBe(sharedBranchId);
  });
});

describe('更新分支：本机重放与接替登记（ADMIN-US-256 步骤三、四）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /**
   * 主干上先有「办公」与「仓储」（另一台设备合并进来）。此设备在本机主干头建分支「调价」（用户起名），把办公的说明改成「我的说明」、
   * 新增「新增的」；之后另一台设备把办公的说明改成「主干的说明」、新增「主干新增」并合并，此设备拉取（分支落后 1）。
   */
  async function behindBranch(
    options: {
      readonly pushed?: boolean;
      readonly mainDescription?: string;
      /** 此设备带空间锁（像一个标签页） */
      readonly coordinate?: SpaceCoordinator;
    } = {}
  ) {
    const { space, act, download } = await workspace();
    const other = await device();
    await other.prepare(contextOf('seed'), await task(space, act, 'seed'), download);
    const office = await create(other, 'AssetCategory', { name: '办公', description: '旧说明' });
    const store = await create(other, 'AssetCategory', { name: '仓储', description: '旧仓储' });
    await sync(other, contextOf('seed'), act, '种子');
    await merge(space, act, 'seed');
    const tasks = await device(undefined, undefined, undefined, undefined, options.coordinate);
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = (await tasks.createLocal(scope, '调价', 'user')).context;
    if (options.pushed) {
      await create(tasks, 'AssetCategory', { name: '已推送的' });
      await tasks.commit(branch, '调价');
      const next = await tasks.nextUpload(branch);
      const accepted = await act(admin, { ...uploadCommand(branch.taskId, next!.upload, next!.commits) });
      await tasks.acknowledge(branch, next!.upload.operationId, String(accepted['head']), tasks.epoch);
    }
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    const fresh = await create(tasks, 'AssetCategory', { name: '新增的' });
    await other.prepare(contextOf('main-1'), await task(space, act, 'main-1'), download);
    await update(other, 'AssetCategory', office, { description: options.mainDescription ?? '主干的说明' });
    const theirs = await create(other, 'AssetCategory', { name: '主干新增' });
    await sync(other, contextOf('main-1'), act, '主干');
    await merge(space, act, 'main-1');
    await tasks.pullMain(branch, download);
    return { space, act, download, other, tasks, branch, office, store, fresh, theirs };
  }
  /** 零变化的核对口径：平台分支、当前分支、本机记录、分支状态与它上面的分类。 */
  async function snapshot(tasks: TeamTasks, context: Context) {
    return {
      branches: (await tasks.database!.branchIds()).sort(),
      current: await tasks.database!.currentBranch(),
      entries: tasks.ledger.list(admin.id),
      view: await tasks.view(context),
      rows: await rows(tasks, 'AssetCategory', ['name', 'description'])
    };
  }
  const named = (found: Record<string, unknown>[]) =>
    Object.fromEntries(found.map(row => [String(row['name']), row['description'] ?? null]));
  /** 经内存服务端发出接替登记（控制器的命令队列在单测里换成直接执行）。 */
  const sender =
    (act: ReturnType<typeof memoryCommand>) => async (command: Record<string, unknown>, operationId: string) => {
      const result = await act(admin, { ...command, operationId });
      return { kind: 'accepted' as const, head: String(result['head']) };
    };

  it('仅在此设备的分支离线更新：在本机主干头建新分支重放，名称、名称来源与未登记状态不变，原起点记下，原平台分支删除，不访问网络（AC#2）', async () => {
    const { space, tasks, branch } = await behindBranch();
    const before = tasks.ledger.read(branch)!;
    expect(before.behind).toBe(1);
    // 不访问网络：第一段没有下发接口，第二段给了发出接替登记的函数也不调用，云端修订号不变
    const revision = space.state.revision;
    const send = vi.fn<NonNullable<UpdateApplyOptions['send']>>();
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    expect(plan).toMatchObject({
      kind: 'local',
      name: '调价',
      base: before.base,
      newBase: tasks.ledger.mainHead(scope),
      mainVersions: 1,
      offline: true,
      fetched: null,
      empty: false,
      unpushed: 2
    });
    expect(plan.conflicts.map(conflict => conflict.field)).toEqual(['description']);
    // 第一段不写：分支、本机记录都没变
    expect(tasks.ledger.read(branch)).toEqual(before);
    const applied = await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
      send
    });
    expect(send).not.toHaveBeenCalled();
    expect(space.state.revision).toBe(revision);
    expect(applied.view).toMatchObject({
      context: branch,
      name: '调价',
      nameSource: 'user',
      registered: false,
      base: plan.newBase,
      remoteHead: plan.newBase,
      behind: 0,
      saved: 2,
      commits: []
    });
    const after = tasks.ledger.read(branch)!;
    expect(after).toMatchObject({ originBase: before.base, uploads: [] });
    expect(after.updating).toBeUndefined();
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    expect(await tasks.database!.branchIds()).not.toContain(before.branchId);
    expect(await tasks.database!.currentBranch()).toBe(after.branchId);
    // 最新主干加我的修改：选「用我的」的说明是我的值，主干新增的那条也在
    expect(named(await rows(tasks, 'AssetCategory', ['name', 'description']))).toEqual({
      办公: '我的说明',
      仓储: '旧仓储',
      新增的: null,
      主干新增: null
    });
  });

  it('旧应用把过长的字段存成了版本、待上传也记着，分支推不上去：放回未推送的修改，取值逐一相同；改短之后照常存版本、上传（ADMIN-US-229 AC#7）', async () => {
    const { act, tasks, branch, office, store, fresh } = await behindBranch({ pushed: true });
    const { branchId, remoteHead } = tasks.ledger.read(branch)!;
    const long = 'x'.repeat(10_001);
    await update(tasks, 'AssetCategory', store, { description: long });
    const gone = await create(tasks, 'AssetCategory', { name: '存进版本之后又删掉的' });
    const head = await commitAnyway(tasks, '旧应用存下的');
    tasks.ledger.write(branch, entry => ({
      ...entry!,
      uploads: [{ operationId: 'stuck', expectedHead: remoteHead, head, createdAt: Date.now(), register: null }]
    }));
    await discardRecord(tasks, 'AssetCategory', gone);
    await update(tasks, 'AssetCategory', office, { description: '存版本之后又改的' });
    const before = await rows(tasks, 'AssetCategory', ['name', 'description']);
    await expect(tasks.nextUpload(branch)).rejects.toMatchObject({ code: 'limit' });

    const captured = await tasks.database!.tree.status();
    const older = { ...captured, workingTreeRevision: captured.workingTreeRevision - 1 };
    // 用户核对清单之后又有修改：先不放回
    const schema = async () => assetSchema;
    expect(await tasks.reopenRefused(branch, schema, { captured: older })).toEqual({ kind: 'stale' });
    expect(await tasks.database!.currentBranch()).toBe(branchId);
    const reopened = await tasks.reopenRefused(branch, schema, { captured });
    expect(reopened).toMatchObject({
      kind: 'reopened',
      view: { context: branch, name: '调价', remoteHead, saved: 3, unpushed: 0, uploads: [] },
      status: { entryCount: 3 }
    });
    const status = await tasks.database!.tree.status();
    expect(status.branchId).not.toBe(branchId);
    expect(reopened).toMatchObject({ status });
    expect(tasks.ledger.read(branch)).toMatchObject({ unpushed: 3, uploads: [], unpushedSince: expect.any(Number) });
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(before);
    expect(before.map(row => row['id'])).toContain(fresh);
    // 再问一次没有要放回的
    expect(await tasks.reopenRefused(branch, async () => assetSchema)).toEqual({ kind: 'none' });

    await expect(tasks.commitConfirmed(branch, '说明', status, assetSchema)).rejects.toMatchObject({
      code: 'limit',
      message: expect.stringContaining('「仓储」的「说明」有 10001 个字符')
    });
    await update(tasks, 'AssetCategory', store, { description: '改短了' });
    await tasks.commit(branch, '说明', assetSchema);
    expect(await upload(tasks, branch, act)).toBeDefined();
    expect(await tasks.view(branch)).toMatchObject({ saved: 0, unpushed: 0, uploads: [] });
  });

  it('推不上去的版本要放回时，这批修改里改了名、旧名又被新建的记录用上：写不回起点，离开原分支之前就拒绝并写明，零变化；新建的改成别的名称之后放得回（ADMIN-US-229 AC#7）', async () => {
    const { tasks, branch, office, store } = await behindBranch({ pushed: true });
    await update(tasks, 'AssetCategory', store, { description: 'x'.repeat(10_001) });
    await commitAnyway(tasks, '旧应用存下的');
    await update(tasks, 'AssetCategory', store, { description: '改短了' });
    await update(tasks, 'AssetCategory', office, { name: '旧办公' });
    const taken = await create(tasks, 'AssetCategory', { name: '办公' });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    const cleared = vi.spyOn(tasks.database!, 'resetSessionState');
    const reopen = () => tasks.reopenRefused(branch, async () => assetSchema);
    await expect(reopen()).rejects.toMatchObject({
      code: 'limit',
      message: expect.stringContaining('「办公」的「分类名」用了这批修改里另一条记录让出来的取值')
    });
    expect(await snapshot(tasks, branch)).toEqual(before);
    // 改名与新建照样撤销得了：最直接的改法就是撤销它
    expect(cleared).not.toHaveBeenCalled();
    await update(tasks, 'AssetCategory', taken, { name: '新办公' });
    expect(await reopen()).toMatchObject({ kind: 'reopened', view: { saved: 4, unpushed: 0 } });
    expect(Object.keys(named(await rows(tasks, 'AssetCategory', ['name', 'description']))).sort()).toEqual(
      ['仓储', '旧办公', '新办公', '新增的', '已推送的'].sort()
    );
  });

  it.each(['改了状态、再新建一条原来状态的', '互换状态'])(
    '推不上去的版本要放回时，撞上几个字段合起来唯一的索引（%s）：离开原分支之前就拒绝并写明记录与字段，零变化；改开之后放得回（ADMIN-US-229 AC#7）',
    async what => {
      const { space, act, download } = await workspace();
      const once = { name: 'category_status' as const, properties: ['categoryId', 'status'], unique: true };
      const tasks = await device(assetEntitiesWith([], [], [once]));
      const context = contextOf('t');
      await tasks.prepare(context, await task(space, act, 't'), download);
      const categoryId = await create(tasks, 'AssetCategory', { name: '办公', description: '短' });
      const old = await create(tasks, 'Asset', { name: '旧电脑', status: '在用', categoryId });
      const spare = await create(tasks, 'Asset', { name: '备用机', status: '停用', categoryId });
      await sync(tasks, context, act, '起点');
      await update(tasks, 'AssetCategory', categoryId, { description: 'x'.repeat(10_001) });
      await commitAnyway(tasks, '旧应用存下的');
      await update(tasks, 'AssetCategory', categoryId, { description: '改短了' });
      await update(tasks, 'Asset', old, { status: '送修' });
      const swapping = what === '互换状态';
      const taken = swapping ? spare : await create(tasks, 'Asset', { name: '新电脑', status: '在用', categoryId });
      if (swapping) {
        await update(tasks, 'Asset', spare, { status: '在用' });
        await update(tasks, 'Asset', old, { status: '停用' });
      }
      await recount(tasks, context);
      const before = await snapshot(tasks, context);
      const reopen = () => tasks.reopenRefused(context, async () => assetSchema);
      const refused = await reopen().catch((error: unknown) => error);
      expect(refused).toMatchObject({
        code: 'limit',
        message: expect.stringContaining('」的「分类、状态」用了这批修改里')
      });
      expect(await snapshot(tasks, context)).toEqual(before);
      // 互换的两条都占着对方让出的取值，要都改开
      if (swapping) await update(tasks, 'Asset', old, { status: '送修' });
      await update(tasks, 'Asset', taken, { status: '借出' });
      expect(await reopen()).toMatchObject({ kind: 'reopened', view: { unpushed: 0 } });
      const statuses = (await rows(tasks, 'Asset', ['name', 'status'])).map(row => row['status']).sort();
      expect(statuses).toEqual((swapping ? ['借出', '送修'] : ['借出', '停用', '送修']).sort());
    }
  );

  it('更新分支时字段过长：合并的结果同样要存成版本，取回主干之前就拒绝并写明记录与字段，零变化（ADMIN-US-229 AC#7）', async () => {
    const { tasks, branch, store, download } = await behindBranch({ pushed: true });
    await update(tasks, 'AssetCategory', store, { description: 'x'.repeat(10_001) });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    const reads = vi.fn(download);
    await expect(tasks.prepareUpdate(branch, { download: reads, schema: assetSchema })).rejects.toMatchObject({
      code: 'limit',
      message: expect.stringContaining('「仓储」的「说明」有 10001 个字符')
    });
    expect(reads).not.toHaveBeenCalled();
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('确认前分支或主干变了：applyUpdate 抛 changed、零变化（AC#2）', async () => {
    const { tasks, branch, store } = await behindBranch();
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    await update(tasks, 'AssetCategory', store, { description: '确认之前又改了' });
    const before = await snapshot(tasks, branch);
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }]
      })
    ).rejects.toMatchObject({ code: 'changed' });
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('定向检查不通过：在主干镜像上拦下、还没建新分支，回到原分支，列表与 ↑N 不变（AC#6）', async () => {
    const { space, act, download, other, tasks, branch } = await behindBranch();
    // 我新建的分类与主干新增的分类同名
    const mine = await create(tasks, 'AssetCategory', { name: '电脑' });
    await other.prepare(contextOf('main-2'), await task(space, act, 'main-2'), download);
    const clash = await create(other, 'AssetCategory', { name: '电脑', description: '主干的电脑' });
    await sync(other, contextOf('main-2'), act, '主干二');
    await merge(space, act, 'main-2');
    await tasks.pullMain(branch, download);
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const before = await snapshot(tasks, branch);
    const refused = await tasks
      .applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'target' }]
      })
      .catch((error: unknown) => error);
    expect(refused).toMatchObject({
      code: 'update-check',
      details: {
        problems: [
          {
            recordId: mine,
            name: '电脑',
            field: 'name',
            label: '分类名',
            other: { recordId: clash, name: '电脑' }
          }
        ]
      }
    });
    expect(await snapshot(tasks, branch)).toEqual(before);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
  });

  it('新分支已写入、记录尚未改指时被打断：下次进入删掉新分支，修改都还在原分支上', async () => {
    const { download, tasks, branch } = await behindBranch();
    const entry = tasks.ledger.read(branch)!;
    const before = await rows(tasks, 'AssetCategory', ['name', 'description']);
    const database = tasks.database!;
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    // 注入点停在「新分支已写入、记录尚未改指」（update-written）：这个会话停在那里不再动库，像页面被关掉一样
    const reached = new Promise<void>(resolve => {
      Reflect.set(globalThis, testPointsKey, {
        'update-written': () => {
          resolve();
          return new Promise(() => undefined);
        }
      });
    });
    try {
      const applying = tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }]
      });
      await Promise.race([
        reached,
        applying.then(() => {
          throw new Error('更新分支没有停在 update-written');
        })
      ]);
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    // 被打断时的现场：进行中标记已记下，新分支建在本机主干头、已写入，库停在新分支上，记录仍指原分支
    const marker = tasks.ledger.read(branch)?.updating;
    expect(marker).toBeDefined();
    expect(tasks.ledger.read(branch)?.branchId).toBe(entry.branchId);
    expect(await database.currentBranch()).toBe(marker!.branchId);
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    // 重新打开同一空间：同一份本机记录与本机库
    const again = new TeamTasks(tasks.ledger, async () => database);
    opened.push(again);
    await again.login(admin.id);
    await again.enterSpace(scope, download);
    const view = await again.locate(scope);
    expect(view.context).toEqual(branch);
    expect(await database.branchIds()).not.toContain(marker!.branchId);
    expect(await database.currentBranch()).toBe(entry.branchId);
    expect(again.ledger.read(branch)?.updating).toBeUndefined();
    expect(again.ledger.pullOrigin(scope)).toBeNull();
    expect(await rows(again, 'AssetCategory', ['name', 'description'])).toEqual(before);
  });

  it('新分支已写入之后出错（注入点 update-written 抛错）：删掉新分支、回到原分支，分支、本机记录与列表都不变，错误原样交回', async () => {
    const { tasks, branch } = await behindBranch();
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const before = await snapshot(tasks, branch);
    const failure = new CollaborationError('internal', '本机写入失败');
    Reflect.set(globalThis, testPointsKey, { 'update-written': () => Promise.reject(failure) });
    try {
      await expect(
        tasks.applyUpdate(branch, plan, {
          schema: assetSchema,
          resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }]
        })
      ).rejects.toBe(failure);
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    expect(await snapshot(tasks, branch)).toEqual(before);
    expect(tasks.ledger.read(branch)?.updating).toBeUndefined();
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
  });

  it('接替被接受、接替分支的条目已写下而原分支条目还没删时被打断：下次进入删掉原条目，停在接替分支上，不切回原分支', async () => {
    const { act, tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    let marked: ReturnType<typeof tasks.ledger.read>;
    const applied = await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
      send: async (command, operationId) => {
        marked = tasks.ledger.read(branch);
        return sender(act)(command, operationId);
      }
    });
    // 被打断时的现场：接替分支的条目已写下，原分支的条目（带接替标记）与拉取进行中的标记都还在
    expect(marked!.succession?.taskId).toBe(applied.view.context.taskId);
    tasks.ledger.write(branch, () => marked!);
    tasks.ledger.setPullOrigin(scope, marked!.branchId);
    const view = await tasks.locate(scope);
    expect(view.context).toEqual(applied.view.context);
    expect(tasks.ledger.read(branch)).toBeUndefined();
    expect(await tasks.database!.currentBranch()).toBe(applied.view.branchId);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
  });

  it('独占段结束后撤销栈已清：撤销回不到更新之前', async () => {
    const { tasks, branch } = await behindBranch();
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const reset = vi.spyOn(tasks.database!, 'resetSessionState');
    await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: [{ key: plan.conflicts[0]!.key, choice: 'target' }]
    });
    expect(reset).toHaveBeenCalled();
  });

  it('更新分支的两段、确认结果与放弃都在独占段里，动作是「更新分支」（update）：其他标签页的遮罩与拒绝写明正在更新分支', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { tasks, branch } = await behindBranch({
      coordinate: space =>
        new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), 'a', locks, hub.open())
    });
    // 同一空间里的另一个标签页：只听 begin
    const begun: string[] = [];
    hub.open().addEventListener('message', ({ data }) => data.type === 'begin' && begun.push(data.operation));
    const events: string[] = [];
    tasks.onSpace(event => events.push(event.type === 'busy' ? `busy:${event.operation}` : event.type));
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: [{ key: plan.conflicts[0]!.key, choice: 'target' }]
    });
    // 待确认的接替登记已不在（幂等键对不上）时什么都不做，但同样先占「更新分支」
    expect(await tasks.adoptSuccession(branch, { operationId: 'gone', head: plan.newBase })).toBeNull();
    await tasks.dropSuccession(branch, 'gone');
    expect(events).toEqual([
      'busy:update',
      'idle',
      'busy:update',
      'idle',
      'busy:update',
      'idle',
      'busy:update',
      'idle'
    ]);
    expect(begun).toEqual(['update', 'update', 'update', 'update']);
  });

  it('更新分支的第一段是只读的独占段：它的 end 带 advanced:false（其他标签页位置没变时不清撤销栈），第二段带 advanced:true（ADMIN-US-250 撤销边界）', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { tasks, branch } = await behindBranch({
      coordinate: space =>
        new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), 'a', locks, hub.open())
    });
    // 同一空间里的另一个标签页：记下每个独占段 end 里的撤销边界
    const ends: boolean[] = [];
    hub.open().addEventListener('message', ({ data }) => {
      if (data.type === 'end' && !data.push) ends.push(data.advanced);
    });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    expect(ends).toEqual([false]);
    await tasks.applyUpdate(branch, plan, { schema: assetSchema, resolutions: mine(plan) });
    expect(ends).toEqual([false, true]);
  });

  it('已推送分支的更新：重放后存成一个版本、作者是我，接替被接受后本机记录改指接替分支并停在它上面，原平台分支保留', async () => {
    const { space, act, tasks, branch } = await behindBranch({ pushed: true });
    const original = tasks.ledger.read(branch)!;
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    expect(plan).toMatchObject({ kind: 'pushed', expectedHead: original.remoteHead, pushedVersions: 1, unpushed: 2 });
    const applied = await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
      send: sender(act)
    });
    const successorId = applied.view.context.taskId;
    expect(successorId).not.toBe(branch.taskId);
    const cloud = space.state.tasks[successorId]!;
    expect(cloud).toMatchObject({
      name: '调价',
      ownerId: admin.id,
      base: plan.newBase,
      succeededFrom: branch.taskId,
      originBase: original.base
    });
    // 云端这条分支只有 1 个版本（服务端已按 acceptChain 核对过作者与前像）：作者是我，说明写明并入了几个主干版本
    expect(applied.view.commits).toEqual([
      {
        id: cloud.head,
        parentId: plan.newBase,
        authorId: admin.id,
        message: '更新分支：并入主干的 1 个版本',
        synced: true
      }
    ]);
    expect(applied.view).toMatchObject({
      name: '调价',
      nameSource: 'user',
      registered: true,
      base: plan.newBase,
      remoteHead: cloud.head,
      unpushed: 0,
      saved: 0,
      behind: 0
    });
    expect(tasks.ledger.read(branch)).toBeUndefined();
    expect(tasks.ledger.read(applied.view.context)).toMatchObject({
      succeededFrom: branch.taskId,
      originBase: original.base
    });
    expect(await tasks.database!.currentBranch()).toBe(applied.view.branchId);
    expect(await tasks.database!.branchIds()).toContain(original.branchId);
    expect(named(await rows(tasks, 'AssetCategory', ['name', 'description']))).toEqual({
      办公: '我的说明',
      仓储: '旧仓储',
      已推送的: null,
      新增的: null,
      主干新增: null
    });
  });

  it('净变更超过单个版本的上限：平台按上限拆成几个版本，一个请求装得下的随接替登记发出，其余留在接替分支上计入 ↑N，之后的普通推送续传（C02 修订第 ④ 项）', async () => {
    const { space, act, tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const sent: number[] = [];
    // 每个版本 1 项变更、单个请求只装得下一个版本：重放的 3 项（已推送的、办公的说明、新增的）拆成 3 个版本
    Reflect.set(globalThis, testPointsKey, { 'push-max-changes': 1, 'push-max-bytes': 4096 + 1200 });
    try {
      const applied = await tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
        send: async (command, operationId) => {
          sent.push((command as { commits: unknown[] }).commits.length);
          return sender(act)(command, operationId);
        }
      });
      const successorId = applied.view.context.taskId;
      expect(applied.view.commits).toHaveLength(3);
      expect(applied.view.commits.every(commit => commit.parentId)).toBe(true);
      expect(sent).toEqual([1]);
      // 接替关系在第一批被接受时成立：云端接替分支的头是第一批的最后一个版本，其余 2 个计入 ↑N
      const cloud = space.state.tasks[successorId]!;
      expect(cloud).toMatchObject({ base: plan.newBase, succeededFrom: branch.taskId });
      expect(applied.view).toMatchObject({ remoteHead: cloud.head, unpushed: 2, saved: 0 });
      expect(applied.view.commits.at(-1)).toMatchObject({ id: cloud.head, parentId: plan.newBase, synced: true });
      // 之后的普通推送逐批续传
      for (let round = 0; round < 2; round++) {
        const next = await tasks.nextUpload(applied.view.context);
        expect(next!.commits).toHaveLength(1);
        const accepted = await act(admin, { ...uploadCommand(successorId, next!.upload, next!.commits) });
        await tasks.acknowledge(applied.view.context, next!.upload.operationId, String(accepted['head']), tasks.epoch);
      }
      expect(await tasks.nextUpload(applied.view.context)).toBeUndefined();
      expect(await tasks.view(applied.view.context)).toMatchObject({ unpushed: 0, remoteHead: applied.view.localHead });
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  });

  it.each([
    ['留在原分支上又存了修改', false],
    ['已切到别的分支', true]
  ] as const)(
    '更新分支分几批、第一批已被接受却没收到回应，%s，之后才查到结果：接替分支的本机记录写明其余几批还没推送，停在原处（ADMIN-US-256 AC#5、ADMIN-US-234）',
    async (_where, away) => {
      const { act, tasks, branch, store } = await behindBranch({ pushed: true });
      const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
      const lost = new CollaborationError('network', '网络中断');
      let head = '';
      // 每个版本 1 项变更、单个请求只装得下一个版本：重放的 3 项拆成 3 个版本，随接替登记发出 1 个
      Reflect.set(globalThis, testPointsKey, { 'push-max-changes': 1, 'push-max-bytes': 4096 + 1200 });
      try {
        await expect(
          tasks.applyUpdate(branch, plan, {
            schema: assetSchema,
            resolutions: mine(plan),
            send: async (command, operationId) => {
              head = String((await act(admin, { ...command, operationId }))['head']);
              return { kind: 'uncertain', error: lost };
            }
          })
        ).rejects.toBe(lost);
      } finally {
        Reflect.deleteProperty(globalThis, testPointsKey);
      }
      const marker = tasks.ledger.read(branch)!.succession!;
      if (away) await tasks.trunk(scope);
      else await update(tasks, 'AssetCategory', store, { description: '之后又改了' });
      const position = await tasks.database!.currentBranch();
      expect(await tasks.adoptSuccession(branch, { operationId: marker.operationId, head })).toBeNull();
      expect(tasks.ledger.read({ ...branch, taskId: marker.taskId })).toMatchObject({
        remoteHead: head,
        unpushed: 2,
        unpushedSince: expect.any(Number)
      });
      expect(await tasks.database!.currentBranch()).toBe(position);
    }
  );

  it('重放为空：不存版本，接替登记的版本链为空，接替分支头等于新起点（AC#1）', async () => {
    // 已推送的版本把办公的说明改成「同一个值」，主干之后也改成同样的值：分支的修改主干上都已有
    const { space, act, download } = await workspace();
    const other = await device();
    await other.prepare(contextOf('seed'), await task(space, act, 'seed'), download);
    const office = await create(other, 'AssetCategory', { name: '办公', description: '旧说明' });
    await sync(other, contextOf('seed'), act, '种子');
    await merge(space, act, 'seed');
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = (await tasks.createLocal(scope, '调价', 'user')).context;
    await update(tasks, 'AssetCategory', office, { description: '同一个值' });
    await tasks.commit(branch, '调价');
    const next = await tasks.nextUpload(branch);
    const accepted = await act(admin, { ...uploadCommand(branch.taskId, next!.upload, next!.commits) });
    await tasks.acknowledge(branch, next!.upload.operationId, String(accepted['head']), tasks.epoch);
    await other.prepare(contextOf('main-1'), await task(space, act, 'main-1'), download);
    await update(other, 'AssetCategory', office, { description: '同一个值' });
    await sync(other, contextOf('main-1'), act, '主干');
    await merge(space, act, 'main-1');
    await tasks.pullMain(branch, download);
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    expect(plan).toMatchObject({ kind: 'pushed', empty: true, conflicts: [] });
    const sent: Record<string, unknown>[] = [];
    const applied = await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: [],
      send: async (command, operationId) => {
        sent.push(command);
        return sender(act)(command, operationId);
      }
    });
    expect(sent).toEqual([expect.objectContaining({ type: 'succeed', commits: [], base: plan.newBase })]);
    const cloud = space.state.tasks[applied.view.context.taskId]!;
    expect(cloud).toMatchObject({ head: plan.newBase, base: plan.newBase, succeededFrom: branch.taskId });
    expect(applied.view).toMatchObject({ remoteHead: plan.newBase, saved: 0, unpushed: 0, commits: [] });
  });

  it('接替被明确拒绝：删掉新分支、回到原分支，分支、↑N 与落后数都不变', async () => {
    const { tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const before = await snapshot(tasks, branch);
    const refusal = new CollaborationError('state', '分支有进行中的变更请求：在变更请求里处理冲突，或先撤回');
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
        send: async () => ({ kind: 'refused', error: refusal })
      })
    ).rejects.toBe(refusal);
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('结果不确定：停在原分支，新分支与版本保留，原分支条目带接替标记', async () => {
    const { tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const before = await snapshot(tasks, branch);
    const lost = new CollaborationError('network', '网络中断');
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
        send: async () => ({ kind: 'uncertain', error: lost })
      })
    ).rejects.toBe(lost);
    const entry = tasks.ledger.read(branch)!;
    expect(entry.succession).toMatchObject({ base: plan.newBase });
    expect(entry.succession!.head).not.toBe(plan.newBase);
    expect(entry.updating).toBeUndefined();
    expect(await tasks.database!.currentBranch()).toBe(before.current);
    expect(await tasks.database!.branchIds()).toContain(entry.succession!.branchId);
    // 原分支上的修改一项不少，↑N 不变
    expect((await tasks.view(branch)).saved).toBe(before.view.saved);
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(before.rows);
    // 再次更新被拦下：接替登记的结果还没确认
    await expect(tasks.prepareUpdate(branch, { download: null, schema: assetSchema })).rejects.toMatchObject({
      code: 'pending'
    });
  });

  it('发出接替登记时直接抛错（服务端已接受、回执却不完整）：同结果不确定，回到原分支、清掉拉取进行中的标记，新分支与接替标记保留', async () => {
    const { tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const before = await snapshot(tasks, branch);
    const broken = new CollaborationError('internal', '服务端回执与版本不一致');
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: [{ key: plan.conflicts[0]!.key, choice: 'source' }],
        send: async () => {
          throw broken;
        }
      })
    ).rejects.toBe(broken);
    const entry = tasks.ledger.read(branch)!;
    expect(entry.succession).toMatchObject({ base: plan.newBase });
    expect(await tasks.database!.currentBranch()).toBe(before.current);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    expect(await tasks.database!.branchIds()).toContain(entry.succession!.branchId);
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(before.rows);
  });

  /** 冲突处理里唯一那处选「用我的」。 */
  const mine = (plan: UpdatePlan): Resolution[] => [{ key: plan.conflicts[0]!.key, choice: 'source' }];
  /** 已推送分支的接替登记在服务端生效、回应丢失（结果不确定）：交回云端接替分支的头与原分支条目上的接替标记。 */
  async function lostSuccession() {
    const context = await behindBranch({ pushed: true });
    const { act, tasks, branch } = context;
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const lost = new CollaborationError('network', '网络中断');
    let head = '';
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: mine(plan),
        send: async (command, operationId) => {
          head = String((await act(admin, { ...command, operationId }))['head']);
          return { kind: 'uncertain', error: lost };
        }
      })
    ).rejects.toBe(lost);
    return { ...context, plan, head, marker: tasks.ledger.read(branch)!.succession! };
  }

  it('选好之后、确认之前仅在此设备的分支被另一个标签页推送上去（已登记，分支头与工作树都没变）：applyUpdate 抛 changed、零变化，不按仅在此设备改指（AC#2）', async () => {
    const { act, tasks, branch } = await behindBranch();
    await tasks.commit(branch, '调价');
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    expect(plan.kind).toBe('local');
    // 另一个标签页的第一次推送：登记这条分支、上传那个版本
    const next = await tasks.nextUpload(branch);
    const accepted = await act(admin, { ...uploadCommand(branch.taskId, next!.upload, next!.commits) });
    await tasks.acknowledge(branch, next!.upload.operationId, String(accepted['head']), tasks.epoch);
    const before = await snapshot(tasks, branch);
    await expect(
      tasks.applyUpdate(branch, plan, { schema: assetSchema, resolutions: mine(plan) })
    ).rejects.toMatchObject({ code: 'changed' });
    expect(await snapshot(tasks, branch)).toEqual(before);
    expect(tasks.ledger.read(branch)).toMatchObject({ registered: true, remoteHead: String(accepted['head']) });
  });

  it('已推送的分支有存成了、还没上传的版本：确认框的「原来的 N 个版本」只计云端确认过的；确认之前另一个标签页把它上传了，applyUpdate 抛 changed、不发接替登记（AC#1、AC#2）', async () => {
    const { act, tasks, branch } = await behindBranch({ pushed: true });
    await tasks.commit(branch, '还没上传');
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    expect(plan).toMatchObject({ kind: 'pushed', pushedVersions: 1, unpushed: 2 });
    const next = await tasks.nextUpload(branch);
    const accepted = await act(admin, { ...uploadCommand(branch.taskId, next!.upload, next!.commits) });
    await tasks.acknowledge(branch, next!.upload.operationId, String(accepted['head']), tasks.epoch);
    const before = await snapshot(tasks, branch);
    const send = vi.fn<NonNullable<UpdateApplyOptions['send']>>();
    await expect(
      tasks.applyUpdate(branch, plan, { schema: assetSchema, resolutions: mine(plan), send })
    ).rejects.toMatchObject({ code: 'changed' });
    expect(send).not.toHaveBeenCalled();
    expect(await snapshot(tasks, branch)).toEqual(before);
  });

  it('写入新分支被本机库拒绝：删掉已建好的新分支、回到原分支，清掉写入进行中与拉取进行中的标记，列表与 ↑N 不变（AC#6）', async () => {
    const { tasks, branch } = await behindBranch();
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const before = await snapshot(tasks, branch);
    const database = tasks.database!;
    const refusal = new Error('本机库拒绝写入');
    let during: { readonly current: string; readonly updating: string | undefined } | undefined;
    vi.spyOn(database, 'writeChanges').mockImplementationOnce(async () => {
      during = { current: await database.currentBranch(), updating: tasks.ledger.read(branch)?.updating?.branchId };
      throw refusal;
    });
    await expect(tasks.applyUpdate(branch, plan, { schema: assetSchema, resolutions: mine(plan) })).rejects.toBe(
      refusal
    );
    // 拒绝发生在已建好的新分支上，写入进行中的标记指着它
    expect(during?.updating).toEqual(expect.any(String));
    expect(during?.current).toBe(during?.updating);
    expect(before.branches).not.toContain(during?.current);
    expect(await snapshot(tasks, branch)).toEqual(before);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
  });

  it('第一段不清撤销栈：只做了第一段（在冲突处理或确认框里取消）时撤销照常回到之前的编辑，第二段结束时才清（AC#1 取消零变化）', async () => {
    const { tasks, branch, download } = await behindBranch();
    const reset = vi.spyOn(tasks.database!, 'resetSessionState');
    const plan = await tasks.prepareUpdate(branch, { download, schema: assetSchema });
    expect(reset).not.toHaveBeenCalled();
    await tasks.applyUpdate(branch, plan, { schema: assetSchema, resolutions: mine(plan) });
    expect(reset).toHaveBeenCalled();
  });

  it('接替登记待确认时，另一条分支的拉取在落地途中被打断：下次进入回到那条分支，不切到带接替标记的原分支（主干镜像上的位置交给拉取续做）', async () => {
    const { tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const lost = new CollaborationError('network', '网络中断');
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: mine(plan),
        send: async () => ({ kind: 'uncertain', error: lost })
      })
    ).rejects.toBe(lost);
    const other = await tasks.createLocal(scope, '别的', 'user');
    // 被打断时的现场：在「别的」上拉取，库停在主干镜像上，拉取进行中的标记指着「别的」
    tasks.ledger.setPullOrigin(scope, other.branchId);
    await tasks.database!.switchBranch(sharedBranchId);
    const view = await tasks.locate(scope);
    expect(view.context).toEqual(other.context);
    expect(await tasks.database!.currentBranch()).toBe(other.branchId);
    expect(tasks.ledger.pullOrigin(scope)).toBeNull();
    expect(tasks.ledger.read(branch)?.succession).toMatchObject({ base: plan.newBase });
  });

  it('这条分支有没推送完的一批版本、或更新分支的结果待确认时不更新，各自写明下一步（AC#6）', async () => {
    const { tasks, branch } = await behindBranch({ pushed: true });
    await tasks.commit(branch, '还没上传');
    // 记下了待上传、却没有待确认记录（读回执失败、或被明确拒绝之后）：再推送一次就接着传这一批
    const next = await tasks.nextUpload(branch);
    await expect(tasks.prepareUpdate(branch, { download: null, schema: assetSchema })).rejects.toMatchObject({
      code: 'pending',
      message: '这条分支有一批版本还没推送完：先推送，再更新分支'
    });
    const { upload } = next!;
    tasks.ledger.writePending(scope, {
      operationId: upload.operationId,
      type: 'upload',
      branchId: branch.taskId,
      branchName: '调价',
      createdAt: upload.createdAt,
      command: null,
      range: { expectedHead: upload.expectedHead, head: upload.head },
      code: 'network',
      missing: false
    });
    await expect(tasks.prepareUpdate(branch, { download: null, schema: assetSchema })).rejects.toMatchObject({
      code: 'pending',
      message: '上次推送的结果尚未确认，先在需要处理里确认结果或重试'
    });
  });

  it('接替标记留着就有待确认记录：发出时直接抛错（没写下记录）补写一条；进入时发现只有标记（发出途中标签页被关掉）也补写，需要处理里能确认结果或放弃（AC#5）', async () => {
    const { tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const broken = new CollaborationError('internal', '服务端回执与版本不一致');
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: mine(plan),
        send: async () => {
          throw broken;
        }
      })
    ).rejects.toBe(broken);
    const marker = tasks.ledger.read(branch)!.succession!;
    const record = {
      operationId: marker.operationId,
      type: 'succeed',
      branchId: branch.taskId,
      branchName: '调价',
      createdAt: marker.createdAt,
      command: {
        type: 'succeed',
        id: marker.taskId,
        taskId: branch.taskId,
        expectedHead: plan.expectedHead,
        base: plan.newBase
      },
      range: { expectedHead: plan.newBase, head: marker.head },
      missing: false
    };
    expect(tasks.ledger.pendingRequest(scope, marker.operationId)).toEqual({ ...record, code: 'internal' });
    await expect(tasks.prepareUpdate(branch, { download: null, schema: assetSchema })).rejects.toMatchObject({
      code: 'pending',
      message: '更新分支的结果还没确认：先在「我的修改」页的需要处理里确认结果或放弃'
    });
    // 发出途中被关掉：只有标记，没有记录
    tasks.ledger.removePending(scope, marker.operationId);
    await tasks.locate(scope);
    expect(tasks.ledger.pendingRequest(scope, marker.operationId)).toEqual({ ...record, code: 'uncertain' });
  });

  it('确认结果查到接替已被接受（回应丢失）：adoptSuccession 按接替标记写接替分支的条目、删掉原条目，原分支此后没有新修改时停到接替分支上（AC#5）', async () => {
    const { space, tasks, branch, plan, head, marker } = await lostSuccession();
    expect(space.state.tasks[marker.taskId]).toMatchObject({ head, succeededFrom: branch.taskId });
    const view = await tasks.adoptSuccession(branch, { operationId: marker.operationId, head });
    expect(view).toMatchObject({
      context: { ...branch, taskId: marker.taskId },
      registered: true,
      base: plan.newBase,
      remoteHead: head,
      unpushed: 0,
      saved: 0
    });
    expect(tasks.ledger.read(branch)).toBeUndefined();
    expect(await tasks.database!.currentBranch()).toBe(marker.branchId);
    expect(named(await rows(tasks, 'AssetCategory', ['name', 'description']))).toEqual({
      办公: '我的说明',
      仓储: '旧仓储',
      已推送的: null,
      新增的: null,
      主干新增: null
    });
    // 再确认一次（另一个标签页已确认过）：标记已不在，什么都不做
    expect(await tasks.adoptSuccession(branch, { operationId: marker.operationId, head })).toBeNull();
  });

  it('确认结果查到接替已被接受，但原分支在结果不确定之后又有了修改：接替分支的条目照写，原分支的条目与修改都留着（清掉接替标记），停在原分支上；回执的头与接替标记不符时拒绝', async () => {
    const { tasks, branch, store, head, marker } = await lostSuccession();
    await expect(
      tasks.adoptSuccession(branch, { operationId: marker.operationId, head: 'other-head' })
    ).rejects.toMatchObject({ code: 'invalid' });
    await update(tasks, 'AssetCategory', store, { description: '之后又改了' });
    const original = tasks.ledger.read(branch)!;
    expect(await tasks.adoptSuccession(branch, { operationId: marker.operationId, head })).toBeNull();
    expect(tasks.ledger.read(branch)).toMatchObject({ branchId: original.branchId, registered: true });
    expect(tasks.ledger.read(branch)?.succession).toBeUndefined();
    expect(tasks.ledger.read({ ...branch, taskId: marker.taskId })).toMatchObject({
      branchId: marker.branchId,
      remoteHead: head,
      succeededFrom: branch.taskId
    });
    expect(await tasks.database!.currentBranch()).toBe(original.branchId);
    expect(named(await rows(tasks, 'AssetCategory', ['name', 'description']))['仓储']).toBe('之后又改了');
  });

  it('放弃待确认的接替登记：dropSuccession 删掉新分支、清掉接替标记，停在原分支，修改原样都在；标记已不是这一次的时什么都不做', async () => {
    const { tasks, branch, marker } = await lostSuccession();
    const before = await rows(tasks, 'AssetCategory', ['name', 'description']);
    await tasks.dropSuccession(branch, 'another-operation');
    expect(tasks.ledger.read(branch)?.succession).toEqual(marker);
    await tasks.dropSuccession(branch, marker.operationId);
    const entry = tasks.ledger.read(branch)!;
    expect(entry.succession).toBeUndefined();
    expect(await tasks.database!.branchIds()).not.toContain(marker.branchId);
    expect(await tasks.database!.currentBranch()).toBe(entry.branchId);
    expect(await rows(tasks, 'AssetCategory', ['name', 'description'])).toEqual(before);
  });

  it('重试前从本机库重新导出：successionCommits 从接替标记的新分支导出新起点之后的版本链，正是第一次发出的那个版本，导出之后回到原来的位置；服务端没收到第一次时按原幂等键与新分支标识发出被接受，同一请求再到一次得到原回执，云端只接替一次、只有一个版本（AC#5）', async () => {
    const { space, act, tasks, branch } = await behindBranch({ pushed: true });
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const lost = new CollaborationError('network', '网络中断');
    const sent: Parameters<NonNullable<UpdateApplyOptions['send']>>[] = [];
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: mine(plan),
        send: async (command, operationId) => {
          sent.push([command, operationId]);
          return { kind: 'uncertain', error: lost };
        }
      })
    ).rejects.toBe(lost);
    const [[first, operationId]] = sent;
    const marker = tasks.ledger.read(branch)!.succession!;
    expect(operationId).toBe(marker.operationId);
    const position = await tasks.database!.currentBranch();
    const replay = await tasks.successionCommits(branch, marker.operationId);
    expect(replay).toEqual({ taskId: first.id, base: plan.newBase, commits: first.commits });
    expect(replay!.commits.map(commit => commit.commitId)).toEqual([marker.head]);
    expect(await tasks.database!.currentBranch()).toBe(position);
    expect(tasks.ledger.read(branch)?.succession).toEqual(marker);
    const resent = { ...first, commits: replay!.commits, operationId };
    const accepted = await act(admin, resent);
    expect(await act(admin, resent)).toEqual(accepted);
    expect(Object.values(space.state.tasks).filter(task => task.succeededFrom === branch.taskId)).toHaveLength(1);
    expect(space.state.tasks[marker.taskId]).toMatchObject({ base: plan.newBase, head: marker.head });
    expect(space.store.record(marker.head)?.parentIds).toEqual([plan.newBase]);
    expect(await tasks.adoptSuccession(branch, { operationId, head: String(accepted['head']) })).toMatchObject({
      context: { ...branch, taskId: marker.taskId },
      remoteHead: marker.head
    });
  });

  it('服务端已接受、回应丢失之后重试：重新导出的版本链按原幂等键再发得到原回执，不产生第二条接替分支或第二个版本；新分支在本机已不是第一次发出的那个版本时 successionCommits 以 stale 拒绝、回到原来的位置；幂等键已不是这一次的时为 null（AC#5）', async () => {
    const { space, act, tasks, branch, plan, head, marker } = await lostSuccession();
    const position = await tasks.database!.currentBranch();
    const replay = await tasks.successionCommits(branch, marker.operationId);
    const again = await act(admin, {
      type: 'succeed',
      id: replay!.taskId,
      taskId: branch.taskId,
      expectedHead: plan.expectedHead,
      base: replay!.base,
      commits: replay!.commits,
      operationId: marker.operationId
    });
    expect(again['head']).toBe(head);
    expect(Object.values(space.state.tasks).filter(task => task.succeededFrom === branch.taskId)).toHaveLength(1);
    expect(space.store.record(head)?.parentIds).toEqual([plan.newBase]);
    expect(await tasks.successionCommits(branch, 'another-operation')).toBeNull();
    // 接替标记记下的头不是新分支上导出的最后一个版本
    tasks.ledger.write(branch, current => ({ ...current!, succession: { ...marker, head: marker.base } }));
    await expect(tasks.successionCommits(branch, marker.operationId)).rejects.toMatchObject({ code: 'stale' });
    expect(await tasks.database!.currentBranch()).toBe(position);
    expect(await tasks.database!.branchIds()).toContain(marker.branchId);
  });

  it('重试的重新导出也在独占段里，动作是「更新分支」（update）：其他标签页的遮罩写明正在更新分支', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const { tasks, branch } = await behindBranch({
      coordinate: space =>
        new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), 'a', locks, hub.open())
    });
    const begun: string[] = [];
    hub.open().addEventListener('message', ({ data }) => data.type === 'begin' && begun.push(data.operation));
    const events: string[] = [];
    tasks.onSpace(event => events.push(event.type === 'busy' ? `busy:${event.operation}` : event.type));
    expect(await tasks.successionCommits(branch, 'gone')).toBeNull();
    expect(events).toEqual(['busy:update', 'idle']);
    expect(begun).toEqual(['update']);
  });

  it('已推送的分支在发出接替登记之前被打断（新分支已写入、接替标记还没记下）：下次进入删掉新分支、清掉标记，原分支不变，不补写待确认记录（AC#5）', async () => {
    const { download, tasks, branch } = await behindBranch({ pushed: true });
    const entry = tasks.ledger.read(branch)!;
    const before = await rows(tasks, 'AssetCategory', ['name', 'description']);
    const database = tasks.database!;
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const send = vi.fn<NonNullable<UpdateApplyOptions['send']>>();
    const reached = new Promise<void>(resolve => {
      Reflect.set(globalThis, testPointsKey, {
        'update-written': () => {
          resolve();
          return new Promise(() => undefined);
        }
      });
    });
    try {
      const applying = tasks.applyUpdate(branch, plan, { schema: assetSchema, resolutions: mine(plan), send });
      await Promise.race([
        reached,
        applying.then(() => {
          throw new Error('更新分支没有停在 update-written');
        })
      ]);
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
    const marker = tasks.ledger.read(branch)?.updating;
    expect(marker).toBeDefined();
    expect(tasks.ledger.read(branch)?.succession).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    const again = new TeamTasks(tasks.ledger, async () => database);
    opened.push(again);
    await again.login(admin.id);
    await again.enterSpace(scope, download);
    const view = await again.locate(scope);
    expect(view.context).toEqual(branch);
    expect(await database.branchIds()).not.toContain(marker!.branchId);
    expect(again.ledger.read(branch)).toMatchObject({
      branchId: entry.branchId,
      registered: true,
      remoteHead: entry.remoteHead
    });
    expect(again.ledger.read(branch)?.updating).toBeUndefined();
    expect(again.ledger.read(branch)?.succession).toBeUndefined();
    expect(again.ledger.pendingRequests(scope)).toEqual([]);
    expect(await rows(again, 'AssetCategory', ['name', 'description'])).toEqual(before);
  });

  /**
   * 已推送分支的接替登记结果不确定（服务端没收到）之后切到「别的」，再重开页面：新会话停在「别的」上，原分支在本会话还没解锁。交回新会话、
   * 原分支、「别的」的平台分支与接替标记。
   */
  async function uncertainElsewhere() {
    const context = await behindBranch({ pushed: true });
    const { download, tasks, branch } = context;
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const lost = new CollaborationError('network', '网络中断');
    await expect(
      tasks.applyUpdate(branch, plan, {
        schema: assetSchema,
        resolutions: mine(plan),
        send: async () => ({ kind: 'uncertain', error: lost })
      })
    ).rejects.toBe(lost);
    const other = await tasks.createLocal(scope, '别的', 'user');
    const database = tasks.database!;
    const again = await session(tasks, database);
    await again.enterSpace(scope, download);
    expect((await again.locate(scope)).context).toEqual(other.context);
    return {
      ...context,
      plan,
      again,
      database,
      elsewhere: other.branchId,
      marker: again.ledger.read(branch)!.succession!
    };
  }
  /**
   * 同一份本机记录与本机库上的新会话（重开页面、或另一个不带空间锁的标签页）：任务都还没在本会话解锁。旧会话不再收尾（库只关一次）。
   */
  async function session(previous: TeamTasks, database: TeamDatabase) {
    opened.splice(opened.indexOf(previous), 1);
    const next = new TeamTasks(previous.ledger, async () => database);
    opened.push(next);
    await next.login(admin.id);
    return next;
  }

  it('结果不确定之后切到别的分支、重开页面（新会话停在别的分支上）：重试前的重新导出与确认结果的改指照常，不按已锁定拒绝、不切走当前位置（AC#5）', async () => {
    const { act, branch, plan, again, database, elsewhere, marker } = await uncertainElsewhere();
    const replay = await again.successionCommits(branch, marker.operationId);
    expect(replay).toMatchObject({ taskId: marker.taskId, base: plan.newBase });
    expect(await database.currentBranch()).toBe(elsewhere);
    const accepted = await act(admin, {
      type: 'succeed',
      id: replay!.taskId,
      taskId: branch.taskId,
      expectedHead: plan.expectedHead,
      base: replay!.base,
      commits: replay!.commits,
      operationId: marker.operationId
    });
    // 再开一个会话（另一个标签页、或又重开了一次）点「确认结果」：改指写在本机记录里，位置不动
    const third = await session(again, database);
    await third.locate(scope);
    expect(
      await third.adoptSuccession(branch, { operationId: marker.operationId, head: String(accepted['head']) })
    ).toBeNull();
    expect(third.ledger.read({ ...branch, taskId: marker.taskId })).toMatchObject({ branchId: marker.branchId });
    expect(third.ledger.read(branch)).toBeUndefined();
    expect(await database.currentBranch()).toBe(elsewhere);
  });

  it('结果不确定之后切到别的分支、重开页面：放弃照常删掉新分支、清掉标记，不按已锁定拒绝；退出时锁定的原分支仍按已锁定拒绝（AC#5）', async () => {
    const { branch, again, database, elsewhere, marker } = await uncertainElsewhere();
    again.ledger.write(branch, current => ({ ...current!, locked: true }));
    // 已锁定在进独占段之前就拒绝（同步抛出，经控制器的 async 方法成为拒绝）
    const later = <T>(work: () => Promise<T>) => Promise.resolve().then(work);
    await expect(later(() => again.dropSuccession(branch, marker.operationId))).rejects.toMatchObject({
      code: 'locked'
    });
    await expect(later(() => again.successionCommits(branch, marker.operationId))).rejects.toMatchObject({
      code: 'locked'
    });
    expect(await database.branchIds()).toContain(marker.branchId);
    again.ledger.write(branch, current => ({ ...current!, locked: false }));
    await again.dropSuccession(branch, marker.operationId);
    expect(await database.branchIds()).not.toContain(marker.branchId);
    expect(again.ledger.read(branch)?.succession).toBeUndefined();
    expect(await database.currentBranch()).toBe(elsewhere);
  });

  it('接替标记留着、待确认记录不在（发出途中标签页被关掉）而这条分支的云端头之后变了：下次进入补写的记录仍用第一次发出时的预期头，重试不会接替缺了那次推送的分支（AC#5）', async () => {
    const { branch, plan, again, marker } = await uncertainElsewhere();
    expect(marker.expectedHead).toBe(plan.expectedHead);
    // 记录没写下（发出途中被关掉），另一个标签页随后推送了原分支
    again.ledger.removePending(scope, marker.operationId);
    again.ledger.write(branch, current => ({ ...current!, remoteHead: 'pushed-later' }));
    await again.locate(scope);
    const [record] = again.ledger.pendingRequests(scope);
    expect(record).toMatchObject({ operationId: marker.operationId, type: 'succeed', branchId: branch.taskId });
    expect(record!.command).toMatchObject({ expectedHead: plan.expectedHead });
  });

  /**
   * 另一台设备（ADMIN-US-256 AC#4）：设备二在更新之前打开过已推送的「调价」（只有已推送的那个版本）；设备一（`tasks`）随后更新了它，云端
   * 登记了接替分支。`moreMain` 时设备一更新之前主干又前进了一个版本（设备二还没拉取它）。
   */
  async function updatedElsewhere(options: { readonly moreMain?: boolean } = {}) {
    const context = await behindBranch({ pushed: true });
    const { space, act, download, other, tasks, branch, office } = context;
    const second = await device();
    await second.prepare(branch, space.state.tasks[branch.taskId]!, download);
    if (options.moreMain) {
      await other.prepare(contextOf('main-2'), await task(space, act, 'main-2'), download);
      await create(other, 'AssetCategory', { name: '主干再新增' });
      await sync(other, contextOf('main-2'), act, '主干又一版');
      await merge(space, act, 'main-2');
      await tasks.pullMain(branch, download);
    }
    const plan = await tasks.prepareUpdate(branch, { download: null, schema: assetSchema });
    const applied = await tasks.applyUpdate(branch, plan, {
      schema: assetSchema,
      resolutions: mine(plan),
      send: sender(act)
    });
    const successor = space.state.tasks[applied.view.context.taskId]!;
    return { ...context, second, successor, office };
  }

  it('跟到接替分支：在接替分支起点另起并导入，原条目与平台分支删除', async () => {
    const { download, second, successor, branch } = await updatedElsewhere({ moreMain: true });
    const original = second.ledger.read(branch)!;
    // 本机主干还没有接替分支的起点：先拉取，什么都不动
    const untouched = { branches: (await second.database!.branchIds()).sort(), entries: second.ledger.list(admin.id) };
    await expect(second.followSuccessor(branch, successor, download)).rejects.toMatchObject({ code: 'behind' });
    expect({ branches: (await second.database!.branchIds()).sort(), entries: second.ledger.list(admin.id) }).toEqual(
      untouched
    );
    expect(await second.database!.currentBranch()).toBe(original.branchId);
    await second.pullMain(branch, download);
    const view = await second.followSuccessor(branch, successor, download);
    expect(view).toMatchObject({
      context: { ...branch, taskId: successor.id },
      name: '调价',
      nameSource: 'user',
      registered: true,
      base: successor.base,
      remoteHead: successor.head,
      saved: 0,
      unpushed: 0,
      behind: 0
    });
    expect(second.ledger.read(branch)).toBeUndefined();
    expect(second.ledger.read(view.context)).toMatchObject({
      succeededFrom: branch.taskId,
      originBase: successor.originBase
    });
    expect(second.ledger.read(view.context)?.updating).toBeUndefined();
    expect(second.ledger.pullOrigin(scope)).toBeNull();
    expect(await second.database!.branchIds()).not.toContain(original.branchId);
    expect(await second.database!.currentBranch()).toBe(view.branchId);
    // 列表是最新数据：最新主干加更新后的那个版本
    expect(named(await rows(second, 'AssetCategory', ['name', 'description']))).toEqual({
      办公: '我的说明',
      仓储: '旧仓储',
      已推送的: null,
      新增的: null,
      主干新增: null,
      主干再新增: null
    });
  });

  it('跟到接替分支只在这条分支此设备上没有内容时：有未推送的修改时拒绝（dirty），分支、记录与修改原样不动', async () => {
    const { download, second, successor, branch, office } = await updatedElsewhere();
    await update(second, 'AssetCategory', office, { description: '设备二的说明' });
    await recount(second, branch);
    const before = await snapshot(second, branch);
    await expect(second.followSuccessor(branch, successor, download)).rejects.toMatchObject({ code: 'dirty' });
    expect(await snapshot(second, branch)).toEqual(before);
  });

  it('搬到更新后的分支：起点取 remoteHead，取值不同的进面板，完成后修改在接替分支上未推送、原条目删除；取消零变化', async () => {
    const { download, second, successor, branch, office, store } = await updatedElsewhere();
    const original = second.ledger.read(branch)!;
    // 设备二在原分支上的两项修改：办公的说明（更新后的分支也改了，取值不同）与仓储的说明（更新后的分支没动）
    await update(second, 'AssetCategory', office, { description: '设备二的说明' });
    await update(second, 'AssetCategory', store, { description: '设备二的仓储' });
    await recount(second, branch);
    const before = await snapshot(second, branch);
    const plan = await second.prepareMoveToSuccessor(branch, successor, { download, schema: assetSchema });
    expect(plan).toMatchObject({
      taskId: branch.taskId,
      name: '调价',
      successor: { id: successor.id, base: successor.base, head: successor.head },
      count: 2,
      signature: { successorHead: successor.head }
    });
    // 共同起点是原分支在此设备上记下的云端头时的取值，不是主干或接替分支的
    expect(plan.records.base[office]?.fields['description']).toBe('旧说明');
    expect(plan.records.target[office]?.fields['description']).toBe('我的说明');
    expect(plan.conflicts.map(conflict => conflict.key)).toEqual([`${office}/description`]);
    // 准备这一段零变化：临时导入接替分支的平台分支已删掉，位置、记录与修改都没动（在冲突处理里取消即到此为止）
    expect(await snapshot(second, branch)).toEqual(before);
    expect(second.ledger.read(branch)?.updating).toBeUndefined();
    expect(second.ledger.pullOrigin(scope)).toBeNull();
    // 还有冲突没选：不动
    await expect(
      second.applyMoveToSuccessor(branch, plan, { download, schema: assetSchema, resolutions: [] })
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(await snapshot(second, branch)).toEqual(before);
    const moved = await second.applyMoveToSuccessor(branch, plan, {
      download,
      schema: assetSchema,
      resolutions: [{ key: `${office}/description`, choice: 'source' }]
    });
    expect(moved.count).toBe(2);
    expect(moved.view).toMatchObject({
      context: { ...branch, taskId: successor.id },
      name: '调价',
      registered: true,
      base: successor.base,
      remoteHead: successor.head,
      saved: 2,
      unpushed: 0
    });
    expect(second.ledger.read(branch)).toBeUndefined();
    expect(second.ledger.read(moved.view.context)).toMatchObject({ unpushed: 2, succeededFrom: branch.taskId });
    expect(await second.database!.branchIds()).not.toContain(original.branchId);
    expect(await second.database!.currentBranch()).toBe(moved.view.branchId);
    expect(named(await rows(second, 'AssetCategory', ['name', 'description']))).toEqual({
      办公: '设备二的说明',
      仓储: '设备二的仓储',
      已推送的: null,
      新增的: null,
      主干新增: null
    });
  });

  it('搬到更新后的分支：此设备已经打开过它时，搬过去之后照样放弃得了', async () => {
    const { space, download, second, successor, branch, office } = await updatedElsewhere();
    await update(second, 'AssetCategory', office, { description: '设备二的说明' });
    const opened = await second.prepare({ ...branch, taskId: successor.id }, space.state.tasks[successor.id], download);
    await second.resume(branch);
    const plan = await second.prepareMoveToSuccessor(branch, successor, { download, schema: assetSchema });
    const moved = await second.applyMoveToSuccessor(branch, plan, {
      download,
      schema: assetSchema,
      resolutions: [{ key: `${office}/description`, choice: 'source' }]
    });
    expect(moved.view.branchId).not.toBe(opened.branchId);
    expect(await second.discardUnpushed(moved.view.context)).toMatchObject({ saved: 0, unpushed: 0 });
    expect(named(await rows(second, 'AssetCategory', ['name', 'description']))).toMatchObject({ 办公: '我的说明' });
  });

  it('搬到更新后的分支：确认之前这条分支又有了修改、或更新后的分支在云端又前进了时抛 changed、零变化（调用方重算）；中途被打断时下次进入删掉新分支、修改都还在原分支上', async () => {
    const { act, download, second, successor, branch, office, store, tasks } = await updatedElsewhere();
    await update(second, 'AssetCategory', office, { description: '设备二的说明' });
    const plan = await second.prepareMoveToSuccessor(branch, successor, { download, schema: assetSchema });
    const resolutions: Resolution[] = [{ key: `${office}/description`, choice: 'source' }];
    await update(second, 'AssetCategory', store, { description: '之后又改了' });
    await recount(second, branch);
    const changed = await snapshot(second, branch);
    await expect(
      second.applyMoveToSuccessor(branch, plan, { download, schema: assetSchema, resolutions })
    ).rejects.toMatchObject({ code: 'changed' });
    expect(await snapshot(second, branch)).toEqual(changed);
    // 设备一在更新后的分支上又推送了一个版本
    const again = await second.prepareMoveToSuccessor(branch, successor, { download, schema: assetSchema });
    const successorContext = { ...branch, taskId: successor.id };
    await create(tasks, 'AssetCategory', { name: '设备一后来的' });
    await sync(tasks, successorContext, act, '后来的');
    await expect(
      second.applyMoveToSuccessor(branch, again, { download, schema: assetSchema, resolutions })
    ).rejects.toMatchObject({ code: 'changed' });
    expect(await snapshot(second, branch)).toEqual(changed);
    // 中途被打断，按本机记录续做（同更新分支的写入进行中标记）：新分支还没被任何记录引用时删掉它、回到原分支，修改都还在原分支上
    const stray = 'task/stray/interrupted';
    const original = second.ledger.read(branch)!;
    await second.database!.tree.createBranchFromCommit(stray, original.remoteHead);
    second.ledger.write(branch, current => ({ ...current!, updating: { branchId: stray } }));
    await second.locate(scope);
    expect(await second.database!.branchIds()).not.toContain(stray);
    // 进入时重新核对过身份（verifiedAt 是此刻），其余与打断之前相同
    const verified = (state: typeof changed) => ({
      ...state,
      entries: state.entries.map(entry => ({ ...entry, verifiedAt: 0 }))
    });
    expect(verified(await snapshot(second, branch))).toEqual(verified(changed));
    // 接替分支的记录已写下（指向新分支）、原记录还没删时被打断：搬已完成，删掉原记录、留在接替分支上
    const moved = await second.applyMoveToSuccessor(
      branch,
      await second.prepareMoveToSuccessor(
        branch,
        { ...successor, head: tasks.ledger.read(successorContext)!.remoteHead },
        {
          download,
          schema: assetSchema
        }
      ),
      { download, schema: assetSchema, resolutions }
    );
    second.ledger.write(branch, () => ({ ...original, updating: { branchId: moved.view.branchId } }));
    await second.locate(scope);
    expect(second.ledger.read(branch)).toBeUndefined();
    expect(second.ledger.read(successorContext)).toMatchObject({ branchId: moved.view.branchId, unpushed: 2 });
    expect(await second.database!.branchIds()).toContain(moved.view.branchId);
  });
});

describe('已合并分支上搬不动的修改：逐项选择后搬到新分支（ADMIN-US-256 步骤三，AC#7）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /**
   * 主干上先有「办公」与「仓储」（另一台设备合并进来）。此设备在本机主干头建分支「调价」、新增「已推送的」并推送（已登记），之后在调价上把
   * 办公与仓储的说明各改了一次（2 项未推送）。调价随后被合并；另一台设备再把办公的说明改成「主干的说明」并合并，此设备拉取。整批搬不动
   * （办公的说明同字段不一致）已记在本机记录里（ADMIN-US-235 的 `blocked`）。
   */
  async function mergedBranch() {
    const { space, act, download } = await workspace();
    const other = await device();
    await other.prepare(contextOf('seed'), await task(space, act, 'seed'), download);
    const office = await create(other, 'AssetCategory', { name: '办公', description: '旧说明' });
    const store = await create(other, 'AssetCategory', { name: '仓储', description: '旧仓储' });
    await sync(other, contextOf('seed'), act, '种子');
    await merge(space, act, 'seed');
    const tasks = await device();
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const branch = (await tasks.createLocal(scope, '调价', 'user')).context;
    await create(tasks, 'AssetCategory', { name: '已推送的' });
    await tasks.commit(branch, '调价');
    const next = await tasks.nextUpload(branch);
    const accepted = await act(admin, { ...uploadCommand(branch.taskId, next!.upload, next!.commits) });
    await tasks.acknowledge(branch, next!.upload.operationId, String(accepted['head']), tasks.epoch);
    await update(tasks, 'AssetCategory', office, { description: '我的说明' });
    await update(tasks, 'AssetCategory', store, { description: '我的仓储' });
    await merge(space, act, branch.taskId);
    await other.prepare(contextOf('main-1'), await task(space, act, 'main-1'), download);
    await update(other, 'AssetCategory', office, { description: '主干的说明' });
    await sync(other, contextOf('main-1'), act, '主干');
    await merge(space, act, 'main-1');
    await tasks.pullMain(branch, download);
    tasks.ledger.write(branch, current => ({
      ...current!,
      mergedMove: {
        state: 'blocked',
        problems: [{ kind: 'field', entity: 'AssetCategory', recordId: office, name: '办公', label: '说明' }]
      }
    }));
    return { space, act, download, other, tasks, branch, office, store };
  }
  /** 零变化的核对口径：平台分支、当前分支、本机记录、已合并分支的状态与它上面的分类。 */
  async function snapshot(tasks: TeamTasks, context: Context) {
    const current = await tasks.database!.currentBranch();
    return {
      branches: (await tasks.database!.branchIds()).sort(),
      current,
      entries: tasks.ledger.list(admin.id),
      view: await tasks.view(context),
      rows: await rows(tasks, 'AssetCategory', ['name', 'description'])
    };
  }
  /** 云端的分支、主干头、变更请求与修订号（不发任何命令：都不变）。 */
  const cloud = (space: WorkspaceReads) =>
    structuredClone({
      tasks: space.state.tasks,
      head: space.state.head,
      prs: space.state.prs,
      revision: space.state.revision
    });
  const named = (found: Record<string, unknown>[]) =>
    Object.fromEntries(found.map(row => [String(row['name']), row['description'] ?? null]));
  /** 本机记录里这个账号的未推送总数（退出确认与「此设备上的数据」的口径，ADMIN-US-234）。 */
  const ledgerUnpushed = (tasks: TeamTasks) =>
    tasks.ledger.list(admin.id).reduce((sum, entry) => sum + entry.unpushed, 0);
  /** 让动作停在注入点不再动库（像页面被关掉一样），到达后返回。 */
  async function interrupted(tasks: TeamTasks, point: string, start: () => Promise<unknown>) {
    const reached = new Promise<void>(resolve => {
      Reflect.set(globalThis, testPointsKey, {
        [point]: () => {
          resolve();
          return new Promise(() => undefined);
        }
      });
    });
    try {
      void start();
      await reached;
    } finally {
      Reflect.deleteProperty(globalThis, testPointsKey);
    }
  }
  /** 丢下被打断的会话，在同一个库上重新进入工作台（下次打开页面）。 */
  async function reopened(tasks: TeamTasks, database: TeamDatabase, download: ExchangeDownload) {
    tasks.dispose();
    opened.splice(opened.indexOf(tasks), 1);
    const again = new TeamTasks(tasks.ledger, async () => database);
    opened.push(again);
    await again.login(admin.id);
    await again.enterSpace(scope, download);
    return again;
  }

  it('逐项选择后搬：三方起点取已合并分支的 remoteHead，同字段不一致的 1 处进冲突处理；取消零变化；按所选写到以本机主干头为起点、仅在此设备的新分支，原分支的修改清掉、记为已搬走且已关闭，云端不变', async () => {
    const { space, tasks, branch, office, store } = await mergedBranch();
    const original = tasks.ledger.read(branch)!;
    const cloudBefore = cloud(space);
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    const plan = await tasks.prepareMergedMove(branch, { schema: assetSchema });
    expect(plan).toMatchObject({
      taskId: branch.taskId,
      name: '调价',
      count: 2,
      signature: { mainHead: tasks.ledger.mainHead(scope), branchHead: original.remoteHead }
    });
    expect(plan.touched).toEqual([office, store].sort());
    // 共同起点是本机记下的云端已确认头时的取值（合并进主干的那个版本），不是主干的
    expect(plan.records.base[office]?.fields['description']).toBe('旧说明');
    expect(plan.records.source[office]?.fields['description']).toBe('我的说明');
    expect(plan.records.target[office]?.fields['description']).toBe('主干的说明');
    expect(plan.conflicts.map(conflict => conflict.key)).toEqual([`${office}/description`]);
    // 第一段零变化：读完回到这条分支，位置、记录与修改都没动（在冲突处理里取消即到此为止）
    expect(await snapshot(tasks, branch)).toEqual(before);
    // 还有冲突没选：不动
    const options = { schema: assetSchema, name: '调价（合并后的修改）', others: [] };
    await expect(tasks.applyMergedMove(branch, plan, { ...options, resolutions: [] })).rejects.toMatchObject({
      code: 'invalid'
    });
    expect(await snapshot(tasks, branch)).toEqual(before);
    const moved = await tasks.applyMergedMove(branch, plan, {
      ...options,
      resolutions: [{ key: `${office}/description`, choice: 'source' }]
    });
    const mainHead = tasks.ledger.mainHead(scope);
    expect(moved.move).toEqual({
      state: 'moved',
      taskId: moved.view!.context.taskId,
      name: '调价（合并后的修改）',
      count: 2,
      dismissed: true
    });
    // 停在新分支上：以本机主干头为起点、仅在此设备、用户起名，2 项修改未推送
    expect(moved.view).toMatchObject({
      name: '调价（合并后的修改）',
      nameSource: 'user',
      registered: false,
      base: mainHead,
      remoteHead: mainHead,
      saved: 2
    });
    expect(await tasks.database!.currentBranch()).toBe(moved.view!.branchId);
    // 列表是最新主干加这 2 项修改：选了「用我的」的办公是我的说明，已合并进主干的「已推送的」也在
    expect(named(await rows(tasks, 'AssetCategory', ['name', 'description']))).toEqual({
      办公: '我的说明',
      仓储: '我的仓储',
      已推送的: null
    });
    // 已合并的分支：修改清掉、不再计未推送，记为已搬走且已关闭（条目随之消失）；进行中标记已清
    expect(tasks.ledger.read(branch)).toMatchObject({ unpushed: 0, mergedMove: moved.move, registered: true });
    expect(tasks.ledger.read(branch)?.carrying).toBeUndefined();
    // 不发任何命令：已合并的分支、它的变更请求与主干都不变，云端没有新分支、没有接替
    expect(cloud(space)).toEqual(cloudBefore);
    expect(space.state.tasks[moved.move.taskId]).toBeUndefined();
    // 再来一次（另一个标签页的旧计划）：已搬走，不再搬，不产生第二条新分支
    await expect(
      tasks.applyMergedMove(branch, plan, { ...options, name: '又一条', resolutions: [] })
    ).rejects.toMatchObject({ code: 'stale' });
    expect(tasks.ledger.list(admin.id).filter(entry => entry.name.startsWith('调价（合并后的修改）'))).toHaveLength(1);
    // 切回已合并的分支：工作树已放弃（修改只在新分支上一份）
    expect(await tasks.resume(branch)).toMatchObject({ saved: 0 });
  });

  it('写入失败时删掉新分支、原分支修改都在：位置、本机记录与搬不动的条目都不变（零变化）', async () => {
    const { space, tasks, branch, office } = await mergedBranch();
    const plan = await tasks.prepareMergedMove(branch, { schema: assetSchema });
    await recount(tasks, branch);
    const before = await snapshot(tasks, branch);
    const cloudBefore = cloud(space);
    const refusal = new Error('本机库拒绝写入');
    const writes = vi.spyOn(tasks.database!, 'writeChanges').mockRejectedValueOnce(refusal);
    await expect(
      tasks.applyMergedMove(branch, plan, {
        schema: assetSchema,
        name: '调价（合并后的修改）',
        others: [],
        resolutions: [{ key: `${office}/description`, choice: 'source' }]
      })
    ).rejects.toBe(refusal);
    expect(writes).toHaveBeenCalledOnce();
    expect(await snapshot(tasks, branch)).toEqual(before);
    expect(tasks.ledger.read(branch)?.mergedMove).toMatchObject({ state: 'blocked' });
    expect(cloud(space)).toEqual(cloudBefore);
  });

  it('不停在这条分支上时：读与写都切过去做，第一段零变化，搬完回到原来的位置；新分支仅在此设备、它的 ↑N 记进本机记录（此设备的未推送总数不变）、可以离线打开', async () => {
    const { tasks, branch, office } = await mergedBranch();
    // 回到「主干」位置（工作分支），已合并的分支留在本机记录里
    const trunk = await tasks.trunk(scope);
    expect(ledgerUnpushed(tasks)).toBe(2);
    const before = await snapshot(tasks, trunk.context);
    const plan = await tasks.prepareMergedMove(branch, { schema: assetSchema });
    expect(plan.conflicts.map(conflict => conflict.key)).toEqual([`${office}/description`]);
    expect(await snapshot(tasks, trunk.context)).toEqual(before);
    const moved = await tasks.applyMergedMove(branch, plan, {
      schema: assetSchema,
      name: '调价（合并后的修改）',
      others: [],
      resolutions: [{ key: `${office}/description`, choice: 'source' }]
    });
    // 位置不变：仍在「主干」位置，没有交回新分支的状态
    expect(moved.view).toBeNull();
    expect(await tasks.database!.currentBranch()).toBe(trunk.branchId);
    expect(tasks.ledger.read(branch)).toMatchObject({ unpushed: 0, mergedMove: moved.move });
    const created = { ...branch, taskId: moved.move.taskId };
    expect(tasks.ledger.read(created)).toMatchObject({ name: '调价（合并后的修改）', registered: false });
    // 新分支不是当前分支，内核不会替它重算 ↑N：退出确认、「此设备上的数据」与分支菜单只读本机记录，搬完时就记下这 2 项
    expect(tasks.ledger.read(created)).toMatchObject({ unpushed: 2, unpushedSince: expect.any(Number) });
    expect(ledgerUnpushed(tasks)).toBe(2);
    // 之后能打开它（本会话已解锁），2 项修改在上面
    const reopened = await tasks.openLocal(created);
    expect(reopened).toMatchObject({ saved: 2, registered: false, base: tasks.ledger.mainHead(scope) });
    expect(named(await rows(tasks, 'AssetCategory', ['name', 'description']))).toMatchObject({
      办公: '我的说明',
      仓储: '我的仓储'
    });
  });

  it('新分支写入之后被打断：下次进入补做放弃、记为已搬走（条目改为写明搬到哪条分支，不自行关闭），修改只在新分支上一份（不重复也不丢）', async () => {
    const { download, tasks, branch, office } = await mergedBranch();
    const plan = await tasks.prepareMergedMove(branch, { schema: assetSchema });
    const database = tasks.database!;
    // 注入点停在「新分支已写入」（同 ADMIN-US-273 的带走）：这个会话停在那里不再动库，像页面被关掉一样
    await interrupted(tasks, 'carry-written', () =>
      tasks.applyMergedMove(branch, plan, {
        schema: assetSchema,
        name: '调价（合并后的修改）',
        others: [],
        resolutions: [{ key: `${office}/description`, choice: 'source' }]
      })
    );
    const marker = tasks.ledger.read(branch)?.carrying;
    expect(marker).toMatchObject({ count: 2 });
    expect(marker?.origin).toBeUndefined();
    expect(tasks.ledger.read(branch)?.mergedMove).toMatchObject({ state: 'blocked' });
    const again = await reopened(tasks, database, download);
    const located = await again.locate(scope);
    // 停到新分支上，2 项修改在它上面；已合并分支上清掉，条目记为已搬走、写明搬到哪条分支（不自行关闭：没看到搬完的结果，承接的通知
    // 等用户关闭条目时才标为已读，同 ADMIN-US-235 的同一事件只进一个入口）
    expect(located).toMatchObject({
      name: '调价（合并后的修改）',
      registered: false,
      saved: 2,
      branchId: marker!.branchId
    });
    expect(again.ledger.read(branch)).toMatchObject({ unpushed: 0 });
    expect(again.ledger.read(branch)?.mergedMove).toEqual({
      state: 'moved',
      taskId: marker!.taskId,
      name: '调价（合并后的修改）',
      count: 2
    });
    expect(again.ledger.read(branch)?.carrying).toBeUndefined();
    expect(again.ledger.list(admin.id).filter(entry => entry.name === '调价（合并后的修改）')).toHaveLength(1);
    expect(ledgerUnpushed(again)).toBe(2);
  });

  it('从别的位置发起、新分支写入之后被打断：下次进入补做放弃并回到原来的位置，新分支的 ↑N 记进它的本机记录', async () => {
    const { download, tasks, branch, office } = await mergedBranch();
    const trunk = await tasks.trunk(scope);
    const plan = await tasks.prepareMergedMove(branch, { schema: assetSchema });
    const database = tasks.database!;
    await interrupted(tasks, 'carry-written', () =>
      tasks.applyMergedMove(branch, plan, {
        schema: assetSchema,
        name: '调价（合并后的修改）',
        others: [],
        resolutions: [{ key: `${office}/description`, choice: 'source' }]
      })
    );
    const marker = tasks.ledger.read(branch)?.carrying;
    expect(marker).toMatchObject({ count: 2 });
    const again = await reopened(tasks, database, download);
    const located = await again.locate(scope);
    // 回到发起时的「主干」位置，不停到新分支、更不停到已合并（推送停用、分支菜单里切不过去）的那条上
    expect(located.branchId).toBe(trunk.branchId);
    expect(await database.currentBranch()).toBe(trunk.branchId);
    const created = { ...branch, taskId: marker!.taskId };
    expect(again.ledger.read(created)).toMatchObject({ name: '调价（合并后的修改）', registered: false, unpushed: 2 });
    expect(again.ledger.read(branch)).toMatchObject({ unpushed: 0, mergedMove: { state: 'moved', count: 2 } });
    expect(again.ledger.read(branch)?.carrying).toBeUndefined();
    expect(ledgerUnpushed(again)).toBe(2);
    expect(await again.openLocal(created)).toMatchObject({ saved: 2, branchId: marker!.branchId });
    // 发起时的位置记在进行中标记上（本机记录，页面关掉也在）
    expect(marker?.origin).toBe(trunk.branchId);
  });

  it('从别的位置发起、新分支没写完就被打断：下次进入删掉新分支并回到原来的位置，修改原样留在已合并的分支上、仍是搬不动', async () => {
    const { download, tasks, branch, office } = await mergedBranch();
    const trunk = await tasks.trunk(scope);
    const plan = await tasks.prepareMergedMove(branch, { schema: assetSchema });
    const database = tasks.database!;
    // 写入新分支的途中页面被关掉：这个会话停在写入里不再动库，新分支已建、条目数还不够
    const writing = new Promise<void>(resolve => {
      vi.spyOn(database, 'writeChanges').mockImplementationOnce(() => {
        resolve();
        return new Promise(() => undefined);
      });
    });
    void tasks.applyMergedMove(branch, plan, {
      schema: assetSchema,
      name: '调价（合并后的修改）',
      others: [],
      resolutions: [{ key: `${office}/description`, choice: 'source' }]
    });
    await writing;
    vi.mocked(database.writeChanges).mockRestore();
    const marker = tasks.ledger.read(branch)?.carrying;
    expect(marker).toMatchObject({ count: 2 });
    const again = await reopened(tasks, database, download);
    const located = await again.locate(scope);
    expect(located.branchId).toBe(trunk.branchId);
    expect(await database.branchIds()).not.toContain(marker!.branchId);
    expect(again.ledger.read({ ...branch, taskId: marker!.taskId })).toBeUndefined();
    expect(again.ledger.read(branch)).toMatchObject({ unpushed: 2, mergedMove: { state: 'blocked' } });
    expect(again.ledger.read(branch)?.carrying).toBeUndefined();
    // 2 项修改原样在已合并的分支上：还能再逐项选择后搬（第一段只读，读完仍在原来的位置）
    expect(await again.prepareMergedMove(branch, { schema: assetSchema })).toMatchObject({ count: 2 });
    expect(await database.currentBranch()).toBe(trunk.branchId);
    expect(marker?.origin).toBe(trunk.branchId);
  });
});

describe('本页的独占段与遮罩（ADMIN-US-250 AC#3，内存团队库）', () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  /** 一个带空间锁的标签页（内存团队库），已进入空间、确定了位置；同一空间里另一个只旁听、不回执的通道记下收到的消息类型。 */
  async function tab() {
    const database = new MemoryTeamDatabase(scope);
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const name = JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    const tasks = new TeamTasks(
      new TaskLedger(memoryStorage()),
      async () => database,
      space => new SpaceLock(JSON.stringify([space.userId, space.teamId, space.appId]), 'a', locks, hub.open())
    );
    opened.push(tasks);
    await tasks.login(admin.id);
    await tasks.enterSpace(scope, async () => ({ head: database.branch().head, more: false, commits: [] }));
    await tasks.locate(scope);
    const order: string[] = [];
    hub.open().addEventListener('message', ({ data }) => order.push(data.type));
    tasks.onSpace(event => order.push(event.type === 'busy' ? `busy:${event.operation}` : event.type));
    return { database, locks, hub, name, tasks, order };
  }

  it('拿到锁就通知本页起遮罩（busy），不等在场标签页的回执：busy 在 begin 发出之前，idle 在 end 之后', async () => {
    const { tasks, order } = await tab();
    // 旁听的通道不回执：本页的 begin 要等满回执上限，遮罩在等之前已经起了；end 的回执同样等满，遮罩等放了锁才撤
    await tasks.trunk(scope);
    expect(order).toEqual(['busy:switch', 'begin', 'end', 'idle']);
  });

  it('撤遮罩在放锁之后：只有本页、end 的回执要等满上限时，遮罩一撤就能再起一个独占段，不按「另一个标签页正在…」拒绝', async () => {
    const { tasks, order } = await tab();
    let again: Promise<unknown> | undefined;
    tasks.onSpace(event => {
      if (event.type === 'idle' && !again) again = tasks.trunk(scope);
    });
    await tasks.trunk(scope);
    await again;
    expect(order).toEqual(['busy:switch', 'begin', 'end', 'idle', 'busy:switch', 'begin', 'end', 'idle']);
  });

  it('遮罩在每条路上都撤下：独占段里出错时照样 idle；拿不到锁（另一个标签页占着）时不起遮罩，按 running 拒绝', async () => {
    const { database, locks, hub, name, tasks, order } = await tab();
    vi.spyOn(database, 'branchIds').mockRejectedValueOnce(new Error('读不到分支'));
    await expect(tasks.trunk(scope)).rejects.toThrow('读不到分支');
    expect(order).toEqual(['busy:switch', 'begin', 'end', 'idle']);
    // 另一个标签页正在拉取：本页拿不到锁，不起遮罩、不发 begin
    const other = new SpaceLock(name, 'b', locks, hub.open());
    let release: () => void = () => undefined;
    const pulling = other.exclusive('pull', () => new Promise<void>(resolve => (release = resolve)));
    await vi.waitFor(() => expect(order).toContain('remote'));
    order.length = 0;
    await expect(tasks.trunk(scope)).rejects.toMatchObject({ code: 'running', message: '另一个标签页正在拉取' });
    expect(order).toEqual([]);
    release();
    await pulling;
    other.close();
  });
  it('排队等锁的进入在让出工作台之后不再执行：不重新开库、不占「库开着」锁，按 cancelled 拒绝（ADMIN-US-234 AC#6）', async () => {
    const { locks, hub, name, tasks, order } = await tab();
    const other = new SpaceLock(name, 'b', locks, hub.open());
    let release: () => void = () => undefined;
    const pulling = other.exclusive('pull', () => new Promise<void>(resolve => (release = resolve)));
    await vi.waitFor(() => expect(order).toContain('remote'));
    const entering = tasks.locate(scope);
    const outcome = entering.then(
      () => null,
      (error: unknown) => error
    );
    await vi.waitFor(() => expect(tasks.pending).toBe(true));
    await tasks.release();
    release();
    await pulling;
    other.close();
    expect(await outcome).toMatchObject({ code: 'cancelled' });
    expect(tasks.database).toBeUndefined();
    expect(tasks.pending).toBe(false);
    const free = await locks.request(openLockName(name), { mode: 'exclusive', ifAvailable: true }, lock => !!lock);
    expect(free).toBe(true);
  });
});

describe('重修复「重新载入本机副本」（ADMIN-US-236 步骤二，真实团队库）', { timeout: 120_000 }, () => {
  const scope = { userId: admin.id, teamId: 'team', appId: 'assets' };
  const fields = ['name', 'description'];
  /**
   * 主干上有「办公」「仓储」两条分类（另一台设备合并进来）。此设备：分支甲已推送过，另有 2 条未推送的修改（一条存成了版本还没上传，
   * 一条在工作树里）；分支乙仅在此设备、有 3 条修改；分支丙仅在此设备、我起过名、没有修改。当前在分支甲上。移除本机副本用换一份
   * 全新的内存库表示（同一份修复包与本机记录）。
   */
  async function damaged() {
    const { space, act, download } = await workspace();
    const other = await device();
    await other.prepare(contextOf('seed'), await task(space, act, 'seed'), download);
    const office = await create(other, 'AssetCategory', { name: '办公', description: '旧说明' });
    const storage = await create(other, 'AssetCategory', { name: '仓储', description: '仓储说明' });
    await sync(other, contextOf('seed'), act, '种子');
    await merge(space, act, 'seed');
    const ledger = new TaskLedger(memoryStorage());
    const repairs = memoryRepairStore();
    const copy = { factory: pgliteTeamFactory(assetEntities) };
    const tasks = new TeamTasks(
      ledger,
      s => openTeamDatabase(copy.factory, s, teamIdentity(s), grantsSession(s).session),
      () => undefined,
      repairs
    );
    opened.push(tasks);
    await tasks.login(admin.id);
    await tasks.enterSpace(scope, download);
    await tasks.locate(scope);
    const a = await tasks.prepare(contextOf('a'), await task(space, act, 'a'), download);
    await create(tasks, 'AssetCategory', { name: '已推送' });
    await sync(tasks, contextOf('a'), act, '甲的第一版');
    await update(tasks, 'AssetCategory', office, { description: '甲改的说明' });
    await tasks.commit(contextOf('a'), '甲的本机版本');
    await create(tasks, 'AssetCategory', { name: '甲的新增', description: '新' });
    const aRows = await rows(tasks, 'AssetCategory', fields);
    const b = await tasks.createLocal(scope, '乙', 'user');
    await create(tasks, 'AssetCategory', { name: '乙一' });
    await create(tasks, 'AssetCategory', { name: '乙二' });
    await update(tasks, 'AssetCategory', storage, { description: '乙改的' });
    const bRows = await rows(tasks, 'AssetCategory', fields);
    const c = await tasks.createLocal(scope, '丙', 'user');
    await tasks.resume(a.context);
    /** 移除本机副本：关库、换一份全新的库，清掉这个工作台的本机记录（修复包保留）。 */
    const remove = async () => {
      await tasks.release();
      copy.factory = pgliteTeamFactory(assetEntities);
      ledger.removeWorkbench(scope);
    };
    return { space, act, download, tasks, ledger, repairs, a, b, c, aRows, bRows, office, storage, remove };
  }

  it('导出：逐条有未推送修改的分支读出净变化（含存成版本没上传的），起过名、没有修改的分支只记名称与起点；读完回到原位置，计数不变', async () => {
    const { tasks, a, b, c, office, storage } = await damaged();
    const exported = await tasks.exportReload(scope, { schema: assetSchema, mirrorName: () => '找回' });
    expect(exported.origin).toBe('a');
    expect(exported.unreadable).toEqual([]);
    const byName = Object.fromEntries(exported.branches.map(branch => [branch.name, branch]));
    expect(Object.keys(byName).sort()).toEqual(['a', '丙', '乙']);
    expect(byName['a']).toMatchObject({ taskId: 'a', registered: true, base: a.base, mirror: false });
    expect(byName['a']!.records.map(record => [record.operation, record.name]).sort()).toEqual([
      ['insert', '甲的新增'],
      ['update', '办公']
    ]);
    expect(byName['a']!.records.find(record => record.recordId === office)).toMatchObject({
      fields: ['description'],
      before: { description: '旧说明' },
      after: { description: '甲改的说明' }
    });
    expect(byName['乙']).toMatchObject({ taskId: b.context.taskId, registered: false, base: b.base });
    expect(byName['乙']!.records).toHaveLength(3);
    expect(byName['乙']!.records.find(record => record.recordId === storage)?.after).toEqual({ description: '乙改的' });
    expect(byName['丙']).toMatchObject({ taskId: c.context.taskId, nameSource: 'user', records: [] });
    // 下载用的清单只有有修改的分支，格式同 ADMIN-US-234
    expect(exported.lists.map(list => [list.name, list.rows.length]).sort()).toEqual([
      ['a', 2],
      ['乙', 3]
    ]);
    expect(await tasks.database!.currentBranch()).toBe(a.branchId);
    expect(await tasks.view(a.context)).toMatchObject({ saved: 1, unpushed: 1 });
  });

  it('移除并重新载入之后放回：已推送的分支从云端取回并带着未推送的修改，仅在此设备的在原起点重建并带着修改，没修改的起过名的分支名称不变；位置回到原分支（AC#4、AC#11）', async () => {
    const { download, tasks, b, c, aRows, bRows, remove } = await damaged();
    const exported = await tasks.exportReload(scope, { schema: assetSchema, mirrorName: () => '找回' });
    await remove();
    expect(await tasks.enterSpace(scope, download)).toEqual({ firstLoad: true });
    for (const branch of exported.branches) {
      const plan = await tasks.planReload(scope, branch, { schema: assetSchema, download, abandoned: false });
      expect(plan.checks.every(check => check.state === 'restored')).toBe(true);
      await tasks.writeReload(scope, branch, plan.changes, assetSchema);
      // 可重入：再写一次不重复
      await tasks.writeReload(scope, branch, plan.changes, assetSchema);
    }
    await tasks.returnTo(scope, exported.origin);
    const view = await tasks.locate(scope);
    // 没有停在上面的乙也记着条数：退出确认与「此设备上的数据」才列得出它（ADMIN-US-234）
    expect(tasks.ledger.read(b.context)).toMatchObject({ unpushed: 3, unpushedSince: expect.any(Number) });
    expect(tasks.ledger.read(c.context)).toMatchObject({ unpushed: 0 });
    // 甲：2 条未推送的修改都回来了（存成版本没上传的那条成为普通修改）
    expect(view).toMatchObject({ name: 'a', registered: true, saved: 2, unpushed: 0 });
    expect(await rows(tasks, 'AssetCategory', fields)).toEqual(aRows);
    expect(tasks.ledger.read(b.context)).toMatchObject({
      name: '乙',
      nameSource: 'user',
      base: b.base,
      registered: false
    });
    expect(await tasks.openLocal(b.context)).toMatchObject({ saved: 3 });
    expect(await rows(tasks, 'AssetCategory', fields)).toEqual(bRows);
    expect(tasks.ledger.read(c.context)).toMatchObject({ name: '丙', nameSource: 'user', base: c.base });
    expect(await tasks.openLocal(c.context)).toMatchObject({ saved: 0, unpushed: 0 });
  });

  it('那次上传其实已被云端接受（回执没确认）：放回时当前值已等于改后值，标「已在云端」、不写', async () => {
    const { act, download, tasks, remove } = await damaged();
    const next = (await tasks.nextUpload(contextOf('a')))!;
    await act(admin, {
      type: 'upload',
      register: null,
      taskId: 'a',
      operationId: next.upload.operationId,
      expectedHead: next.upload.expectedHead,
      commits: next.commits
    });
    const exported = await tasks.exportReload(scope, { schema: assetSchema, mirrorName: () => '找回' });
    await remove();
    await tasks.enterSpace(scope, download);
    const branch = exported.branches.find(item => item.taskId === 'a')!;
    const plan = await tasks.planReload(scope, branch, { schema: assetSchema, download, abandoned: false });
    expect(plan.checks.map(check => [check.name, check.state]).sort()).toEqual([
      ['办公', 'in-cloud'],
      ['甲的新增', 'restored']
    ]);
    expect(plan.changes).toHaveLength(1);
  });

  it('主干镜像上的误写一并导出，放回到一条「找回」分支（仅在此设备、系统起名）', async () => {
    const { download, tasks, office, remove } = await damaged();
    await tasks.database!.switchBranch(sharedBranchId);
    await update(tasks, 'AssetCategory', office, { description: '误写的说明' });
    const exported = await tasks.exportReload(scope, { schema: assetSchema, mirrorName: () => '找回 12月6日' });
    const mirror = exported.branches.find(branch => branch.mirror)!;
    expect(mirror).toMatchObject({ name: '找回 12月6日', nameSource: 'system', registered: false });
    expect(mirror.records.map(record => record.after)).toEqual([{ description: '误写的说明' }]);
    // 停在主干镜像上时修复前没有打开的分支
    expect(exported.origin).toBeNull();
    await remove();
    await tasks.enterSpace(scope, download);
    const plan = await tasks.planReload(scope, mirror, { schema: assetSchema, download, abandoned: false });
    await tasks.writeReload(scope, mirror, plan.changes, assetSchema);
    const entry = tasks.ledger.read({ ...scope, taskId: mirror.taskId })!;
    expect(entry).toMatchObject({ name: '找回 12月6日', nameSource: 'system' });
    expect(await tasks.openLocal(entry.context)).toMatchObject({ saved: 1 });
    await tasks.database!.switchBranch(sharedBranchId);
    expect((await tasks.database!.tree.status()).entryCount).toBe(0);
  });

  it('读不出的分支（不是当前分支、版本记录损坏）：记为读不出，不中断导出，回到原位置（AC#7）', async () => {
    const { tasks, a, b } = await damaged();
    const database = tasks.database!;
    const switching = database.switchBranch.bind(database);
    vi.spyOn(database, 'switchBranch').mockImplementation(async branchId => {
      if (branchId === b.branchId) throw commitGraphCorrupted(branchId, 'x');
      return switching(branchId);
    });
    const exported = await tasks.exportReload(scope, { schema: assetSchema, mirrorName: () => '找回' });
    expect(exported.unreadable).toEqual([{ taskId: b.context.taskId, name: '乙' }]);
    expect(exported.branches.map(branch => branch.name).sort()).toEqual(['a', '丙']);
    expect(await database.currentBranch()).toBe(a.branchId);
  });

  it('选了放弃（没有编辑权，AC#10）：不重建、不写，核对清单全部「已放弃」', async () => {
    const { download, tasks, b, remove } = await damaged();
    const exported = await tasks.exportReload(scope, { schema: assetSchema, mirrorName: () => '找回' });
    await remove();
    await tasks.enterSpace(scope, download);
    const branch = exported.branches.find(item => item.taskId === b.context.taskId)!;
    const plan = await tasks.planReload(scope, branch, { schema: assetSchema, download, abandoned: true });
    expect(plan.checks.map(check => check.state)).toEqual(['abandoned', 'abandoned', 'abandoned']);
    expect(plan.written).toBe(true);
    expect(tasks.ledger.read(b.context)).toBeUndefined();
  });
});
