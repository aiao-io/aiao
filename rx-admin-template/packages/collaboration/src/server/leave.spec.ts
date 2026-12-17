import { describe, expect, it } from 'vitest';
import { stageProgress } from '../approval.js';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type Permission } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { parseCommand } from './input.js';
import { MemoryWorkspace } from './memory.testing.js';
import { governanceLock } from './scope.js';
import { broadcastOf } from './signal.js';
import { stateChanges } from './state-changes.js';

/**
 * 退出工作台（ADMIN-US-272）的服务端规则：有效成员即可退出，成员行停用、代次递增、已有批准失效；退出按 C08 的六项俱全不变式判定
 * （唯一的管理员不先接任即被拒，另有只持有成员管理的自定义成员也一样；只剩本人一名成员时被拒）；名下有进行中的分支或变更请求时给
 * 退出之后的成员管理者写「成员离开后的遗留」通知，没有时不写。名下的两个数由加载器按成员计数读出，不把分支与变更请求载入局部状态。
 */

let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const second = person('second-admin');
const editor = person('editor');
const viewer = person('viewer');
const custom = person('custom');

/** 一个工作区：管理员（初始化时的唯一管理员）加上 `others` 里按角色预设或自定义权限加入的成员。 */
async function workbench(others: readonly [Identity, readonly Permission[]][] = []) {
  const space = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  const act = (who: Identity, command: Record<string, unknown>, operationId = `op-${++serial}`) =>
    space.run(who, { ...command, operationId } as Command, env());
  for (const [who, permissions] of others) {
    const preset = Object.values(rolePresets).find(
      item => item.length === permissions.length && item.every(p => permissions.includes(p))
    );
    await act(admin, {
      type: 'invite',
      id: `invite-${who.id}`,
      email: who.email,
      permissions: preset ?? rolePresets.viewer,
      tokenHash: who.id,
      expiresAt: 5000,
      expectedVersion: 0
    });
    await act(who, { type: 'accept_invite', id: `invite-${who.id}`, tokenHash: who.id });
    if (preset) continue;
    // 自定义权限组合不能经邀请授予（只接受预设），加入之后由管理员改
    await act(admin, {
      type: 'member',
      userId: who.id,
      permissions,
      active: true,
      expectedGeneration: space.state.members[who.id].generation
    });
  }
  return { space, act };
}

type Bench = Awaited<ReturnType<typeof workbench>>;

/** 建一条已推送一个版本的分支（第一次推送即登记）。 */
async function pushed({ space, act }: Bench, who: Identity, id: string) {
  const head = space.state.head;
  await act(who, { type: 'task', id, name: id, expectedHead: head });
  await act(who, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      taskCommit({
        id: `${id}-commit`,
        parent: head,
        authorId: who.id,
        message: id,
        changes: diffAssets({}, { [`${id}-category`]: { entity: 'AssetCategory', fields: { name: id } } })
      })
    ]
  });
}

/** 送审一条已推送的分支：进入审核中，合并预览随之生成。 */
const submit = ({ space, act }: Bench, who: Identity, id: string, taskId: string) =>
  act(who, { type: 'submit', id, taskId, title: id, description: '', expectedSource: space.state.tasks[taskId].head });

const rejection = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (failure: unknown) => failure
  );
  expect(error).toBeInstanceOf(CollaborationError);
  return error as CollaborationError;
};

