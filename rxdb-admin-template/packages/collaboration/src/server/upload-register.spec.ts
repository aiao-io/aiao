/**
 * 首次推送在上传命令里登记分支（ADMIN-US-229 步骤一，AC#4 与 AC#8 的服务端部分）：分支仅在此设备、从未推送时，
 * 上传带上登记信息（分支名称与起点版本），服务端在同一个事务里写入分支行再接受版本；起点必须在主干的第一父链上，
 * 本机落后于主干不被拒；重试按回执原样返回；没有编辑权、向别人的分支登记、起点对不上都被拒绝。
 */
import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import {
  CollaborationError,
  type Command,
  type Commit,
  type Identity,
  type Records,
  type Workspace
} from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { parseCommand } from './input.js';
import { MemoryWorkspace } from './memory.testing.js';

const admin: Identity = { id: 'admin', email: 'admin@example.test', verified: true };
const editor: Identity = { id: 'editor', email: 'editor@example.test', verified: true };
const viewer: Identity = { id: 'viewer', email: 'viewer@example.test', verified: true };
let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
const spaces = new WeakMap<Workspace, MemoryWorkspace>();

function create(): Workspace {
  const workspace = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  spaces.set(workspace.state, workspace);
  return workspace.state;
}
const act = (
  state: Workspace,
  command: Record<string, unknown>,
  actor = admin,
  operationId = `operation-${++serial}`
) => spaces.get(state)!.run(actor, { ...command, operationId } as Command, env());
const contentOf = async (state: Workspace, id: string) => (await spaces.get(state)!.commit(admin, id)).records;
async function commit(
  state: Workspace,
  id: string,
  parent: string,
  after: Records,
  authorId = admin.id
): Promise<Commit> {
  return taskCommit({ id, parent, authorId, message: id, changes: diffAssets(await contentOf(state, parent), after) });
}
const codeOf = async (work: () => Promise<unknown>) => {
  try {
    await work();
  } catch (error) {
    return error instanceof CollaborationError ? error.code : 'unexpected';
  }
  return 'none';
};
const category = (name: string): Records => ({ [`category-${name}`]: { entity: 'AssetCategory', fields: { name } } });

async function invite(state: Workspace, member: Identity, permissions: string[]) {
  const id = `invite-${member.id}`;
  await act(state, {
    type: 'invite',
    id,
    email: member.email,
    permissions,
    tokenHash: id,
    expiresAt: 5000,
    expectedVersion: 0
  });
  await act(state, { type: 'accept_invite', id, tokenHash: id }, member);
}

/** 主干前进一个版本：经一条普通分支合并（免审批的空间）。 */
async function advanceMain(state: Workspace, name: string) {
  const taskId = `main-${name}`;
  await act(state, { type: 'task', id: taskId, name: taskId, expectedHead: state.head });
  const before = await contentOf(state, state.head);
  await act(state, {
    type: 'upload',
    taskId,
    expectedHead: state.head,
    commits: [await commit(state, `commit-${name}`, state.head, { ...before, ...category(name) })],
    register: null
  });
  await act(state, { type: 'pr', id: taskId, taskId, title: taskId, description: '', target: 'shared' });
  await act(state, { type: 'pr_state', prId: taskId, status: 'review', expectedRevision: 0 });
  await act(state, { type: 'candidate', prId: taskId, expectedRevision: 1, resolutions: [] });
  const candidate = state.prs[taskId].candidateId!;
  await act(state, {
    type: 'merge',
    prId: taskId,
    candidateId: candidate,
    expectedSource: state.candidates[candidate].source,
    expectedTarget: state.head
  });
}

