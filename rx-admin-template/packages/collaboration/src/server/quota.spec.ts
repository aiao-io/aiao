import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import type { Command, Identity, Permission, QuotaSettings, Records, Workspace } from '../model.js';
import { quotaLimits } from '../quota-limits.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { AdminTestStack } from './admin-stack.testing.js';
import { quotaSettings } from './config.js';
import { commitBytes, defaultQuota } from './quota.js';

/**
 * 工作台的配额、成员份额与用量（ADMIN-US-248 AC#5～AC#8 的服务端部分）：在内存里的整套服务端（`AdminTestStack`）上走完整的命令流程，断言
 * 判定点、详情、零残留、合并不判定、越过 80% 的通知与部署配置的校验。
 */
const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
const spaces = new WeakMap<Workspace, AdminTestStack>();
const space = (state: Workspace) => spaces.get(state)!;
const create = (quota: Partial<QuotaSettings>) => {
  const workspace = AdminTestStack.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env(),
    { quota: { ...defaultQuota, ...quota } }
  );
  spaces.set(workspace.state, workspace);
  return workspace.state;
};
const join = (state: Workspace, id: string, permissions: readonly Permission[]): Identity => {
  state.members[id] = { id, email: `${id}@example.test`, permissions: [...permissions], generation: 1, active: true };
  return { id, email: `${id}@example.test`, verified: true };
};
const act = (state: Workspace, command: Record<string, unknown>, actor = admin) =>
  space(state).run(actor, { ...command, operationId: `operation-${++serial}` } as Command, env());
const category = (name: string): Records => ({ [`c-${name}`]: { entity: 'AssetCategory', fields: { name } } });
/** `who` 从此刻的主干起一条分支，推送 `count` 个各新增一条分类的版本（只建分支、不推送时 count 为 0）。 */
async function pushed(state: Workspace, who: Identity, id: string, count: number) {
  const base = state.head;
  await act(state, { type: 'task', id, name: id, expectedHead: base }, who);
  return push(state, who, id, base, count);
}
async function push(state: Workspace, who: Identity, id: string, parent: string, count: number) {
  const commits = [];
  let head = parent;
  for (let index = 0; index < count; index++) {
    const commit = taskCommit({
      id: `${id}-v${++serial}`,
      parent: head,
      authorId: who.id,
      message: id,
      changes: diffAssets({}, category(`${id}-${serial}`))
    });
    commits.push(commit);
    head = commit.commitId;
  }
  return act(state, { type: 'upload', register: null, taskId: id, expectedHead: parent, commits }, who);
}
/** 推送一个版本、送审、批准并合并：主干版本数加一。 */
async function land(state: Workspace, reviewer: Identity, id: string) {
  await pushed(state, admin, id, 1);
  const submitted = await act(state, {
    type: 'submit',
    id: `pr-${id}`,
    taskId: id,
    title: id,
    description: '',
    expectedSource: state.tasks[id].head
  });
  const candidate = state.candidates[String(submitted['candidateId'])];
  await act(
    state,
    {
      type: 'review',
      prId: `pr-${id}`,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    },
    reviewer
  );
  return act(state, {
    type: 'merge',
    prId: `pr-${id}`,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target
  });
}

