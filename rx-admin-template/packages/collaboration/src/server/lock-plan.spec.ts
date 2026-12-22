/**
 * 16 种 Admin 专属命令的锁顺序（ADMIN-US-290 阶段 C 的 S4，构建计划 C10、§6、T19）：治理行与 `lock_members()` 不在了，命令按平台的锁顺序
 * 只锁用到的行——团队行 → 涉及的成员行（按用户标识）→ 变更请求行（按标识）→ `pull_meta` 行 → 引用（按引用名，共享引用 `shared` 排在
 * `tasks/…` 前面）。内存工作区记下每条命令在 PostgreSQL 上会取的锁（`lastLockLog`），这里逐条命令核对等于构建计划 §6 的那一行，并核对
 * 每条命令的锁都是全局顺序的子序列（两条命令按同一顺序取锁就不会互相等待成环）。回执在取锁之后读：并发的同一请求排在锁后面，读到先到的
 * 那一条已提交的回执原样返回。
 *
 * 取了哪些锁是引擎的加载器自己记的，只有只跑引擎的 `MemoryWorkspace` 有；工作台先在整套服务端（`AdminTestStack`）上建好——推送与送审经平台的
 * 命令入口——再把那一刻的状态与历史交给它。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Records } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { MemoryWorkspace, seedMember } from './memory.testing.js';

const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const owner = person('owner');
const editor = person('editor');
const reviewer = person('reviewer');
let serial = 0;
const fresh = (prefix: string) => `${prefix}-${++serial}`;
const env = () => ({ now: 1000, id: () => fresh('generated') });

const category = (name: string): Records => ({ [`category-${name}`]: { entity: 'AssetCategory', fields: { name } } });

/** 一个工作台：所有者推送了分支 b 并送审（变更请求 pr-b），另有一条讨论线程与给审核者的通知。 */
async function prepared() {
  const stack = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  seedMember(stack.state, owner, rolePresets.merger);
  seedMember(stack.state, editor, rolePresets.editor);
  seedMember(stack.state, reviewer, rolePresets.reviewer);
  /** 在 `bench` 上发一条命令 */
  const on =
    (bench: AdminTestStack | MemoryWorkspace) =>
    (command: Record<string, unknown>, actor: Identity = owner) =>
      bench.run(actor, { operationId: fresh('operation'), ...command } as Command, env());
  const prepare = on(stack);
  const base = stack.state.head;
  await prepare({ type: 'task', id: 'b', name: '乙', expectedHead: base });
  const before = (await stack.commit(admin, base)).records;
  const commit = taskCommit({
    id: 'b-1',
    parent: base,
    authorId: owner.id,
    message: 'b-1',
    changes: diffAssets(before, { ...before, ...category('b') })
  });
  await prepare({ type: 'upload', register: null, taskId: 'b', expectedHead: base, commits: [commit] });
  await prepare({ type: 'submit', id: 'pr-b', taskId: 'b', title: '乙', description: '', expectedSource: 'b-1' });
  await prepare({
    type: 'thread',
    id: 'thread-b',
    prId: 'pr-b',
    candidateId: null,
    recordId: null,
    field: null,
    body: '看一下',
    required: false,
    mentions: [reviewer.id]
  });
  const space = new MemoryWorkspace(structuredClone(stack.state), {}, stack.store);
  /** 接在 `parent` 上、新增一条分类的版本（另存的版本链）。 */
  const next = async (id: string, parent: string) => {
    const records = (await space.commit(admin, parent)).records;
    return taskCommit({
      id,
      parent,
      authorId: owner.id,
      message: id,
      changes: diffAssets(records, { ...records, ...category(id) })
    });
  };
  return { space, act: on(space), base, next };
}

/** 锁在全局顺序里的位次：团队行、成员行、变更请求行、`pull_meta`、引用。 */
const rank = (lock: string) => ['team', 'members', 'pr', 'pull_meta', 'ref'].indexOf(lock.split(':')[0]);

/** 一条命令的锁是全局顺序的子序列：位次不降，同一类里按标识（引用按引用名）升序。 */
function assertGlobalOrder(log: readonly string[], label: string) {
  for (let index = 1; index < log.length; index++) {
    const [previous, current] = [log[index - 1], log[index]];
    expect(rank(current), `${label}: ${previous} → ${current}`).toBeGreaterThanOrEqual(rank(previous));
    if (rank(current) === rank(previous)) expect(current > previous, `${label}: ${previous} → ${current}`).toBe(true);
  }
}