describe('退出工作台的命令（ADMIN-US-272）', () => {
  it('请求只有幂等键，多出的字段被拒；退出对治理行加排他锁', () => {
    expect(parseCommand({ type: 'leave', operationId: 'op' })).toEqual({ type: 'leave', operationId: 'op' });
    expect(() => parseCommand({ type: 'leave', operationId: 'op', userId: 'admin' })).toThrow(CollaborationError);
    expect(governanceLock({ type: 'leave', operationId: 'op' })).toBe('update');
  });

  it('编辑者退出：成员行停用、权限清空、代次加一，撤权广播带上他；审计一条退出，详情不含邮箱；账号之外的成员不变', async () => {
    const bench = await workbench([[editor, rolePresets.editor]]);
    const before = structuredClone(bench.space.state);
    const generation = before.members[editor.id].generation;
    const result = await bench.act(editor, { type: 'leave' });
    expect(result).toEqual({
      userId: editor.id,
      generation: generation + 1,
      previousPermissions: rolePresets.editor,
      branches: 0,
      requests: 0
    });
    const after = bench.space.state;
    expect(after.members[editor.id]).toMatchObject({ active: false, permissions: [], generation: generation + 1 });
    expect(after.members[admin.id]).toEqual(before.members[admin.id]);
    const event = after.audit.at(-1)!;
    expect(event).toMatchObject({ actorId: editor.id, action: 'leave' });
    expect(JSON.stringify(event.details)).not.toContain(editor.email);
    expect(broadcastOf(stateChanges(before, after)).revoked).toEqual([editor.id]);
    // 退出之后同一会话不再能发命令，同一幂等键重发同样被拒（客户端对结果不确定按成员投影判定）
    const replay = await rejection(bench.space.run(editor, { type: 'leave', operationId: event.operationId }, env()));
    expect(replay.code).toBe('forbidden');
  });

  it('加载器只按成员计数读名下的工作：局部状态里没有分支与变更请求，只有两个数', async () => {
    const bench = await workbench([[editor, rolePresets.editor]]);
    await pushed(bench, editor, 'kept');
    await bench.act(editor, { type: 'leave' });
    expect(bench.space.lastCalls).toEqual(['governance', 'receipt', 'ownedWork']);
    expect(bench.space.lastLoaded?.tasks).toEqual({});
    expect(bench.space.lastLoaded?.prs).toEqual({});
    expect(bench.space.lastLoaded?.owned).toEqual({ [editor.id]: { branches: 1, requests: 0 } });
  });

  it('名下有 1 条已推送的分支与 1 条审核中的变更请求：两名管理员各收到一条遗留通知，详情是标识、当时的邮箱与两个数；已合并的不计入', async () => {
    const bench = await workbench([
      [second, rolePresets.admin],
      [editor, rolePresets.editor],
      [viewer, rolePresets.viewer]
    ]);
    await pushed(bench, editor, 'open');
    await submit(bench, editor, 'open-pr', 'open');
    // 已合并的分支与它的变更请求不计入：审核者批准、管理员合并
    await pushed(bench, editor, 'landed');
    await submit(bench, editor, 'landed-pr', 'landed');
    const candidate = bench.space.state.candidates[bench.space.state.prs['landed-pr'].candidateId!];
    await bench.act(admin, {
      type: 'review',
      prId: 'landed-pr',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    await bench.act(admin, {
      type: 'merge',
      prId: 'landed-pr',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    });
    const written = bench.space.state.notifications.length;
    expect(await bench.act(editor, { type: 'leave' })).toMatchObject({ branches: 1, requests: 1 });
    const notices = bench.space.state.notifications.slice(written);
    expect(notices.map(notice => notice.userId).sort()).toEqual([admin.id, second.id].sort());
    for (const notice of notices)
      expect(notice).toMatchObject({
        kind: 'member-left',
        prId: null,
        read: false,
        details: { userId: editor.id, email: editor.email, branches: 1, requests: 1 }
      });
  });

  it('名下没有进行中的分支与变更请求（只读成员）：不写遗留通知，退出仍在成员表与审计里可查', async () => {
    const bench = await workbench([[viewer, rolePresets.viewer]]);
    const written = bench.space.state.notifications.length;
    await bench.act(viewer, { type: 'leave' });
    expect(bench.space.state.notifications.slice(written)).toEqual([]);
    expect(bench.space.state.members[viewer.id].active).toBe(false);
    expect(bench.space.state.audit.at(-1)).toMatchObject({ actorId: viewer.id, action: 'leave' });
  });

  it('退出者此前的批准不再计数（代次变了，C05）', async () => {
    const bench = await workbench([
      [editor, rolePresets.editor],
      [second, rolePresets.merger]
    ]);
    await pushed(bench, editor, 'reviewed');
    await submit(bench, editor, 'reviewed-pr', 'reviewed');
    const state = bench.space.state;
    const pr = state.prs['reviewed-pr'];
    const candidate = state.candidates[pr.candidateId!];
    await bench.act(second, {
      type: 'review',
      prId: pr.id,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    const approved = () =>
      stageProgress(state.policy, state.members, state.reviews, pr, candidate, state.tasks[pr.taskId])[0].approved;
    expect(approved()).toBe(1);
    await bench.act(second, { type: 'leave' });
    expect(approved()).toBe(0);
  });

  it('唯一的管理员不先接任即退出：以 state 拒绝，成员、审计与通知不变；另有只持有成员管理的自定义成员时同样被拒', async () => {
    const bench = await workbench([
      [editor, rolePresets.editor],
      [custom, ['read', 'comment', 'manage']]
    ]);
    const before = structuredClone(bench.space.state);
    const error = await rejection(bench.act(admin, { type: 'leave' }));
    expect(error.code).toBe('state');
    expect(error.message).toBe('退出之后工作台里不再有管理员（六项权限俱全）：先指定一名成员接任管理员');
    expect(bench.space.state).toEqual(before);
  });

  it('先把编辑者设为管理员再退出：两条各自生效，审计依次是角色调整与退出；退出者名下没有遗留时谁都不收到成员离开的通知', async () => {
    const bench = await workbench([
      [editor, rolePresets.editor],
      [custom, ['read', 'comment', 'manage']]
    ]);
    await bench.act(admin, {
      type: 'member',
      userId: editor.id,
      permissions: rolePresets.admin,
      active: true,
      expectedGeneration: bench.space.state.members[editor.id].generation
    });
    await bench.act(admin, { type: 'leave' });
    const state = bench.space.state;
    expect(state.members[editor.id]).toMatchObject({ active: true, permissions: rolePresets.admin });
    expect(state.members[admin.id].active).toBe(false);
    expect(state.audit.slice(-2).map(event => event.action)).toEqual(['member', 'leave']);
    expect(state.notifications.filter(notice => notice.kind === 'member-left')).toEqual([]);
  });

  it('只剩本人一名成员时退出被拒（state），成员表与审计不变；没有任何六项俱全成员的存量工作台同样不能让最后一人退出', async () => {
    const alone = await workbench();
    const before = structuredClone(alone.space.state);
    const error = await rejection(alone.act(admin, { type: 'leave' }));
    expect(error.code).toBe('state');
    expect(error.message).toBe('工作台里只剩你一名成员，不能退出：先邀请一名成员并让他接任管理员');
    expect(alone.space.state).toEqual(before);
    // 升级前的存量工作台：没有六项俱全的成员，退出不按「从有到无」拦，但最后一名成员仍不能退出
    const legacy = await workbench([[viewer, rolePresets.viewer]]);
    legacy.space.state.members[admin.id].permissions = ['read', 'edit', 'comment', 'review', 'manage'];
    await legacy.act(viewer, { type: 'leave' });
    expect((await rejection(legacy.act(admin, { type: 'leave' }))).code).toBe('state');
  });

  it('已经退出（停用）的人再发退出被拒（forbidden），不写审计', async () => {
    const bench = await workbench([[viewer, rolePresets.viewer]]);
    await bench.act(viewer, { type: 'leave' });
    const audits = bench.space.state.audit.length;
    expect((await rejection(bench.act(viewer, { type: 'leave' }))).code).toBe('forbidden');
    expect(bench.space.state.audit).toHaveLength(audits);
  });
});
