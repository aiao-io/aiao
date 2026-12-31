import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CollaborationError, type Notice, type PullRequest, type Task } from '../model.js';
import { stagesFor } from '../protection.js';
import type { BranchOverview } from '../reader.js';
import { BranchManagement, deletedItems, transferredItems, transferredNotices } from './branch-management.js';
import type { CollaborationController } from './controller.js';
import { confirmSubmit } from './submit-dialog.js';
import { TaskLedger, type TaskEntry } from './task-ledger.js';
import { memoryStorage } from './team.testing.js';

// 新建变更请求要打开送审对话框（原生 dialog）：换成替身，单测里直接给出确认的结果
vi.mock('./submit-dialog.js', async importOriginal => ({
  ...(await importOriginal<typeof import('./submit-dialog.js')>()),
  confirmSubmit: vi.fn()
}));

const user = { id: 'user-me', email: 'me@example.test', verified: true };
const workspace = { teamId: 'team', appId: 'app' };
const contextOf = (taskId: string) => ({ userId: user.id, ...workspace, taskId });

const entry = (taskId: string, patch: Partial<TaskEntry> = {}): TaskEntry => ({
  context: contextOf(taskId),
  name: taskId,
  nameSource: 'user',
  base: 'm0',
  branchId: `task/${taskId}/x`,
  remoteHead: 'm0',
  registered: false,
  createdAt: 1,
  unpushed: 0,
  behind: 0,
  uploads: [],
  locked: false,
  verifiedAt: 1,
  ...patch
});

const task = (id: string, patch: Partial<Task> = {}): Task => ({
  id,
  name: id,
  ownerId: user.id,
  base: 'm0',
  head: `${id}-head`,
  originTaskId: null,
  succeededFrom: null,
  originBase: null,
  succeededBy: null,
  archivedAt: null,
  deletedAt: null,
  stateRevision: 0,
  stateChangedAt: null,
  stateChangedBy: null,
  pastOwners: [patch.ownerId ?? user.id],
  versionAuthors: [patch.ownerId ?? user.id],
  transfer: null,
  ...patch
});

/** 控制器替身：真的本机记录，其余只记下调用。 */
function controllerWith(
  options: {
    entries?: TaskEntry[];
    tasks?: Task[] | null;
    prs?: Pick<PullRequest, 'id' | 'taskId' | 'status'>[];
    current?: string | null;
    online?: boolean;
    granted?: boolean;
    overview?: Map<string, BranchOverview>;
    /** 工作台里最近登记的分支（团队分支，ADMIN-US-254） */
    team?: Task[];
    /** 持有成员管理权、没有编辑权 */
    manager?: boolean;
    /** 主干保护的阶段：缺省是需要审核（送审）；空表示无需审核（请求合并） */
    stages?: ReturnType<typeof stagesFor>;
  } = {}
) {
  const ledger = new TaskLedger(memoryStorage());
  for (const item of options.entries ?? []) ledger.write(item.context, () => item);
  const events = new EventTarget();
  const run = vi.fn(async (command: Record<string, unknown>): Promise<Record<string, unknown>> => ({
    ok: true,
    type: command['type']
  }));
  const changed = vi.fn(() => void events.dispatchEvent(new Event('change')));
  const tasks = {
    ledger,
    announceChange: vi.fn(),
    renameLocal: vi.fn((context: { taskId: string }, name: string) =>
      ledger.write(contextOf(context.taskId), value => ({ ...value!, name }))
    ),
    archiveLocal: vi.fn((context: { taskId: string }, archived: boolean) =>
      ledger.write(contextOf(context.taskId), value => ({ ...value!, archivedAt: archived ? 5 : undefined }))
    ),
    waitTurn: vi.fn(async (): Promise<void> => undefined),
    removeLocal: vi.fn(async (context: { taskId: string }): Promise<boolean> => {
      ledger.remove(contextOf(context.taskId));
      return true;
    })
  };
  const branchOverview = vi.fn(async () => options.overview ?? new Map<string, BranchOverview>());
  const controller = {
    user,
    workspace,
    online: options.online ?? true,
    snapshot:
      options.tasks === null ?
        null
      : {
          head: 'm1',
          tasks: options.tasks ?? [],
          prs: options.prs ?? [],
          policy: { stages: options.stages ?? stagesFor('review') }
        },
    task: options.current ? { context: contextOf(options.current), nameSource: 'user', name: options.current } : null,
    tasks,
    reader: { branchOverview, branches: vi.fn(async () => ({ tasks: options.team ?? [], earlier: false })) },
    grants: () => ({ status: 'known' as const, permissions: options.manager ? ['read', 'manage'] : ['read', 'edit'] }),
    run,
    changed,
    notify: vi.fn(),
    schema: vi.fn(() => undefined),
    refresh: vi.fn(async () => undefined),
    failure: vi.fn(async () => undefined),
    pendingRequests: () => [],
    feature: () => ({ state: options.granted === false ? 'hidden' : 'available' }),
    renameBranch: vi.fn(async () => undefined),
    refreshTask: vi.fn(async () => undefined),
    switchBranch: vi.fn(async () => undefined),
    createBranch: vi.fn(async () => undefined),
    ensureSaved: vi.fn(),
    assertCopyCurrent: vi.fn(),
    carryBlocker: vi.fn((): string | null => null),
    fork: vi.fn(async () => undefined),
    discardUnpushed: vi.fn(async () => undefined),
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events)
  };
  return { controller, management: new BranchManagement(controller as unknown as CollaborationController, () => 7) };
}

