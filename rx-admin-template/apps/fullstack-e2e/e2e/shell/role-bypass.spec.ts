import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Permission } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleLabel, rolePresets } from '../../../../../packages/rx-collaboration/src/roles.js';
import {
  satisfiesSpaceRequirement,
  spaceFeatures,
  type SpaceFeature
} from '../../../../../packages/rx-collaboration/src/space-features.js';
import { roleFixture, type Role, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  exchangeCommit,
  login,
  rows,
  scope,
  spaceSnapshot,
  state,
  type Account
} from '../support/index.js';

/**
 * 绕过界面的负例（ADMIN-US-242 AC#5，契约 C08「界面层不是安全边界」）：五个预置账号各以有效会话直接调用功能权限表里自己没有权限的
 * 每一条命令，服务端一律以无权限拒绝（403、错误码 `forbidden`），工作台的分支、版本、主干、变更请求、成员、邀请与主干保护都不变。
 * 用例按功能权限表逐行生成：表里隐藏或停用的每一行的每条命令都要在 {@link bypassProbes} 里有探针，缺了协作包的契约测试
 * （`space-features.spec.ts`）失败并指出是哪一行——之后的故事往表里加行时同时在这里加探针。
 * 没有界面文案可断言，仍带 `@bilingual` 标签在英文项目里各跑一遍，三端结果比对时语言分组一致。
 */

/** 一个账号的会话：页面与关掉它的入口。 */
interface Side {
  readonly page: Page;
  readonly id: string;
  readonly close: () => Promise<void>;
}

/** 探针要用到的夹具：编辑者的一条待审核变更请求（带当前合并预览与管理员发起的讨论）、一条待接受的邀请、一名只读成员。 */
interface Scene {
  readonly fixture: RoleFixture;
  readonly prId: string;
  readonly branchId: string;
  readonly threadId: string;
  readonly commentId: string;
  readonly invitationId: string;
  readonly viewerId: string;
}

/** 一条命令的绕过界面探针：按此刻的工作台构造这个账号要发的命令。 */
type Probe = (scene: Scene, side: Side) => Promise<Record<string, unknown>>;

/** 编辑者变更请求的此刻状态（修订号、来源分支头与合并预览）。 */
async function prState(page: Page, scene: Scene) {
  const current = await state(page, scene.fixture, scene.fixture.workbench);
  const pr = current.prs.find(item => item.id === scene.prId)!;
  return { current, pr };
}
const upload: Probe = async (scene, side) => {
  const { head } = await state(side.page, scene.fixture, scene.fixture.workbench);
  const id = `bypass-${randomUUID()}`;
  return {
    type: 'upload',
    taskId: id,
    register: { name: id, base: head },
    expectedHead: head,
    commits: [
      exchangeCommit(
        `commit-${id}`,
        head,
        side.id,
        id,
        diffRecords({}, { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: id } } }, () => 'assets')
      )
    ]
  };
};
const branch: Probe = async (scene, side) => ({
  type: 'task',
  id: `bypass-${randomUUID()}`,
  name: '绕过界面的分支',
  expectedHead: (await state(side.page, scene.fixture, scene.fixture.workbench)).head
});
const thread =
  (required: boolean): Probe =>
  async scene => ({
    type: 'thread',
    id: `bypass-${randomUUID()}`,
    prId: scene.prId,
    candidateId: null,
    recordId: null,
    field: null,
    body: '绕过界面的评论',
    required,
    mentions: []
  });
const invite: Probe = async () => ({
  type: 'invite',
  id: `bypass-${randomUUID()}`,
  email: `bypass-${randomUUID()}@example.test`,
  permissions: [...rolePresets.viewer],
  tokenHash: randomUUID(),
  expiresAt: Date.now() + 86_400_000,
  expectedVersion: 0
});

/**
 * 分支管理的四条命令（ADMIN-US-253 AC#12）：对编辑者那条已推送的分支，按它此刻的状态修订号。服务端先经 editTask() 核对编辑权与分支所有者，
 * 非所有者在状态前置（名下有审核中的变更请求）之前就以无权限拒绝。
 */
