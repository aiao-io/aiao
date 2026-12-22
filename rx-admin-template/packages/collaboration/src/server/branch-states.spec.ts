/**
 * 已登记分支的改名、归档、恢复与删除（ADMIN-US-253 步骤二，AC#7～AC#12 与 AC#16 的服务端断言，契约 C09「状态与转换」）：四条命令只有
 * 分支的当前所有者且有编辑权才能发（管理员不例外），非所有者先于任何状态判定得到 forbidden；已删除、已合并、已被接替的分支一律以 state
 * 拒绝；归档与删除要求名下没有进行中的变更请求；修订号不符按 stale 拒绝。已归档与已删除的分支不能推送、建与重开变更请求、送审、一键合并与
 * 更新，另存为新分支照常放行。这里在内存里的整套服务端上跑完整的命令流程：这四条由引擎执行，推送、送审与合并等走平台的命令入口与常设扩展；
 * 比较交换与并发裁决在 `repository.integration.spec.ts` 的真实 PostgreSQL 上。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type Records, type Workspace } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { MemoryWorkspace, seedMember, setMember } from './memory.testing.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
/** 分支的所有者：合并者预设（有编辑权与合并权，一键合并的拒绝也能测到）。 */
const owner = person('owner');
const editor = person('editor');
const reviewer = person('reviewer');
const viewer = person('viewer');
let serial = 0;
const fresh = (prefix: string) => `${prefix}-${++serial}`;
const now = 1000;
const env = () => ({ now, id: () => fresh('generated') });
const spaces = new WeakMap<Workspace, AdminTestStack | MemoryWorkspace>();
const space = (state: Workspace) => spaces.get(state)!;

/**
 * 一个工作台：初始管理员之外，所有者、不是所有者的编辑者、审核者与只读成员各一名；主干保护缺省为无需审核。走平台的命令经平台的
 * 命令入口与常设扩展，其余由引擎执行。
 */
async function create(protection: 'none' | 'review' = 'none'): Promise<Workspace> {
  const workspace = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema, protection },
    env()
  );
  spaces.set(workspace.state, workspace);
  const roles = [
    [owner, 'merger'],
    [editor, 'editor'],
    [reviewer, 'reviewer'],
    [viewer, 'viewer']
  ] as const;
  for (const [member, role] of roles) seedMember(workspace.state, member, rolePresets[role]);
  return workspace.state;
}
/** 把一个工作台此刻的状态与历史交给只跑引擎的工作区：引擎的加载器读了什么、锁了什么只有它记。 */
function engineOf(state: Workspace): MemoryWorkspace {
  const workspace = new MemoryWorkspace(structuredClone(state), {}, space(state).store);
  spaces.set(workspace.state, workspace);
  return workspace;
}
const act = (
  state: Workspace,
  command: Record<string, unknown>,
  actor: Identity = owner,
  operationId = fresh('operation')
) => space(state).run(actor, { ...command, operationId } as Command, env());
/** 命令被拒时的错误；没有被拒时测试失败。 */
async function refusal(work: Promise<unknown>): Promise<CollaborationError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof CollaborationError) return error;
    throw error;
  }
  throw new Error('The command was expected to be refused');
}
const category = (name: string): Records => ({ [`category-${name}`]: { entity: 'AssetCategory', fields: { name } } });
/** 建在 `parent` 上的一个版本：`parent` 时的内容再加上 `extra`，作者缺省是所有者。 */
async function version(state: Workspace, id: string, parent: string, extra: Records, by: Identity = owner) {
  const before = (await space(state).commit(admin, parent)).records;
  return taskCommit({ id, parent, authorId: by.id, message: id, changes: diffAssets(before, { ...before, ...extra }) });
}
/** 所有者在当前主干头上建一条分支并推送一个版本（新增以分支标识命名的分类）。返回分支头。 */
async function pushed(state: Workspace, id: string, name = id): Promise<string> {
  const head = state.head;
  await act(state, { type: 'task', id, name, expectedHead: head });
  const commit = await version(state, `${id}-1`, head, category(id));
  await act(state, { type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] });
  return commit.commitId;
}
/** 主干前进一个版本：管理员建一条分支、推送一条分类并一键合并到主干（主干保护为无需审核）。 */
async function advanceMain(state: Workspace, name: string): Promise<void> {
  const taskId = `main-${name}`;
  const head = state.head;
  await act(state, { type: 'task', id: taskId, name: taskId, expectedHead: head }, admin);
  const commit = await version(state, `main-${name}-1`, head, category(`main-${name}`), admin);
  await act(state, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] }, admin);
  await act(
    state,
    { type: 'merge_branch', taskId, title: taskId, description: '', expectedSource: commit.commitId },
    admin
  );
}
const revisionOf = (state: Workspace, taskId: string) => state.tasks[taskId].stateRevision;
const rename = (state: Workspace, taskId: string, name: string, expectedRevision = revisionOf(state, taskId)) => ({
  type: 'rename_task',
  taskId,
  name,
  expectedRevision
});
const stateCommand =
  (type: 'archive_task' | 'restore_task' | 'delete_task') =>
  (state: Workspace, taskId: string, expectedRevision = revisionOf(state, taskId)) => ({
    type,
    taskId,
    expectedRevision
  });