describe('分支管理的数据来源（ADMIN-US-253）', () => {
  it('合成行：本机记录里仅在此设备的与团队页里我名下的分支；当前分支的未推送取内核现算的 ↑N；功能权限表不放行时没有管理入口', () => {
    const { management } = controllerWith({
      entries: [entry('a', { unpushed: 3, behind: 1 }), entry('b', { registered: true, unpushed: 2 })],
      tasks: [task('b'), task('peer', { ownerId: 'other' })],
      current: 'a'
    });
    const rows = management.rows();
    expect(rows.mine.map(row => [row.id, row.state, row.unpushed])).toEqual([
      ['a', 'local', 7],
      ['b', 'pushed', 2]
    ]);
    const { management: viewer } = controllerWith({ entries: [entry('a')], granted: false });
    expect(viewer.rows().mine[0]?.actions.map(item => item.action)).toEqual(['switch']);
  });

  it('离线冷启动没有团队页：已登记的分支按本机记录列出，管理入口写明需要联网', () => {
    const { management } = controllerWith({
      entries: [entry('b', { registered: true, name: '已推送的' })],
      tasks: null,
      online: false
    });
    const [b] = management.rows().mine;
    expect(b).toMatchObject({ id: 'b', name: '已推送的', registered: true, state: 'pushed' });
    expect(b?.actions.find(item => item.action === 'rename')?.blocked).toBe('需要联网：恢复联网后可用');
  });

  it('概览：读没删除的分支（我的与同事的，ADMIN-US-254 的团队分支同样要领先与落后），分支头或主干头不变时不重读；读到后通知重绘', async () => {
    const overview = new Map([['b', { ahead: 2, behind: 1, pushedAt: null, request: null }]]);
    const { management, controller } = controllerWith({
      tasks: [task('b'), task('peer', { ownerId: 'other' }), task('gone', { deletedAt: 1 })],
      overview
    });
    await management.refreshOverview();
    await management.refreshOverview();
    expect(controller.reader.branchOverview).toHaveBeenCalledTimes(1);
    expect(controller.reader.branchOverview).toHaveBeenCalledWith(workspace, ['b', 'peer']);
    expect(controller.changed).toHaveBeenCalled();
    expect(management.rows().mine[0]).toMatchObject({ ahead: 2, behind: 1 });
  });

  it('概览：这些分支名下的变更请求有变化（新建、状态改变）时重读，其余分支的变更请求不算（D-33：在分支页新建之后回到分支页）', async () => {
    const { management, controller } = controllerWith({
      tasks: [task('b'), task('peer', { ownerId: 'other' })],
      prs: [{ id: 'pr-x', taskId: 'x', status: 'review' }]
    });
    const snapshot = controller.snapshot!;
    await management.refreshOverview();
    snapshot.prs = [...snapshot.prs, { id: 'pr-y', taskId: 'y', status: 'review' }];
    await management.refreshOverview();
    expect(controller.reader.branchOverview).toHaveBeenCalledTimes(1);
    snapshot.prs = [...snapshot.prs, { id: 'pr-b', taskId: 'b', status: 'review' }];
    await management.refreshOverview();
    expect(controller.reader.branchOverview).toHaveBeenCalledTimes(2);
    snapshot.prs = snapshot.prs.map(pr => (pr.id === 'pr-b' ? { ...pr, status: 'merged' } : pr));
    await management.refreshOverview();
    await management.refreshOverview();
    expect(controller.reader.branchOverview).toHaveBeenCalledTimes(3);
  });

  it('团队分支（ADMIN-US-254）：联网时读工作台里最近登记的分支，同事名下的进团队分区并带读取时间；移交、撤回与答复各发一条命令（带状态修订号），之后重读', async () => {
    const { management, controller } = controllerWith({
      tasks: [task('b')],
      team: [task('b'), task('peer', { ownerId: 'other', transfer: { toId: user.id, byId: 'other', at: 1 } })]
    });
    expect(management.teamReadAt()).toBeNull();
    await management.refreshOverview();
    expect(controller.reader.branches).toHaveBeenCalledWith(workspace, { limit: 200, ids: [] });
    expect(management.teamReadAt()).not.toBeNull();
    const rows = management.rows();
    expect(rows.team.map(row => [row.id, row.ownerId])).toEqual([['peer', 'other']]);
    expect(management.personName('other')).toBe('已离开的成员 other');
    await management.transfer(rows.mine[0], 'yi');
    await management.cancelTransfer(rows.mine[0]);
    await management.answerTransfer(rows.team[0], true);
    expect(controller.run.mock.calls.map(([command]) => command)).toEqual([
      { type: 'transfer_task', taskId: 'b', toId: 'yi', expectedRevision: 0 },
      { type: 'cancel_transfer', taskId: 'b', expectedRevision: 0 },
      { type: 'answer_transfer', taskId: 'peer', accept: true, expectedRevision: 0 }
    ]);
    expect(controller.reader.branches).toHaveBeenCalledTimes(4);
  });

  it('AC#2：仅在此设备的分支改名只写本机记录、不发命令；当前分支经控制器改名；空白与和我已有的分支（含已登记的）重名都拒绝', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('a'), entry('c')],
      tasks: [task('b', { name: '云端的' })],
      current: 'c'
    });
    const [a, c] = management.rows().mine;
    await management.rename(a!, '  新名 ');
    expect(controller.tasks.renameLocal).toHaveBeenCalledWith(contextOf('a'), '新名', ['c', '云端的']);
    // 只写了本机记录：告诉同一浏览器里的其他标签页重绘（第二个标签页不刷新即跟上）
    expect(controller.tasks.announceChange).toHaveBeenCalledTimes(1);
    await management.rename(c!, '当前的新名');
    expect(controller.renameBranch).toHaveBeenCalledWith('当前的新名');
    expect(controller.tasks.announceChange).toHaveBeenCalledTimes(2);
    await expect(management.rename(a!, '   ')).rejects.toMatchObject({ code: 'invalid' });
    await expect(management.rename(a!, '云端的')).rejects.toMatchObject({ code: 'conflict' });
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('AC#7：已登记分支改名经命令队列发 rename_task（带状态修订号），成功后本机记录与当前分支的名称跟上；重名在本机拦下', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('a'), entry('b', { registered: true })],
      tasks: [task('b', { stateRevision: 3 })],
      current: 'b'
    });
    const b = management.rows().mine.find(row => row.id === 'b')!;
    await expect(management.rename(b, 'a')).rejects.toMatchObject({ code: 'conflict' });
    await management.rename(b, ' 新名 ');
    expect(controller.run).toHaveBeenCalledWith({
      type: 'rename_task',
      taskId: 'b',
      name: '新名',
      expectedRevision: 3
    });
    expect(controller.tasks.ledger.read(contextOf('b'))?.name).toBe('新名');
    expect(controller.refreshTask).toHaveBeenCalled();
  });

  it('AC#14：命令结果不确定时原样抛出（待确认记录与需要处理条目由控制器的命令队列留下），本机记录的名称不变', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('b', { registered: true })],
      tasks: [task('b')]
    });
    controller.run.mockRejectedValueOnce(new CollaborationError('network', '网络中断'));
    await expect(management.rename(management.rows().mine[0]!, '新名')).rejects.toMatchObject({ code: 'network' });
    expect(controller.tasks.ledger.read(contextOf('b'))?.name).toBe('b');
  });

  it('AC#8、AC#9、AC#11：已登记分支的归档、恢复与删除各发一条命令；恢复清掉 archived 遮罩记号；删除之后清掉本机副本；当前分支不能归档与删除', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('b', { registered: true, archivedSeen: true })],
      tasks: [task('b', { stateRevision: 1 }), task('cur', { stateRevision: 0 })],
      current: 'cur'
    });
    const b = management.rows().mine.find(row => row.id === 'b')!;
    await management.archive(b);
    await management.restore(b);
    await management.remove(b);
    expect(controller.run.mock.calls.map(([command]) => command)).toEqual([
      { type: 'archive_task', taskId: 'b', expectedRevision: 1 },
      { type: 'restore_task', taskId: 'b', expectedRevision: 1 },
      { type: 'delete_task', taskId: 'b', expectedRevision: 1 }
    ]);
    expect(controller.tasks.removeLocal).toHaveBeenCalledWith(contextOf('b'));
    expect(controller.tasks.ledger.read(contextOf('b'))).toBeUndefined();
    const cur = management.rows().mine.find(row => row.id === 'cur')!;
    await expect(management.archive(cur)).rejects.toMatchObject({ code: 'state' });
    await expect(management.remove(cur)).rejects.toMatchObject({ code: 'state' });
  });

  it('副本已由更新的应用打开过：还有未推送修改的分支不能删，云端也不动；没有修改的照删（ADMIN-US-292 AC#8）', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('b', { registered: true, unpushed: 2 }), entry('c', { registered: true })],
      tasks: [task('b'), task('c')]
    });
    const refused = new CollaborationError('schema-mismatch', '应用有更新，刷新页面后可用');
    controller.assertCopyCurrent.mockImplementation(() => {
      throw refused;
    });
    const row = (id: string) => management.rows().mine.find(item => item.id === id)!;
    await expect(management.remove(row('b'))).rejects.toBe(refused);
    expect(controller.run).not.toHaveBeenCalled();
    expect(controller.tasks.removeLocal).not.toHaveBeenCalled();
    await management.remove(row('c'));
    expect(controller.tasks.removeLocal).toHaveBeenCalledExactlyOnceWith(contextOf('c'));
  });

  it('云端已删掉、本机副本同时被别的一段清理删掉（失效通知触发的，或另一个标签页的）：删除照样算成功（ADMIN-US-253 AC#4）', async () => {
    const { management, controller } = controllerWith({
      entries: ['b', 'c', 'd'].map(id => entry(id, { registered: true })),
      tasks: [task('b'), task('c'), task('d')]
    });
    const row = (id: string) => management.rows().mine.find(item => item.id === id)!;
    const gone = (id: string) => controller.tasks.ledger.remove(contextOf(id));
    // 命令还没返回，本机副本就已不在
    controller.run.mockImplementationOnce(async () => {
      gone('b');
      return { ok: true };
    });
    await management.remove(row('b'));
    expect(controller.tasks.removeLocal).not.toHaveBeenCalled();
    // 那一段正占着：等它做完，已删掉的不再删
    const busy = new CollaborationError('running', '另一个标签页正在删除分支', { operation: 'remove' });
    controller.tasks.removeLocal.mockRejectedValueOnce(busy);
    controller.tasks.waitTurn.mockImplementationOnce(async () => gone('c'));
    await management.remove(row('c'));
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(1);
    // 占着的是别的动作：等它结束再删一次
    controller.tasks.removeLocal.mockRejectedValueOnce(busy);
    await management.remove(row('d'));
    expect(controller.tasks.waitTurn).toHaveBeenCalledTimes(2);
    expect(controller.tasks.ledger.read(contextOf('d'))).toBeUndefined();
  });

  it('AC#4、AC#13：仅在此设备的分支归档、恢复与删除只在本机，不发命令（离线照常）', async () => {
    const { management, controller } = controllerWith({ entries: [entry('a')], online: false });
    const a = management.rows().mine[0]!;
    await management.archive(a);
    expect(management.rows().archived.map(row => row.id)).toEqual(['a']);
    await management.restore(management.rows().archived[0]!);
    expect(management.rows().mine.map(row => row.id)).toEqual(['a']);
    await management.remove(a);
    expect(management.rows().mine).toEqual([]);
    expect(controller.run).not.toHaveBeenCalled();
  });

  it('切换与变更请求的去处', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('b', { registered: true })],
      tasks: [task('b')],
      overview: new Map([
        ['b', { ahead: 0, behind: 0, pushedAt: null, request: { id: 'pr-b', title: 'B', status: 'review' } }]
      ])
    });
    await management.refreshOverview();
    const b = management.rows().mine[0]!;
    await management.switchTo(b);
    expect(controller.switchBranch).toHaveBeenCalledWith('b');
    expect(management.requestPath(b)).toBe('/pull/pr-b');
  });

  it('查看改动的只读面板：我自己的已登记分支取团队页里的分支，同事的分支取这一次会话读到的团队分支；两处都没有时抛出', async () => {
    const { management } = controllerWith({
      entries: [entry('b', { registered: true })],
      tasks: [task('b', { name: '我的调价' })],
      team: [task('b', { name: '我的调价' }), task('peer', { name: '甲的调价', ownerId: 'other' })]
    });
    await management.refreshOverview();
    const { mine, team } = management.rows();
    expect(management.changes(mine[0]!)).toMatchObject({ id: 'b', name: '我的调价', owner: 'me@example.test' });
    expect(management.changes(team[0]!)).toMatchObject({ id: 'peer', name: '甲的调价' });
    expect(() => management.changes({ ...mine[0]!, id: 'ghost' })).toThrow(expect.objectContaining({ code: 'stale' }));
  });

  it('「主干」一行与切到主干：停在主干位置（含还没起名的工作分支）时是当前所在；切到主干走控制器、带当前分支的 ↑N', async () => {
    const onTrunk = controllerWith({ entries: [entry('a')] });
    expect(onTrunk.management.trunk()).toEqual({ current: true });
    const onBranch = controllerWith({ entries: [entry('a')], current: 'a' });
    expect(onBranch.management.trunk()).toEqual({ current: false });
    await onBranch.management.switchToTrunk();
    expect(onBranch.controller.switchBranch).toHaveBeenCalledWith(null);
  });

  it('「新建分支」入口（同分支菜单的「新建分支…」）：功能权限表放行时才有；停在主干位置没有未推送修改，在分支上带当前分支的 ↑N；确认交给控制器新建', async () => {
    const { management, controller } = controllerWith({ entries: [entry('a')], current: 'a' });
    const creation = management.newBranch()!;
    expect(creation.unpushed).toBe(7);
    creation.ensureSaved();
    expect(controller.ensureSaved).toHaveBeenCalled();
    controller.carryBlocker.mockReturnValueOnce('先确认上传');
    expect(creation.carryBlocker()).toBe('先确认上传');
    await creation.create('新分支', 'carry');
    expect(controller.createBranch).toHaveBeenCalledWith('新分支', 'carry');
    expect(controllerWith().management.newBranch()?.unpushed).toBe(0);
    expect(controllerWith({ granted: false }).management.newBranch()).toBeNull();
  });

  it('AC#16、AC#17：在别处删除的分支——没有未推送修改、不是当前分支的本机副本被清掉，不进需要处理；有修改的派生一条 branch-deleted 条目', async () => {
    const { management, controller } = controllerWith({
      entries: [
        entry('f', { registered: true }),
        entry('b', { registered: true, name: 'B' }),
        entry('alive', { registered: true })
      ],
      tasks: [task('f', { deletedAt: 1 }), task('b', { deletedAt: 1 }), task('alive')],
      current: 'b'
    });
    expect(management.deletedBranches().map(item => [item.entry.context.taskId, item.unpushed])).toEqual([
      ['b', 7],
      ['f', 0]
    ]);
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(1);
    expect(controller.tasks.removeLocal).toHaveBeenCalledWith(contextOf('f'), { unattended: true });
    const items = deletedItems(management.deletedBranches());
    expect(items).toEqual([
      expect.objectContaining({
        id: 'branch-deleted:b',
        kind: 'branch-deleted',
        branchName: 'B',
        values: { v0: 'B', v1: 7 },
        actions: [expect.objectContaining({ id: 'fork' }), expect.objectContaining({ id: 'discard' })]
      })
    ]);
  });

  it('AC#17：正在切换分支（此刻没有打开着的分支）时不清，免得抢先占锁、让这次切换被拒；切完再清', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('f', { registered: true }), entry('other')],
      tasks: [task('f', { deletedAt: 1 })],
      current: 'f'
    });
    const { task: open } = controller;
    controller.task = null;
    await management.sweep();
    expect(controller.tasks.removeLocal).not.toHaveBeenCalled();
    controller.task = { ...open!, context: contextOf('other') };
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledExactlyOnceWith(contextOf('f'), { unattended: true });
  });

  it.each([
    ['另一个标签页占着', 'running'],
    ['另一个标签页停在它上面', 'state']
  ])('AC#17：清不掉只因为%s：不提示、不接着通知变化（通知又会引来一轮），下次变化时再试', async (_why, code) => {
    const { management, controller } = controllerWith({
      entries: [entry('f', { registered: true }), entry('other')],
      tasks: [task('f', { deletedAt: 1 })],
      current: 'other'
    });
    controller.tasks.removeLocal.mockRejectedValueOnce(new CollaborationError(code, '另一个标签页正在切换分支'));
    await management.sweep();
    expect(controller.changed).not.toHaveBeenCalled();
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(2);
    expect(controller.changed).toHaveBeenCalledTimes(1);
    expect(management.deletedBranches()).toEqual([]);
  });

  it('AC#17：发现还有修改而留下的，修改另存走之后再清一次，不等刷新页面', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('f', { registered: true }), entry('other')],
      tasks: [task('f', { deletedAt: 1 })],
      current: 'other'
    });
    const record = (unpushed: number) =>
      controller.tasks.ledger.write(contextOf('f'), value => ({ ...value!, unpushed }));
    controller.tasks.removeLocal.mockImplementationOnce(async () => {
      record(1);
      return false;
    });
    await management.sweep();
    expect(controller.changed).toHaveBeenCalledTimes(1);
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(1);
    record(0);
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(2);
    expect(management.deletedBranches()).toEqual([]);
  });

  it('连着切换几条分支的事做完之前不清：切走的那条还要切回来；做完（出错也一样）通知一次变化，补上这一次（ADMIN-US-234 AC#4）', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('f', { registered: true }), entry('other')],
      tasks: [task('f', { deletedAt: 1 })],
      current: 'other'
    });
    const failed = management.uninterrupted(async () => {
      await management.sweep();
      expect(controller.tasks.removeLocal).not.toHaveBeenCalled();
      throw new Error('disk full');
    });
    await expect(failed).rejects.toThrow('disk full');
    expect(controller.changed).toHaveBeenCalledTimes(1);
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(1);
  });

  it('AC#17：别的原因清不掉时照常报告，这条不再反复试', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('f', { registered: true }), entry('other')],
      tasks: [task('f', { deletedAt: 1 })],
      current: 'other'
    });
    controller.tasks.removeLocal.mockRejectedValueOnce(new Error('disk full'));
    await expect(management.sweep()).rejects.toThrow('disk full');
    await management.sweep();
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(1);
  });

  it('ADMIN-US-254 AC#9：本机已登记、团队页里所有者已不是我的分支算已移交，带新所有者；此设备还有未推送修改的一条进需要处理，写明分支名、新所有者与项数，出路是另存与放弃', () => {
    const { management } = controllerWith({
      entries: [
        entry('p', { registered: true, name: 'P' }),
        entry('q', { registered: true }),
        entry('mine', { registered: true })
      ],
      tasks: [task('p', { ownerId: 'yi' }), task('q', { ownerId: 'yi' }), task('mine')],
      current: 'p'
    });
    const moved = management.transferredBranches();
    expect(moved.map(item => [item.entry.context.taskId, item.unpushed, item.ownerId])).toEqual([
      ['p', 7, 'yi'],
      ['q', 0, 'yi']
    ]);
    expect(transferredItems(moved, id => `${id}@example.test`)).toEqual([
      expect.objectContaining({
        id: 'branch-transferred:p',
        kind: 'branch-transferred',
        branchName: 'P',
        values: { v0: 'P', v1: 'yi@example.test', v2: 7 },
        actions: [expect.objectContaining({ id: 'fork' }), expect.objectContaining({ id: 'discard' })]
      })
    ]);
  });

  it('ADMIN-US-254 AC#9：「分支已移交」条目在的期间，这次移交给我的「已被接收」通知（同一条分支、原所有者是我、未读）由条目承接，不计未读', () => {
    const notice = (id: string, patch: Partial<Record<string, unknown>> = {}, details: Record<string, unknown> = {}) =>
      ({
        id,
        userId: 'me',
        kind: 'branch-transferred',
        prId: null,
        threadId: null,
        candidateId: null,
        read: false,
        at: 1,
        details: { taskId: 'p', fromId: 'me', toId: 'yi', byId: 'admin', offeredAt: 1, ...details },
        ...patch
      }) as unknown as Notice;
    const item = transferredItems(
      [{ entry: entry('p', { registered: true, name: 'P' }), unpushed: 2, ownerId: 'yi' }],
      id => id
    );
    const notices = [
      notice('held'),
      notice('read', { read: true }),
      notice('other-branch', {}, { taskId: 'q' }),
      notice('not-mine', {}, { fromId: 'bing' }),
      notice('offered', { kind: 'branch-transfer-offered' })
    ];
    expect(transferredNotices(item, notices, 'me')).toEqual(['held']);
    expect(transferredNotices([], notices, 'me')).toEqual([]);
  });

  it('AC#16：条目上的「另存为新分支」先停到这条分支再另存；「放弃修改」是当前分支时先放弃修改、回到主干，再清掉本机副本', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('b', { registered: true }), entry('g', { registered: true })],
      tasks: [task('b', { deletedAt: 1 }), task('g', { deletedAt: 1 })],
      current: 'b'
    });
    await expect(management.attend('g', 'fork', '  ')).rejects.toMatchObject({ code: 'invalid' });
    await management.attend('g', 'fork', '救回来');
    expect(controller.switchBranch).toHaveBeenCalledWith('g');
    expect(controller.fork).toHaveBeenCalledWith('救回来');
    await management.attend('b', 'discard');
    expect(controller.discardUnpushed).toHaveBeenCalled();
    expect(controller.switchBranch).toHaveBeenLastCalledWith(null);
    expect(controller.tasks.removeLocal).toHaveBeenCalledWith(contextOf('b'));
    await expect(management.attend('b', 'move')).rejects.toMatchObject({ code: 'invalid' });
  });

  it('AC#16：放弃修改时另一个标签页的自动清理正占着锁：等它结束；它已经清掉的不用再清，不把做成的放弃报成失败', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('g', { registered: true, unpushed: 1 })],
      tasks: [task('g', { deletedAt: 1 })]
    });
    controller.tasks.removeLocal.mockRejectedValueOnce(new CollaborationError('running', '另一个标签页正在删除分支'));
    controller.tasks.waitTurn.mockImplementationOnce(async () => {
      controller.tasks.ledger.remove(contextOf('g'));
    });
    await management.attend('g', 'discard');
    expect(controller.tasks.waitTurn).toHaveBeenCalledTimes(1);
    expect(controller.tasks.removeLocal).toHaveBeenCalledTimes(1);
  });

  it('副本已由更新的应用打开过：条目上的「放弃修改」拒绝，不是当前分支时也一样，本机副本留着（ADMIN-US-292 AC#8）', async () => {
    const { management, controller } = controllerWith({
      entries: [entry('g', { registered: true, unpushed: 1 })],
      tasks: [task('g', { deletedAt: 1 })]
    });
    const refused = new CollaborationError('schema-mismatch', '应用有更新，刷新页面后可用');
    controller.assertCopyCurrent.mockImplementation(() => {
      throw refused;
    });
    await expect(management.attend('g', 'discard')).rejects.toBe(refused);
    expect(controller.tasks.removeLocal).not.toHaveBeenCalled();
    expect(controller.tasks.ledger.read(contextOf('g'))).toMatchObject({ unpushed: 1 });
  });
});