const branchState =
  (type: 'rename_task' | 'archive_task' | 'restore_task' | 'delete_task'): Probe =>
  async (scene, side) => {
    const [task] = await rows<{ state_revision: number }>(
      side.page,
      scene.fixture,
      `admin_tasks?${scope(scene.fixture.workbench)}&id=eq.${scene.branchId}&select=state_revision`
    );
    const revision = task.state_revision;
    return type === 'rename_task' ?
        { type, taskId: scene.branchId, name: '绕过界面的改名', expectedRevision: revision }
      : { type, taskId: scene.branchId, expectedRevision: revision };
  };

/** 编辑者那条已推送分支此刻的状态修订号（ADMIN-US-253 的状态行）。 */
async function branchRevision(page: Page, scene: Scene): Promise<{ revision: number }> {
  const [task] = await rows<{ state_revision: number }>(
    page,
    scene.fixture,
    `admin_tasks?${scope(scene.fixture.workbench)}&id=eq.${scene.branchId}&select=state_revision`
  );
  return { revision: task.state_revision };
}

/** 功能权限表里每个功能的每条命令的探针，键是「功能键 › 命令」（同一条命令在不同的行里对象级条件可能不同）。 */
const bypassProbes: Readonly<Record<string, Probe>> = {
  'write › upload': upload,
  'create-branch › task': branch,
  'push › task': branch,
  'push › upload': upload,
  // 送审（ADMIN-US-262）：对编辑者那条已推送的分支，带它此刻的云端分支头
  'create-change-request › submit': async (scene, side) => ({
    type: 'submit',
    id: `bypass-${randomUUID()}`,
    taskId: scene.branchId,
    title: '绕过界面的送审',
    description: '',
    expectedSource: (await state(side.page, scene.fixture, scene.fixture.workbench)).tasks.find(
      task => task.id === scene.branchId
    )!.head
  }),
  // 一键合并到主干（ADMIN-US-262 步骤四）：对编辑者那条已推送的分支；编辑者是所有者但没有合并权，其余角色没有编辑权，都以无权限拒绝
  'merge-to-main › merge_branch': async (scene, side) => ({
    type: 'merge_branch',
    taskId: scene.branchId,
    title: '绕过界面的一键合并',
    description: '',
    expectedSource: (await state(side.page, scene.fixture, scene.fixture.workbench)).tasks.find(
      task => task.id === scene.branchId
    )!.head
  }),
  // 更新分支（ADMIN-US-256）：对编辑者那条已推送的分支发接替登记（版本链为空，新起点是此刻的主干头）；服务端先经 editTask() 核对编辑权与
  // 分支所有者（在核对分支上有进行中的变更请求之前），没有编辑权的角色都以无权限拒绝
  'update-branch › succeed': async (scene, side) => {
    const current = await state(side.page, scene.fixture, scene.fixture.workbench);
    return {
      type: 'succeed',
      id: `bypass-${randomUUID()}`,
      taskId: scene.branchId,
      expectedHead: current.tasks.find(task => task.id === scene.branchId)!.head,
      base: current.head,
      commits: []
    };
  },
  // 刷新合并预览（ADMIN-US-262）：不带冲突选择；只有查看权的成员既不是作者、也没有审核权与合并权
  'refresh-preview › candidate': async (scene, side) => ({
    type: 'candidate',
    prId: scene.prId,
    expectedRevision: (await prState(side.page, scene)).pr.revision,
    resolutions: []
  }),
  // 带一条冲突选择：只有审核权的成员可以刷新过期的预览，但不能带冲突选择（ADMIN-US-262）；不带时审核者在预览仍是当前的时候
  // 得到 state 而不是 forbidden，探不出「不能管理变更请求」这一层
  'manage-change-request › candidate': async (scene, side) => ({
    type: 'candidate',
    prId: scene.prId,
    expectedRevision: (await prState(side.page, scene)).pr.revision,
    resolutions: [{ key: 'bypass/$record', choice: 'source' }]
  }),
  'manage-change-request › pr_state': async (scene, side) => ({
    type: 'pr_state',
    prId: scene.prId,
    status: 'closed',
    expectedRevision: (await prState(side.page, scene)).pr.revision
  }),
  'rename-branch › rename_task': branchState('rename_task'),
  'archive-branch › archive_task': branchState('archive_task'),
  'restore-branch › restore_task': branchState('restore_task'),
  'delete-branch › delete_task': branchState('delete_task'),
  // 分支移交（ADMIN-US-254）：对编辑者那条已推送的分支，按它此刻的状态修订号。服务端先核对调用者的资格（发起与撤回：所有者有编辑权或
  // 持有成员管理权；答复：有编辑权），在核对移交状态与接收方之前就以无权限拒绝
  'transfer-branch › transfer_task': async (scene, side) => ({
    type: 'transfer_task',
    taskId: scene.branchId,
    toId: scene.viewerId,
    expectedRevision: (await branchRevision(side.page, scene)).revision
  }),
  'answer-transfer › answer_transfer': async (scene, side) => ({
    type: 'answer_transfer',
    taskId: scene.branchId,
    accept: true,
    expectedRevision: (await branchRevision(side.page, scene)).revision
  }),
  'cancel-transfer › cancel_transfer': async (scene, side) => ({
    type: 'cancel_transfer',
    taskId: scene.branchId,
    expectedRevision: (await branchRevision(side.page, scene)).revision
  }),
  'restore-version › task': branch,
  'comment › thread': thread(false),
  'comment › reply': async scene => ({ type: 'reply', threadId: scene.threadId, body: '绕过界面的回复', mentions: [] }),
  'comment › edit_comment': async scene => ({
    type: 'edit_comment',
    threadId: scene.threadId,
    commentId: scene.commentId,
    body: '绕过界面改的评论',
    deleted: false,
    expectedRevision: 0
  }),
  'mark-required › thread': thread(true),
  'resolve-thread › resolve_thread': async scene => ({
    type: 'resolve_thread',
    threadId: scene.threadId,
    resolved: true,
    expectedRevision: 0
  }),
  'review › review': async (scene, side) => {
    const { pr, current } = await prState(side.page, scene);
    return {
      type: 'review',
      prId: pr.id,
      candidateId: pr.candidateId,
      expectedSource: current.tasks.find(task => task.id === pr.taskId)!.head,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    };
  },
  'dismiss-blocker › dismiss': async scene => ({
    type: 'dismiss',
    prId: scene.prId,
    reviewerId: scene.fixture.accounts.reviewer.id,
    reason: '绕过界面撤销',
    expectedRevision: 1
  }),
  'merge › merge': async (scene, side) => {
    const { pr, current } = await prState(side.page, scene);
    const candidate = current.candidates[pr.candidateId!];
    return {
      type: 'merge',
      prId: pr.id,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: current.head
    };
  },
  // 批准并合并（ADMIN-US-263 AC#7）：缺审核权或合并权的角色都以无权限拒绝（合并权在触发时先核对，D-19）；编辑者是作者，同样被拒
  'approve-and-merge › approve_merge': async (scene, side) => {
    const { pr, current } = await prState(side.page, scene);
    const candidate = current.candidates[pr.candidateId!];
    return {
      type: 'approve_merge',
      prId: pr.id,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: current.head,
      reason: '',
      expectedRevision: 0
    };
  },
  // 通过后自动合并的开关（ADMIN-US-263 AC#7）：没有合并权的角色都以无权限拒绝
  'auto-merge › auto_merge': async (scene, side) => ({
    type: 'auto_merge',
    prId: scene.prId,
    enabled: true,
    expectedRevision: (await prState(side.page, scene)).pr.revision
  }),
  'members › member': async scene => ({
    type: 'member',
    userId: scene.viewerId,
    permissions: [...rolePresets.admin],
    active: true,
    expectedGeneration: 1
  }),
  'invite › invite': invite,
  'invitations › invite': invite,
  'invitations › revoke_invite': async scene => ({ type: 'revoke_invite', id: scene.invitationId, expectedVersion: 1 }),
  'protection › policy': async () => ({ type: 'policy', stages: [], expectedVersion: 1 })
};