describe('配额与份额的判定（ADMIN-US-248 AC#5、AC#6、AC#7）', () => {
  it('推送记下存储与写入者的分支用量；主干版本数只随合并增长', async () => {
    const state = create({});
    const reviewer = join(state, 'reviewer', rolePresets.reviewer);
    await pushed(state, admin, 'a', 2);
    expect(state.memberUsage['admin'].versions).toBe(2);
    expect(state.usage.versions).toBe(0);
    expect(state.usage.storage).toBeGreaterThan(0);
    await land(state, reviewer, 'b');
    expect(state.usage.versions).toBe(1);
    expect(state.memberUsage['admin'].versions).toBe(3);
  });

  it('存储超过配额：推送整笔被拒（limit，写明哪一项、用量与配额），云端没有新增分支或版本', async () => {
    const state = create({ storage: 200 });
    await act(state, { type: 'task', id: 'big', name: 'big', expectedHead: state.head });
    const before = structuredClone({ tasks: state.tasks, usage: state.usage, memberUsage: state.memberUsage });
    await expect(push(state, admin, 'big', state.head, 3)).rejects.toMatchObject({
      code: 'limit',
      details: { item: 'storage', used: 0, quota: 200 }
    });
    expect({ tasks: state.tasks, usage: state.usage, memberUsage: state.memberUsage }).toEqual(before);
  });

  it('单个成员推满自己的份额（版本数）时被拒；别的成员不受影响', async () => {
    // 主干版本数配额 10、份额 20%：每人至多 2 个分支版本
    const state = create({ versions: 10, share: 20 });
    const ding = join(state, 'ding', rolePresets.editor);
    const bing = join(state, 'bing', rolePresets.editor);
    await pushed(state, bing, 'bing-1', 2);
    await act(state, { type: 'task', id: 'bing-2', name: 'bing-2', expectedHead: state.head }, bing);
    await expect(push(state, bing, 'bing-2', state.head, 1)).rejects.toMatchObject({
      code: 'limit',
      details: { item: 'member-versions', used: 2, quota: 2 }
    });
    await expect(pushed(state, ding, 'ding-1', 1)).resolves.toMatchObject({ taskId: 'ding-1' });
  });

  it('主干版本数已达配额：新的上传被拒，合并已上传的分支不判定（用量可以略超 100%）；另存为新分支同样判定', async () => {
    const state = create({ versions: 2, share: 100 });
    const reviewer = join(state, 'reviewer', rolePresets.reviewer);
    const geng = join(state, 'geng', rolePresets.editor);
    const xin = join(state, 'xin', rolePresets.editor);
    await pushed(state, geng, 'waiting', 1);
    await land(state, reviewer, 'first');
    await land(state, reviewer, 'second');
    expect(state.usage.versions).toBe(2);
    await act(state, { type: 'task', id: 'late', name: 'late', expectedHead: state.head }, xin);
    await expect(push(state, xin, 'late', state.head, 1)).rejects.toMatchObject({
      code: 'limit',
      details: { item: 'versions', used: 2, quota: 2 }
    });
    const fork = taskCommit({
      id: 'fork-v',
      parent: state.tasks['waiting'].head,
      authorId: geng.id,
      message: 'fork',
      changes: diffAssets({}, category('fork'))
    });
    await expect(
      act(
        state,
        {
          type: 'fork',
          id: 'forked',
          name: 'forked',
          taskId: 'waiting',
          expectedHead: state.tasks['waiting'].head,
          commits: [fork]
        },
        geng
      )
    ).rejects.toMatchObject({ code: 'limit', details: { item: 'versions' } });
    // 已上传的分支照常送审并合并
    const submitted = await act(
      state,
      {
        type: 'submit',
        id: 'pr-waiting',
        taskId: 'waiting',
        title: 'waiting',
        description: '',
        expectedSource: state.tasks['waiting'].head
      },
      geng
    );
    const candidate = state.candidates[String(submitted['candidateId'])];
    await act(
      state,
      {
        type: 'review',
        prId: 'pr-waiting',
        candidateId: candidate.id,
        expectedSource: candidate.source,
        decision: 'approve',
        reason: '',
        expectedRevision: 0
      },
      reviewer
    );
    await act(state, {
      type: 'merge',
      prId: 'pr-waiting',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    });
    expect(state.usage.versions).toBe(3);
  });

  it('越过 80% 时给持有 manage 的有效成员各写一条「用量接近上限」（含触发越线的那一位），编辑者不收；同一项只发一次', async () => {
    const state = create({ versions: 5, share: 100 });
    const reviewer = join(state, 'reviewer', rolePresets.reviewer);
    join(state, 'second', rolePresets.admin);
    join(state, 'editor', rolePresets.editor);
    for (const id of ['a', 'b', 'c']) await land(state, reviewer, id);
    const from = state.notifications.length;
    await land(state, reviewer, 'd');
    const near = state.notifications.slice(from).filter(notice => notice.kind === 'quota-near-limit');
    expect(near.map(notice => [notice.userId, notice.prId, notice.details])).toEqual([
      ['admin', null, { item: 'versions', used: 4, quota: 5 }],
      ['second', null, { item: 'versions', used: 4, quota: 5 }]
    ]);
    const later = state.notifications.length;
    await land(state, reviewer, 'e');
    expect(state.notifications.slice(later).filter(notice => notice.kind === 'quota-near-limit')).toEqual([]);
  });

  it('生效的配额：工作区行上的覆盖值优先，没有时取部署级默认值；份额向下取整', () => {
    expect(quotaLimits({ quota: { versions: null, storage: null } }, defaultQuota)).toEqual({
      versions: 50_000,
      storage: 1024 ** 3,
      memberVersions: 10_000,
      memberBytes: Math.floor(1024 ** 3 / 5)
    });
    expect(quotaLimits({ quota: { versions: 7, storage: null } }, { ...defaultQuota, share: 50 })).toMatchObject({
      versions: 7,
      memberVersions: 3
    });
    expect(commitBytes({ units: [] })).toBe(2);
  });

  it('一份变更的字节数只量一次：配额、写附表与用量各要一次，换成别的形态也还是那一份', () => {
    let measured = 0;
    const units = [{ toJSON: () => ({ name: '名称', measured: ++measured }) }];
    const bytes = new TextEncoder().encode(JSON.stringify([{ name: '名称', measured: 1 }])).length;
    expect(commitBytes({ units })).toBe(bytes);
    expect(commitBytes({ units })).toBe(bytes);
    expect(measured).toBe(1);
    // 内容相同的另一份另量
    expect(commitBytes({ units: [...units] })).toBe(bytes);
    expect(measured).toBe(2);
  });
});

describe('部署配置（ADMIN-US-248 AC#8）', () => {
  it('没有给出时按部署手册的默认值；取值不合法时报配置错误并指出变量名', () => {
    expect(quotaSettings({})).toEqual(defaultQuota);
    expect(
      quotaSettings({
        ADMIN_QUOTA_MAIN_VERSIONS: '1000',
        ADMIN_QUOTA_STORAGE_BYTES: '2048',
        ADMIN_QUOTA_MEMBER_SHARE: '50',
        ADMIN_FIRST_LOAD_HINT_VERSIONS: '300'
      })
    ).toEqual({ versions: 1000, storage: 2048, share: 50, historyHint: 300 });
    for (const [name, value] of [
      ['ADMIN_QUOTA_MAIN_VERSIONS', '-1'],
      ['ADMIN_QUOTA_STORAGE_BYTES', '1.5'],
      ['ADMIN_QUOTA_MAIN_VERSIONS', 'many'],
      ['ADMIN_QUOTA_MEMBER_SHARE', '0'],
      ['ADMIN_QUOTA_MEMBER_SHARE', '101'],
      ['ADMIN_FIRST_LOAD_HINT_VERSIONS', '1e3']
    ])
      expect(() => quotaSettings({ [name]: value }), `${name}=${value}`).toThrow(
        expect.objectContaining({ code: 'configuration', details: { variables: [name] } })
      );
  });
});