const archive = stateCommand('archive_task');
const restore = stateCommand('restore_task');
const remove = stateCommand('delete_task');
/** 四条命令，各自以分支此刻的修订号构造。 */
const all = (state: Workspace, taskId: string) => [
  rename(state, taskId, '新名称'),
  archive(state, taskId),
  restore(state, taskId),
  remove(state, taskId)
];
const stateActions = ['rename_task', 'archive_task', 'restore_task', 'delete_task'];
const audited = (state: Workspace) => state.audit.filter(event => stateActions.includes(event.action));
/** 管理员把成员调成另一个角色预设（成员动作由平台执行，用例直接写成员行）。 */
const demote = (state: Workspace, member: Identity, role: keyof typeof rolePresets) =>
  setMember(state, member.id, rolePresets[role]);

describe('已登记分支的改名、归档、恢复与删除（ADMIN-US-253 步骤二）', () => {
  it('分支所有者有编辑权时可以改名、归档、恢复与删除：每条命令把状态修订号加一、记下操作者与时间，结果带变更前后的名称与归档状态（AC#7、AC#8、AC#9）', async () => {
    const state = await create();
    const head = await pushed(state, 'tiaojia', '调价');
    expect(state.tasks['tiaojia']).toMatchObject({
      archivedAt: null,
      deletedAt: null,
      stateRevision: 0,
      stateChangedAt: null,
      stateChangedBy: null
    });
    const registration = { base: state.tasks['tiaojia'].base, head, originTaskId: null, ownerId: owner.id };

    expect(await act(state, rename(state, 'tiaojia', '  调价（二）  '))).toEqual({
      taskId: 'tiaojia',
      revision: 1,
      before: { name: '调价', archived: false },
      after: { name: '调价（二）', archived: false, deleted: false }
    });
    expect(state.tasks['tiaojia']).toMatchObject({
      ...registration,
      name: '调价（二）',
      stateRevision: 1,
      stateChangedAt: now,
      stateChangedBy: owner.id
    });

    expect(await act(state, archive(state, 'tiaojia'))).toEqual({
      taskId: 'tiaojia',
      revision: 2,
      before: { name: '调价（二）', archived: false },
      after: { name: '调价（二）', archived: true, deleted: false }
    });
    expect(state.tasks['tiaojia']).toMatchObject({ ...registration, archivedAt: now, stateRevision: 2 });

    expect(await act(state, restore(state, 'tiaojia'))).toMatchObject({
      revision: 3,
      after: { archived: false, deleted: false }
    });
    expect(state.tasks['tiaojia']).toMatchObject({ archivedAt: null, deletedAt: null, stateRevision: 3 });

    // 已归档的分支可以直接删除（C09 的转换表，AC#9）
    await act(state, archive(state, 'tiaojia'));
    expect(await act(state, remove(state, 'tiaojia'))).toEqual({
      taskId: 'tiaojia',
      revision: 5,
      before: { name: '调价（二）', archived: true },
      after: { name: '调价（二）', archived: true, deleted: true }
    });
    expect(state.tasks['tiaojia']).toMatchObject({ ...registration, deletedAt: now, stateRevision: 5 });

    // 每条命令一条审计，详情自足（命令与带前后值的结果）；版本只增不删，按分支标识读取版本照常返回
    expect(audited(state).map(event => [event.action, event.actorId])).toEqual([
      ['rename_task', owner.id],
      ['archive_task', owner.id],
      ['restore_task', owner.id],
      ['archive_task', owner.id],
      ['delete_task', owner.id]
    ]);
    expect(audited(state)[0].details).toMatchObject({
      taskId: 'tiaojia',
      name: '  调价（二）  ',
      result: { before: { name: '调价' }, after: { name: '调价（二）' } }
    });
    expect((await space(state).history(admin, { taskId: 'tiaojia' })).commits.map(commit => commit.id)).toEqual([head]);
    expect((await space(state).commit(viewer, head)).records).toHaveProperty('category-tiaojia');
  });

  it('只读成员、审核者、不是所有者的编辑者与管理员调用四条命令一律 forbidden；所有者失去编辑权后同样被拒；名称、状态与审计不变（AC#12）', async () => {
    const state = await create();
    await pushed(state, 'tiaojia', '调价');
    const tasks = structuredClone(state.tasks);
    for (const caller of [viewer, reviewer, editor, admin])
      for (const command of all(state, 'tiaojia'))
        expect((await refusal(act(state, command, caller))).code, `${caller.id} ${String(command.type)}`).toBe(
          'forbidden'
        );
    demote(state, owner, 'viewer');
    for (const command of all(state, 'tiaojia'))
      expect((await refusal(act(state, command))).code, `demoted ${String(command.type)}`).toBe('forbidden');
    demote(state, owner, 'reviewer');
    for (const command of all(state, 'tiaojia'))
      expect((await refusal(act(state, command))).code, `reviewer ${String(command.type)}`).toBe('forbidden');
    expect(state.tasks).toEqual(tasks);
    expect(audited(state)).toEqual([]);
  });

  it('非所有者先得到 forbidden：分支已合并、已删除或修订号不符时，不是所有者的编辑者与管理员照样是 forbidden，不是 state 或 stale', async () => {
    const state = await create();
    const head = await pushed(state, 'landed');
    await act(state, { type: 'merge_branch', taskId: 'landed', title: '合并', description: '', expectedSource: head });
    await pushed(state, 'gone');
    await act(state, remove(state, 'gone'));
    await pushed(state, 'open');
    await act(state, rename(state, 'open', '改过一次'));
    for (const caller of [editor, admin]) {
      for (const command of [...all(state, 'landed'), ...all(state, 'gone')])
        expect((await refusal(act(state, command, caller))).code, `${caller.id} ${String(command.type)}`).toBe(
          'forbidden'
        );
      const stale = rename(state, 'open', '旧修订号', 0);
      expect((await refusal(act(state, stale, caller))).code, caller.id).toBe('forbidden');
    }
  });

  it('已合并的分支只读留档：改名、归档、恢复与删除都以 state 拒绝，名称与状态不变（AC#10）', async () => {
    const state = await create();
    const head = await pushed(state, 'landed', '丙');
    await act(state, { type: 'merge_branch', taskId: 'landed', title: '合并', description: '', expectedSource: head });
    const before = structuredClone(state.tasks['landed']);
    for (const command of all(state, 'landed')) {
      const error = await refusal(act(state, command));
      expect([error.code, error.message], String(command.type)).toEqual([
        'state',
        '已合并的分支只读留档，不能改名、归档、恢复或删除'
      ]);
    }
    expect(state.tasks['landed']).toEqual(before);
    expect(audited(state)).toEqual([]);
  });

  it('已被接替的分支同样只读留档：四条命令都以 state 拒绝，详情带接替分支', async () => {
    const state = await create();
    await pushed(state, 'original', '戊');
    await advanceMain(state, 'a');
    await act(state, {
      type: 'succeed',
      id: 'successor',
      taskId: 'original',
      expectedHead: state.tasks['original'].head,
      base: state.head,
      commits: []
    });
    for (const command of all(state, 'original')) {
      const error = await refusal(act(state, command));
      expect([error.code, error.details], String(command.type)).toEqual(['state', { successorId: 'successor' }]);
    }
    expect(state.tasks['original']).toMatchObject({ name: '戊', archivedAt: null, deletedAt: null, stateRevision: 0 });
  });

  it('已删除的分支：四条命令都以 state 拒绝（删除不能撤销）', async () => {
    const state = await create();
    await pushed(state, 'gone', '乙');
    await act(state, remove(state, 'gone'));
    const before = structuredClone(state.tasks['gone']);
    for (const command of all(state, 'gone')) {
      const error = await refusal(act(state, command));
      expect([error.code, error.message], String(command.type)).toEqual(['state', '此分支已删除']);
    }
    expect(state.tasks['gone']).toEqual(before);
  });

  it('名下有进行中的变更请求时归档与删除以 state 拒绝、出路是先撤回；升级前遗留的未送审变更请求同样拦下；撤回之后可以归档与删除；改名不受影响（AC#8、AC#11）', async () => {
    const state = await create('review');
    const head = await pushed(state, 'reviewing', '丙');
    await act(state, {
      type: 'submit',
      id: 'reviewing-pr',
      taskId: 'reviewing',
      title: '审核',
      description: '',
      expectedSource: head
    });
    for (const command of [archive(state, 'reviewing'), remove(state, 'reviewing')]) {
      const error = await refusal(act(state, command));
      expect([error.code, error.message], String(command.type)).toEqual([
        'state',
        '分支有进行中的变更请求：先撤回变更请求'
      ]);
    }
    expect(await act(state, rename(state, 'reviewing', '审核中也能改名'))).toMatchObject({ revision: 1 });
    await act(state, { type: 'pr_state', prId: 'reviewing-pr', status: 'closed', expectedRevision: 0 });
    expect(await act(state, archive(state, 'reviewing'))).toMatchObject({ revision: 2 });

    // 升级前遗留、未送审的变更请求（草稿）：归档后它将既不能送审也无从处理，同样拦下
    await pushed(state, 'legacy', '丁');
    await act(state, {
      type: 'pr',
      id: 'legacy-pr',
      taskId: 'legacy',
      title: '草稿',
      description: '',
      target: 'shared'
    });
    for (const command of [archive(state, 'legacy'), remove(state, 'legacy')])
      expect((await refusal(act(state, command))).code, String(command.type)).toBe('state');
    await act(state, { type: 'pr_state', prId: 'legacy-pr', status: 'closed', expectedRevision: 0 });
    expect(await act(state, remove(state, 'legacy'))).toMatchObject({ after: { deleted: true } });
  });

  it('恢复只对已归档的分支有效，已归档的不能再归档，也不能改名（先恢复）', async () => {
    const state = await create();
    await pushed(state, 'b', '乙');
    const restoring = await refusal(act(state, restore(state, 'b')));
    expect([restoring.code, restoring.message]).toEqual(['state', '此分支没有归档']);
    await act(state, archive(state, 'b'));
    const again = await refusal(act(state, archive(state, 'b')));
    expect([again.code, again.message]).toEqual(['state', '此分支已归档']);
    const renaming = await refusal(act(state, rename(state, 'b', '新名称')));
    expect([renaming.code, renaming.message]).toEqual(['state', '此分支已归档，先恢复再改名']);
    expect(state.tasks['b']).toMatchObject({ name: '乙', stateRevision: 1 });
  });

  it('修订号不符按 stale 拒绝并带回当前修订号：两次改名用同一个预期修订号，只有先到的生效（不丢更新）', async () => {
    const state = await create();
    await pushed(state, 'b', '乙');
    await act(state, rename(state, 'b', '甲设备改的', 0));
    const error = await refusal(act(state, rename(state, 'b', '乙设备改的', 0)));
    expect([error.code, error.details]).toEqual(['stale', { current: 1 }]);
    expect(state.tasks['b']).toMatchObject({ name: '甲设备改的', stateRevision: 1 });
    for (const command of [archive(state, 'b', 0), restore(state, 'b', 7), remove(state, 'b', 2)])
      expect((await refusal(act(state, command))).code, String(command.type)).toBe('stale');
  });

  it('同一个幂等键重试返回原回执，只执行一次、只有一条审计；换参数复用同一个幂等键被拒（AC#14）', async () => {
    const state = await create();
    await pushed(state, 'b', '乙');
    const command = rename(state, 'b', '改一次');
    const first = await act(state, command, owner, 'rename-once');
    expect(await act(state, command, owner, 'rename-once')).toEqual(first);
    expect(state.tasks['b']).toMatchObject({ name: '改一次', stateRevision: 1 });
    expect(audited(state)).toHaveLength(1);
    const reused = await refusal(act(state, { ...command, name: '换了名称' }, owner, 'rename-once'));
    expect(reused.code).toBe('idempotency');
  });

  it('四条命令只加载这条分支与它名下的变更请求，按平台的锁顺序取锁（ADMIN-US-290 阶段 C，构建计划 §6）：改名锁调用者与分支引用、再读名下的变更请求；归档、恢复与删除先锁团队行（与建变更请求、送审串行），再锁调用者、名下的变更请求与分支引用', async () => {
    // 核对的是引擎的加载器：四条命令是 Admin 自己的，不走平台的命令入口，整套服务端也不记它们读了什么、锁了什么
    const prepared = await create();
    await pushed(prepared, 'b', '乙');
    await pushed(prepared, 'other', '别的分支');
    const workspace = engineOf(prepared);
    const { state } = workspace;
    // 按 C09 的转换表依次走一遍：改名 → 归档 → 恢复 → 删除，四条命令各断言一次加载顺序
    const builds = [
      () => rename(state, 'b', '新名称'),
      () => archive(state, 'b'),
      () => restore(state, 'b'),
      () => remove(state, 'b')
    ];
    const calls: Record<string, string[]> = {
      rename_task: ['workbench', 'lockMembers', 'task', 'taskPrs', 'receipt'],
      archive_task: ['workbench', 'lockTeam', 'lockMembers', 'lockTaskPrs', 'task', 'receipt'],
      restore_task: ['workbench', 'lockTeam', 'lockMembers', 'lockTaskPrs', 'task', 'receipt'],
      delete_task: ['workbench', 'lockTeam', 'lockMembers', 'lockTaskPrs', 'task', 'receipt']
    };
    for (const build of builds) {
      const command = build();
      await act(state, command);
      expect(workspace.lastCalls, command.type).toEqual(calls[command.type]);
      expect(Object.keys(workspace.lastLoaded!.tasks), command.type).toEqual(['b']);
    }
  });
});