/** 隐藏或停用的行（浏览类的行由工作台守卫处理，不在这里）。 */
const gated = (feature: SpaceFeature) => feature.denied.kind !== 'workbench';

/**
 * 被拒的命令不改任何东西：经管理员的会话读工作台的分支、版本、主干、变更请求，以及成员、邀请与主干保护修订号。
 */
async function ledger(admin: Page, fixture: RoleFixture) {
  const where = scope(fixture.workbench);
  const members = await rows<{ user_id: string; permissions: string[]; generation: number }>(
    admin,
    fixture,
    `admin_members?${where}&select=user_id,permissions,generation&order=seq`
  );
  const invitations = await rows<{ id: string; state: string; version: number }>(
    admin,
    fixture,
    `admin_invitations?${where}&select=id,state,version&order=id`
  );
  const [workspace] = await rows<{ policy_version: number }>(
    admin,
    fixture,
    `admin_workspaces?${where}&select=policy_version`
  );
  return {
    ...(await spaceSnapshot(admin, fixture, fixture.workbench)),
    members,
    invitations,
    policy: workspace?.policy_version
  };
}

/** 以一个账号的会话直接发命令：断言以无权限拒绝，且工作台没有任何变化。 */
async function expectRefused(admin: Page, fixture: RoleFixture, side: Side, command: Record<string, unknown>) {
  const before = await ledger(admin, fixture);
  const response = await api(side.page, fixture.workbench, command);
  expect(response.status, `${String(command['type'])}: ${JSON.stringify(response.body)}`).toBe(403);
  expect(response.body['error']).toBe('forbidden');
  expect(await ledger(admin, fixture)).toEqual(before);
}