describe('新建变更请求（D-33，分支页变更请求一列的入口）', () => {
  const registered = { entries: [entry('b', { registered: true, unpushed: 2 })], tasks: [task('b')] };
  const entryOf = (management: BranchManagement) => management.rows().mine[0]?.newRequest;
  const confirm = vi.mocked(confirmSubmit);

  beforeEach(() => confirm.mockReset());

  it('行上的入口取自控制器的现场：已推送的分支送审，无需审核时请求合并；没有这项权限、还没有团队页时没有；离线时停用', () => {
    expect(entryOf(controllerWith(registered).management)).toEqual({ mode: 'submit', draftId: null, blocked: null });
    expect(entryOf(controllerWith({ ...registered, stages: [] }).management)?.mode).toBe('request-merge');
    expect(entryOf(controllerWith({ ...registered, granted: false }).management)).toBeNull();
    expect(entryOf(controllerWith({ ...registered, tasks: null, online: false }).management)).toBeNull();
    expect(entryOf(controllerWith({ ...registered, online: false }).management)?.blocked).toBe(
      '需要联网：恢复联网后可用'
    );
    expect(entryOf(controllerWith({ ...registered, tasks: [task('b', { head: 'm0' })] }).management)?.blocked).toBe(
      '这条分支还没有推送过修改：先推送，再新建变更请求'
    );
  });

  it('新建：送审对话框写明此设备上没推送的项数，确认后发 submit 命令（截至云端分支头），交回送出去的变更请求标识', async () => {
    const { management, controller } = controllerWith(registered);
    controller.run.mockResolvedValueOnce({ conflictCount: 0, checkCount: 0 });
    confirm.mockResolvedValueOnce({ title: '调价送审', description: '说明' });
    const id = await management.newRequest(management.rows().mine[0]!);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'submit', branchName: 'b', head: 'b-head', unpushed: 2, notice: null })
    );
    const [[command]] = controller.run.mock.calls;
    expect(command).toMatchObject({
      type: 'submit',
      taskId: 'b',
      title: '调价送审',
      description: '说明',
      expectedSource: 'b-head'
    });
    expect(id).toBe(command?.['id']);
    expect(controller.notify).toHaveBeenCalledWith('已送审，变更请求进入审核中', 'success', 'toast');
  });

  it('取消对话框、此刻不能新建（离线）、送审被拒：不新建，交回 null', async () => {
    const cancelled = controllerWith(registered);
    confirm.mockResolvedValueOnce(null);
    expect(await cancelled.management.newRequest(cancelled.management.rows().mine[0]!)).toBeNull();
    expect(cancelled.controller.run).not.toHaveBeenCalled();

    const offline = controllerWith({ ...registered, online: false });
    expect(await offline.management.newRequest(offline.management.rows().mine[0]!)).toBeNull();
    expect(confirm).toHaveBeenCalledTimes(1);

    const refused = controllerWith(registered);
    confirm.mockResolvedValueOnce({ title: '调价', description: '' });
    refused.controller.run.mockRejectedValueOnce(new CollaborationError('invalid', '标题不合法'));
    expect(await refused.management.newRequest(refused.management.rows().mine[0]!)).toBeNull();
    expect(refused.controller.notify).toHaveBeenCalledWith(expect.stringContaining('送审没有完成'), 'error');
  });

  it('另一个标签页先送审了（exists）：重读之后交回已有的那一条的标识', async () => {
    const { management, controller } = controllerWith(registered);
    confirm.mockResolvedValueOnce({ title: '调价', description: '' });
    controller.run.mockRejectedValueOnce(new CollaborationError('exists', '已有审核中的变更请求'));
    controller.refresh.mockImplementationOnce(async () => {
      controller.snapshot?.prs.push({ id: 'live', taskId: 'b', status: 'review' });
    });
    expect(await management.newRequest(management.rows().mine[0]!)).toBe('live');
  });
});