describe('已归档与已删除的分支不能再写入（ADMIN-US-253 步骤二，AC#16 的服务端部分）', () => {
  /**
   * 一条已推送的分支，名下有一条已撤回的变更请求（供重开），然后按 `ending` 归档或删除。
   *
   * @returns 分支头
   */
  async function closed(state: Workspace, id: string, ending: 'archive' | 'delete'): Promise<string> {
    const head = await pushed(state, id);
    await act(state, { type: 'pr', id: `${id}-pr`, taskId: id, title: id, description: '', target: 'shared' });
    await act(state, { type: 'pr_state', prId: `${id}-pr`, status: 'closed', expectedRevision: 0 });
    await act(state, ending === 'archive' ? archive(state, id) : remove(state, id));
    return head;
  }

  it.each([
    ['archive', '此分支已归档'],
    ['delete', '此分支已删除']
  ] as const)(
    '%s 之后推送、建变更请求、重开、送审、一键合并与更新都以 state 拒绝，分支头、变更请求与版本不变',
    async (ending, message) => {
      const state = await create();
      await advanceMain(state, 'a');
      const head = await closed(state, 'b', ending);
      const prs = structuredClone(state.prs);
      const next = await version(state, 'b-2', head, category('b-2'));
      const commands: Record<string, unknown>[] = [
        { type: 'upload', register: null, taskId: 'b', expectedHead: head, commits: [next] },
        { type: 'pr', id: 'b-new-pr', taskId: 'b', title: '新的', description: '', target: 'shared' },
        { type: 'pr_state', prId: 'b-pr', status: 'review', expectedRevision: 1 },
        { type: 'pr_state', prId: 'b-pr', status: 'draft', expectedRevision: 1 },
        { type: 'submit', id: 'b-submit', taskId: 'b', title: '送审', description: '', expectedSource: head },
        { type: 'merge_branch', taskId: 'b', title: '合并', description: '', expectedSource: head },
        { type: 'succeed', id: 'b-next', taskId: 'b', expectedHead: head, base: state.head, commits: [] }
      ];
      for (const command of commands) {
        const error = await refusal(act(state, command));
        expect([error.code, error.message], String(command['type'])).toEqual(['state', message]);
      }
      expect(state.tasks['b'].head).toBe(head);
      expect(state.prs).toEqual(prs);
      expect(space(state).store.record('b-2')).toBeUndefined();
      expect(Object.keys(state.tasks)).not.toContain('b-next');
    }
  );

  it('非所有者对已归档、已删除的分支推送仍先得到 forbidden', async () => {
    const state = await create();
    for (const ending of ['archive', 'delete'] as const) {
      const id = `b-${ending}`;
      const head = await closed(state, id, ending);
      const next = await version(state, `${id}-2`, head, category(`${id}-2`), editor);
      const error = await refusal(
        act(state, { type: 'upload', register: null, taskId: id, expectedHead: head, commits: [next] }, editor)
      );
      expect(error.code, ending).toBe('forbidden');
      expect(state.tasks[id].head, ending).toBe(head);
    }
  });

  it.each(['archive', 'delete'] as const)(
    '从 %s 的分支另存为新分支照常放行，新分支的状态是初始值（AC#16 的「另存为新分支」）',
    async ending => {
      const state = await create();
      const head = await closed(state, 'b', ending);
      const saved = await version(state, 'saved-1', head, category('saved'));
      expect(
        await act(state, {
          type: 'fork',
          id: 'saved',
          name: '另存的',
          taskId: 'b',
          expectedHead: head,
          commits: [saved]
        })
      ).toEqual({ taskId: 'saved', head: 'saved-1' });
      expect(state.tasks['saved']).toEqual({
        id: 'saved',
        name: '另存的',
        ownerId: owner.id,
        base: state.tasks['b'].base,
        head: 'saved-1',
        originTaskId: 'b',
        succeededFrom: null,
        originBase: null,
        archivedAt: null,
        deletedAt: null,
        stateRevision: 0,
        stateChangedAt: null,
        stateChangedBy: null,
        // 两份审核资格名单（ADMIN-US-254）：另存的人是唯一的历任所有者，版本作者并入原分支的
        pastOwners: [owner.id],
        versionAuthors: [owner.id],
        transfer: null
      });
      expect(await act(state, rename(state, 'saved', '另存后改名'))).toMatchObject({ revision: 1 });
    }
  );
});