/**
 * 建好探针要用的夹具：编辑者推送一条分支并送审（送审时服务端即生成合并预览，ADMIN-US-262）；审核者退回修改（撤销阻塞意见的对象）；
 * 管理员发起一条讨论、发一份邀请。
 */
async function scene(admin: Page, editor: Side, reviewer: Side, fixture: RoleFixture): Promise<Scene> {
  const space = fixture.workbench;
  const head = (await state(admin, fixture, space)).head;
  const branchId = `bypass-${randomUUID()}`;
  await act(editor.page, space, { type: 'task', id: branchId, name: branchId, expectedHead: head });
  await act(editor.page, space, {
    type: 'upload',
    register: null,
    taskId: branchId,
    expectedHead: head,
    commits: [
      exchangeCommit(
        `commit-${branchId}`,
        head,
        editor.id,
        branchId,
        diffRecords(
          {},
          { [`category-${branchId}`]: { entity: 'AssetCategory', fields: { name: branchId } } },
          () => 'assets'
        )
      )
    ]
  });
  const prId = `bypass-${randomUUID()}`;
  const preview = await act(editor.page, space, {
    type: 'submit',
    id: prId,
    taskId: branchId,
    title: prId,
    description: '',
    expectedSource: `commit-${branchId}`
  });
  await act(reviewer.page, space, {
    type: 'review',
    prId,
    candidateId: preview['candidateId'],
    expectedSource: `commit-${branchId}`,
    decision: 'request_changes',
    reason: '再核对一下',
    expectedRevision: 0
  });
  const threadId = `bypass-${randomUUID()}`;
  await act(admin, space, {
    type: 'thread',
    id: threadId,
    prId,
    candidateId: null,
    recordId: null,
    field: null,
    body: '管理员的讨论',
    required: false,
    mentions: []
  });
  const [comment] = await rows<{ id: string }>(
    admin,
    fixture,
    `admin_comments?${scope(space)}&thread_id=eq.${threadId}&select=id&order=seq`
  );
  const invitationId = `bypass-${randomUUID()}`;
  await act(admin, space, {
    type: 'invite',
    id: invitationId,
    email: `pending-${randomUUID()}@example.test`,
    permissions: [...rolePresets.viewer],
    tokenHash: randomUUID(),
    expiresAt: Date.now() + 86_400_000,
    expectedVersion: 0
  });
  return {
    fixture,
    prId,
    branchId,
    threadId,
    commentId: comment.id,
    invitationId,
    viewerId: fixture.accounts.viewer.id
  };
}