describe('Admin 专属命令按平台的锁顺序只锁用到的行（构建计划 §6）', () => {
  it('分支登记、另存、改名与通知：只锁调用者的成员行（另存与登记再锁新分支的引用，另存先共享锁主干）', async () => {
    const { space, act, next } = await prepared();
    const head = space.state.head;
    await act({ type: 'task', id: 'n', name: '新', expectedHead: head });
    expect(space.lastLockLog).toEqual(['members:owner', 'ref:tasks/n']);
    const forked = await next('f-1', 'b-1');
    await act({ type: 'fork', id: 'f', name: '另存', taskId: 'b', expectedHead: 'b-1', commits: [forked] });
    expect(space.lastLockLog).toEqual(['members:owner', 'ref:shared/share', 'ref:tasks/f']);
    await act({ type: 'rename_task', taskId: 'n', name: '改名', expectedRevision: 0 });
    expect(space.lastLockLog).toEqual(['members:owner', 'ref:tasks/n']);
    const notice = space.state.notifications.find(item => item.userId === reviewer.id);
    if (!notice) throw new Error('the reviewer has no notice');
    await act({ type: 'read_notice', id: notice.id }, reviewer);
    expect(space.lastLockLog).toEqual(['members:reviewer']);
  });

  it('归档、恢复、删除与移交：团队行 → 涉及的成员行 → 分支名下的变更请求 → 分支引用', async () => {
    const { space, act } = await prepared();
    await act({ type: 'task', id: 'c', name: '丙', expectedHead: space.state.head });
    await act({ type: 'archive_task', taskId: 'c', expectedRevision: 0 });
    expect(space.lastLockLog).toEqual(['team', 'members:owner', 'ref:tasks/c']);
    await act({ type: 'restore_task', taskId: 'c', expectedRevision: 1 });
    expect(space.lastLockLog).toEqual(['team', 'members:owner', 'ref:tasks/c']);
    await act({ type: 'delete_task', taskId: 'c', expectedRevision: 2 });
    expect(space.lastLockLog).toEqual(['team', 'members:owner', 'ref:tasks/c']);
    // 名下有变更请求的分支：变更请求行在引用之前
    await act({ type: 'transfer_task', taskId: 'b', toId: editor.id, expectedRevision: 0 });
    expect(space.lastLockLog).toEqual(['team', 'members:editor,owner', 'pr:pr-b', 'ref:tasks/b']);
    await act({ type: 'cancel_transfer', taskId: 'b', expectedRevision: 1 });
    expect(space.lastLockLog).toEqual(['team', 'members:owner', 'pr:pr-b', 'ref:tasks/b']);
    await act({ type: 'transfer_task', taskId: 'b', toId: editor.id, expectedRevision: 2 });
    await act({ type: 'answer_transfer', taskId: 'b', accept: true, expectedRevision: 3 }, editor);
    expect(space.lastLockLog).toEqual(['team', 'members:editor', 'pr:pr-b', 'ref:tasks/b']);
  });

  it('接替登记：团队行 → 调用者 → 被接替分支名下的变更请求 → 主干（共享）→ 两条分支的引用按名字；来源链在取锁之前读完', async () => {
    const { space, act } = await prepared();
    await act({ type: 'succeed', id: 'a-next', taskId: 'b', expectedHead: 'b-1', base: space.state.head, commits: [] });
    expect(space.lastLockLog).toEqual([
      'team',
      'members:owner',
      'pr:pr-b',
      'ref:shared/share',
      'ref:tasks/a-next',
      'ref:tasks/b'
    ]);
    expect(space.lastCalls?.slice(0, 2)).toEqual(['workbench', 'taskLineage']);
  });

  it('讨论：调用者与被提及的人 → 变更请求行（锚定到记录时再共享锁主干）；订阅只锁 pull_meta 行', async () => {
    const { space, act } = await prepared();
    await act(
      {
        type: 'thread',
        id: 'thread-2',
        prId: 'pr-b',
        candidateId: null,
        recordId: null,
        field: null,
        body: '再看',
        required: false,
        mentions: [editor.id, admin.id]
      },
      reviewer
    );
    expect(space.lastLockLog).toEqual(['members:admin,editor,reviewer', 'pr:pr-b']);
    await act({ type: 'reply', threadId: 'thread-b', body: '好', mentions: [] }, reviewer);
    expect(space.lastLockLog).toEqual(['members:reviewer', 'pr:pr-b']);
    const comment = space.state.threads['thread-b'].comments[0];
    await act({
      type: 'edit_comment',
      threadId: 'thread-b',
      commentId: comment.id,
      body: '改过',
      deleted: false,
      expectedRevision: comment.revision
    });
    expect(space.lastLockLog).toEqual(['members:owner', 'pr:pr-b']);
    await act({
      type: 'resolve_thread',
      threadId: 'thread-b',
      resolved: true,
      expectedRevision: space.state.threads['thread-b'].revision
    });
    expect(space.lastLockLog).toEqual(['members:owner', 'pr:pr-b']);
    await act({ type: 'subscribe', prId: 'pr-b', subscribed: true }, editor);
    expect(space.lastLockLog).toEqual(['members:editor', 'pull_meta:pr-b']);
  });

  it('每条 Admin 专属命令的锁都是全局顺序的子序列；回执在取锁之后读，重放同样取锁', async () => {
    const { space, next } = await prepared();
    const forked = await next('y-1', 'b-1');
    const commands: [Record<string, unknown>, Identity][] = [
      [{ type: 'task', id: 'z', name: 'z', expectedHead: space.state.head }, owner],
      [{ type: 'fork', id: 'y', name: 'y', taskId: 'b', expectedHead: 'b-1', commits: [forked] }, owner],
      [{ type: 'transfer_task', taskId: 'b', toId: editor.id, expectedRevision: 0 }, owner],
      [{ type: 'subscribe', prId: 'pr-b', subscribed: true }, reviewer],
      [
        { type: 'succeed', id: 'a', taskId: 'z', expectedHead: space.state.head, base: space.state.head, commits: [] },
        owner
      ]
    ];
    for (const [command, actor] of commands) {
      const operationId = fresh('operation');
      await space.run(actor, { ...command, operationId } as Command, env());
      const first = space.lastLockLog;
      assertGlobalOrder(first ?? [], String(command['type']));
      await space.run(actor, { ...command, operationId } as Command, env());
      expect(space.lastLockLog, `${String(command['type'])} replay`).toEqual(first);
      expect(space.lastCalls?.at(-1), `${String(command['type'])} replay`).toBe('receipt');
    }
  });
});