describe('首次推送在上传里登记分支（ADMIN-US-229 步骤一）', () => {
  it('分支仅在此设备：带登记信息的上传写入分支行（所有者是我、起点是声明的起点）并接受版本', async () => {
    const state = create();
    const start = state.head;
    const version = await commit(state, 'local-1', start, category('首次推送'));
    const result = await act(state, {
      type: 'upload',
      taskId: 'branch-1',
      expectedHead: start,
      commits: [version],
      register: { name: '调整报价', base: start }
    });
    expect(result).toMatchObject({ taskId: 'branch-1', head: 'local-1' });
    expect(state.tasks['branch-1']).toMatchObject({
      name: '调整报价',
      ownerId: admin.id,
      base: start,
      head: 'local-1'
    });
  });

  it('本机落后于主干不被拒：起点是建分支时的旧主干头，仍在主干第一父链上', async () => {
    const state = create();
    await policyFree(state);
    const start = state.head;
    const version = await commit(state, 'local-behind', start, category('落后时建的分支'));
    await advanceMain(state, 'a');
    await advanceMain(state, 'b');
    expect(state.head).not.toBe(start);
    await act(state, {
      type: 'upload',
      taskId: 'branch-behind',
      expectedHead: start,
      commits: [version],
      register: { name: '落后', base: start }
    });
    expect(state.tasks['branch-behind']).toMatchObject({ base: start, head: 'local-behind' });
  });

  it('重试（同一个幂等键）按回执原样返回：云端只有一条分支、一个版本', async () => {
    const state = create();
    const start = state.head;
    const command = {
      type: 'upload',
      taskId: 'branch-retry',
      expectedHead: start,
      commits: [await commit(state, 'local-retry', start, category('重试'))],
      register: { name: '重试', base: start }
    };
    const first = await act(state, command, admin, 'same-operation');
    const second = await act(state, command, admin, 'same-operation');
    expect(second).toEqual(first);
    expect(Object.keys(state.tasks).filter(id => id === 'branch-retry')).toHaveLength(1);
  });

  it('起点不在主干第一父链上：以 ancestry 拒绝，不写分支行', async () => {
    const state = create();
    const start = state.head;
    const code = await codeOf(async () =>
      act(state, {
        type: 'upload',
        taskId: 'branch-orphan',
        expectedHead: 'not-on-main',
        commits: [
          taskCommit({
            id: 'local-orphan',
            parent: 'not-on-main',
            authorId: admin.id,
            message: 'orphan',
            changes: diffAssets(await contentOf(state, start), category('游离'))
          })
        ],
        register: { name: '游离起点', base: 'not-on-main' }
      })
    );
    expect(code).toBe('ancestry');
    expect(state.tasks['branch-orphan']).toBeUndefined();
  });

  it('分支不存在又没带登记信息：not_found', async () => {
    const state = create();
    const code = await codeOf(async () =>
      act(state, {
        type: 'upload',
        taskId: 'branch-missing',
        expectedHead: state.head,
        commits: [await commitOn(state, state.head)],
        register: null
      })
    );
    expect(code).toBe('not_found');
  });

  it('没有编辑权的成员带登记信息上传：forbidden，不写分支行', async () => {
    const state = create();
    await invite(state, viewer, ['read']);
    const start = state.head;
    const code = await codeOf(async () =>
      act(
        state,
        {
          type: 'upload',
          taskId: 'branch-viewer',
          expectedHead: start,
          commits: [await commit(state, 'local-viewer', start, category('只读'), viewer.id)],
          register: { name: '只读', base: start }
        },
        viewer
      )
    );
    expect(code).toBe('forbidden');
    expect(state.tasks['branch-viewer']).toBeUndefined();
  });

  it('向别人的已推送分支上传：带与不带登记信息都 forbidden，分支头不变', async () => {
    const state = create();
    await invite(state, editor, ['read', 'edit', 'comment']);
    const start = state.head;
    await act(state, {
      type: 'upload',
      taskId: 'branch-admin',
      expectedHead: start,
      commits: [await commit(state, 'local-admin', start, category('管理员的'))],
      register: { name: '管理员的', base: start }
    });
    for (const register of [null, { name: '冒名', base: start }]) {
      const code = await codeOf(async () =>
        act(
          state,
          {
            type: 'upload',
            taskId: 'branch-admin',
            expectedHead: 'local-admin',
            commits: [
              await commit(state, `local-editor-${register ? 'r' : 'n'}`, 'local-admin', category('编辑者'), editor.id)
            ],
            register
          },
          editor
        )
      );
      expect(code).toBe('forbidden');
    }
    expect(state.tasks['branch-admin'].head).toBe('local-admin');
  });

  it('已登记的分支再带登记信息、起点对不上：invalid', async () => {
    const state = create();
    await policyFree(state);
    const start = state.head;
    await act(state, {
      type: 'upload',
      taskId: 'branch-twice',
      expectedHead: start,
      commits: [await commit(state, 'local-twice', start, category('第一次'))],
      register: { name: '第一次', base: start }
    });
    await advanceMain(state, 'c');
    const code = await codeOf(async () =>
      act(state, {
        type: 'upload',
        taskId: 'branch-twice',
        expectedHead: 'local-twice',
        commits: [await commit(state, 'local-twice-2', 'local-twice', category('第二次'))],
        register: { name: '第一次', base: state.head }
      })
    );
    expect(code).toBe('invalid');
  });

  it('上传命令必须带 register 字段（可为 null）；登记信息只收名称与起点', async () => {
    const state = create();
    // 线上格式：日期是字符串（与浏览器经 HTTP 发来的一样）
    const wire = JSON.parse(JSON.stringify(await commitOn(state, state.head))) as unknown;
    const base = { type: 'upload', taskId: 'b', expectedHead: state.head, commits: [wire], operationId: 'op' };
    expect(() => parseCommand({ ...base })).toThrow();
    expect(() => parseCommand({ ...base, register: { name: '名', base: state.head, extra: 1 } })).toThrow();
    expect(() => parseCommand({ ...base, register: { name: ' ', base: state.head } })).toThrow();
    expect(parseCommand({ ...base, register: null })).toMatchObject({ register: null });
    expect(parseCommand({ ...base, register: { name: '名', base: state.head } })).toMatchObject({
      register: { name: '名', base: state.head }
    });
  });
});

/** 在 `parent` 上加一条分类的版本（作者是管理员）。 */
async function commitOn(state: Workspace, parent: string): Promise<Commit> {
  return commit(state, `local-${++serial}`, parent, category(`c${serial}`));
}

/** 把空间改成免审批（零审批阶段），主干可以直接合并前进。 */
async function policyFree(state: Workspace) {
  await act(state, { type: 'policy', stages: [], expectedVersion: state.policy.version });
}