/** 一个账号没有权限的「功能 › 命令」：按它的角色预设查功能权限表。 */
function forbiddenFor(role: Role): string[] {
  const held = rolePresets[role] as readonly Permission[];
  return spaceFeatures
    .filter(feature => gated(feature) && !satisfiesSpaceRequirement(feature.requires, held))
    .flatMap(feature => feature.commands.map(command => `${feature.key} › ${command}`));
}

/** 打开一个账号的会话（新的浏览器上下文）。 */
async function side(browser: Browser, baseURL: string | undefined, account: Account): Promise<Side> {
  const opened = await accountContext(browser, baseURL, account);
  return { page: opened.page, id: account.id, close: () => opened.context.close() };
}

for (const role of ['viewer', 'reviewer', 'editor', 'merger'] as const)
  test(
    `绕过界面：${roleLabel(role)}以有效会话直接调用功能权限表里自己没有权限的每一条命令，都被服务端以无权限拒绝，分支、版本、主干、变更请求、成员、邀请与主干保护都不变（AC#5）`,
    bilingual,
    async ({ page, browser, baseURL, request }) => {
      test.slow();
      const fixture = await roleFixture(request);
      await login(page, fixture.accounts.admin);
      const editor = await side(browser, baseURL, fixture.accounts.editor);
      const reviewer = await side(browser, baseURL, fixture.accounts.reviewer);
      const current =
        role === 'editor' ? editor
        : role === 'reviewer' ? reviewer
        : await side(browser, baseURL, fixture.accounts[role]);
      const probes = await scene(page, editor, reviewer, fixture);
      const keys = forbiddenFor(role);
      // 表里每一项都有探针（缺探针时契约测试已经失败，这里再核一次）
      expect(keys.filter(key => !bypassProbes[key])).toEqual([]);
      expect(keys.length).toBeGreaterThan(0);
      for (const key of keys) await expectRefused(page, fixture, current, await bypassProbes[key](probes, current));
      // 邀请记录的读取投影只对持有 manage 的成员返回行
      expect(await rows(current.page, fixture, `admin_invitations?${scope(fixture.workbench)}&select=id`)).toEqual([]);
      for (const opened of new Set([editor, reviewer, current])) await opened.close();
    }
  );

test(
  '绕过界面：合并者直接批准自己发起的变更请求，被服务端以无权限拒绝，拒绝原因是不能审核自己的变更请求，批准不被记下（AC#5）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    const space = fixture.workbench;
    const merger = fixture.accounts.merger;
    await login(page, merger);
    const head = (await state(page, fixture, space)).head;
    const branchId = `own-${randomUUID()}`;
    await act(page, space, { type: 'task', id: branchId, name: branchId, expectedHead: head });
    await act(page, space, {
      type: 'upload',
      register: null,
      taskId: branchId,
      expectedHead: head,
      commits: [
        exchangeCommit(
          `commit-${branchId}`,
          head,
          merger.id,
          branchId,
          diffRecords(
            {},
            { [`category-${branchId}`]: { entity: 'AssetCategory', fields: { name: branchId } } },
            () => 'assets'
          )
        )
      ]
    });
    const prId = `own-${randomUUID()}`;
    const preview = await act(page, space, {
      type: 'submit',
      id: prId,
      taskId: branchId,
      title: prId,
      description: '',
      expectedSource: `commit-${branchId}`
    });
    const reviewsBefore = (await state(page, fixture, space)).reviews.length;
    const response = await api(page, space, {
      type: 'review',
      prId,
      candidateId: preview['candidateId'],
      expectedSource: `commit-${branchId}`,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    expect(response.status, JSON.stringify(response.body)).toBe(403);
    expect(response.body['error']).toBe('forbidden');
    expect(String(response.body['message'])).toContain('不能审核自己的变更请求');
    expect((await state(page, fixture, space)).reviews).toHaveLength(reviewsBefore);
  }
);
