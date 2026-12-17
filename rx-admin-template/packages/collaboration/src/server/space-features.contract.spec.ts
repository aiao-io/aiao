import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity, type Permission, type Records } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import {
  satisfiesSpaceRequirement,
  spaceFeature,
  spaceFeatures,
  spaceFeatureState,
  type SpaceFeature
} from '../space-features.js';
import { reviewRevision } from './governance.js';
import { MemoryWorkspace } from './memory.testing.js';

/**
 * 功能权限表与引擎授权的契约矩阵（ADMIN-US-242 AC#7，契约 C08「入口所需的权限与命令相同，不得更宽」）：对含查看权的全部 32 种
 * 权限组合，逐功能、逐命令比对「判定纯函数判为可用」与「命令不以 forbidden 拒绝」。做法同 ADMIN-US-224 AC#7 的
 * `caller-grants.integration.spec.ts`，在内存引擎上跑完整的命令流程（加载、规划、预读、执行）。
 *
 * 对象级条件用夹具满足（{@link SpaceFeature.objects}）：受测成员（`actor`）先以管理员预设建好自己的分支、变更请求与讨论，再由管理员把他
 * 调成受测的权限组合；需要别人作者身份的命令（审核、合并、撤销阻塞意见）针对作者（`author`）的变更请求，阻塞意见来自审核者（`critic`）。
 * 新增服务端命令的故事同时在 {@link probes} 里加探针：表里的命令没有探针时，「登记完整」那条用例失败并指出是哪一行的哪条命令。
 */

let serial = 0;
const env = () => ({ now: 1000, id: () => `generated-${++serial}` });
const person = (id: string): Identity => ({ id, email: `${id}@example.test`, verified: true });
const admin = person('admin');
const actor = person('actor');
const author = person('author');
const critic = person('critic');
const target = person('target');
const fresh = (prefix: string) => `${prefix}-${++serial}`;

/** 受测成员的一组权限：查看权加其余五项的一个子集。 */
const others: readonly Permission[] = ['edit', 'comment', 'review', 'merge', 'manage'];
const combinations: readonly Permission[][] = Array.from({ length: 2 ** others.length }, (_, mask) => [
  'read',
  ...others.filter((_, bit) => mask & (1 << bit))
]);

/** 一个探针的夹具世界：内存工作区与受测成员的固定对象（分支、变更请求、讨论、待接受的邀请）。 */
interface World {
  readonly space: MemoryWorkspace;
  readonly act: (who: Identity, command: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

const state = (world: World) => world.space.state;
/** 一个新增记录的版本（平台交换记录）：建在 `parent` 上，作者是 `by`；缺省新增一个名字唯一的分类。 */
const version = (parent: string, by: Identity, records?: Records) => {
  const id = fresh('category');
  return taskCommit({
    id: fresh('commit'),
    parent,
    authorId: by.id,
    message: id,
    changes: diffAssets({}, records ?? { [id]: { entity: 'AssetCategory', fields: { name: id } } })
  });
};
/** 建一条已推送一个版本的分支，版本新增 `records`（缺省一个名字唯一的分类）。 */
async function pushedBranch(world: World, who: Identity, id: string, records?: Records) {
  const head = state(world).head;
  await world.act(who, { type: 'task', id, name: id, expectedHead: head });
  await world.act(who, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [version(head, who, records)]
  });
}
/** 同一条分类记录：受测成员的分支与先合并进主干的分支各自新增它、名称不同，受测成员的变更请求因此在它上面有一处冲突。 */
const clash = (name: string): Records => ({ clash: { entity: 'AssetCategory', fields: { name } } });
/** 送审一条已推送的分支（ADMIN-US-262）：一步进入审核中，合并预览随之生成。 */
const submit = (world: World, who: Identity, id: string, taskId: string) =>
  world.act(who, {
    type: 'submit',
    id,
    taskId,
    title: id,
    description: '',
    expectedSource: state(world).tasks[taskId].head
  });
/** 一条分支建出、送审并合并进主干：审核者批准，作者合并。 */
async function landed(world: World, who: Identity, id: string, records: Records) {
  await pushedBranch(world, who, `${id}-branch`, records);
  await submit(world, who, id, `${id}-branch`);
  const candidate = state(world).candidates[state(world).prs[id].candidateId!];
  await world.act(critic, {
    type: 'review',
    prId: id,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  await world.act(who, {
    type: 'merge',
    prId: id,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target
  });
}
/** 建一条待审核、带当前合并预览的变更请求。 */
async function submitted(world: World, who: Identity, id: string) {
  await pushedBranch(world, who, `${id}-branch`);
  await submit(world, who, id, `${id}-branch`);
}
/** 邀请并接受：被邀请人以某个角色预设成为有效成员。 */
async function join(world: World, who: Identity, role: keyof typeof rolePresets) {
  await world.act(admin, {
    type: 'invite',
    id: `invite-${who.id}`,
    email: who.email,
    permissions: rolePresets[role],
    tokenHash: who.id,
    expiresAt: 5000,
    expectedVersion: 0
  });
  await world.act(who, { type: 'accept_invite', id: `invite-${who.id}`, tokenHash: who.id });
}

/**
 * 夹具世界：受测成员先是管理员预设，建好自己的分支（`actor-branch` 带待审核的变更请求 `actor-pr`、`actor-spare` 已推送但没有
 * 变更请求）与讨论（在作者的变更请求上）；作者有两条待审核的变更请求（`author-pr` 带审核者的退回修改，`merge-pr` 已被审核者批准、
 * 可以合并）；另有一名只读成员（调整成员的对象）与一条待接受的邀请。`actor-pr` 与主干在记录 `clash` 上有一处冲突：作者同时新增它的
 * 分支在 `actor-pr` 送审之前合并进了主干（「选择冲突取值」的探针选的就是它）。最后管理员把受测成员调成 `granted`。
 */
async function world(granted: readonly Permission[]): Promise<World> {
  const space = MemoryWorkspace.create(
    { teamId: 'team', appId: 'assets', name: 'Team', bootstrapKey: 'seed', admin, schema: assetSchema },
    env()
  );
  const value: World = {
    space,
    act: (who, command) => space.run(who, { ...command, operationId: fresh('op') } as Command, env())
  };
  await join(value, actor, 'admin');
  await join(value, author, 'merger');
  await join(value, critic, 'reviewer');
  await join(value, target, 'viewer');
  await value.act(admin, {
    type: 'invite',
    id: 'pending-invite',
    email: 'pending@example.test',
    permissions: rolePresets.viewer,
    tokenHash: 'pending',
    expiresAt: 5000,
    expectedVersion: 0
  });
  await pushedBranch(value, actor, 'actor-branch', clash('actor'));
  await landed(value, author, 'clash-pr', clash('author'));
  await submit(value, actor, 'actor-pr', 'actor-branch');
  await pushedBranch(value, actor, 'actor-spare');
  // 一键合并到主干的探针用的分支：已推送、没有变更请求，别的探针都不碰它（ADMIN-US-262 步骤四）
  await pushedBranch(value, actor, 'actor-merge');
  // 接替登记的探针用的分支（ADMIN-US-256）：已推送、没有变更请求，别的探针都不碰它
  await pushedBranch(value, actor, 'actor-update');
  // 改名、归档、恢复与删除的探针用的分支（ADMIN-US-253）：已推送、没有变更请求，别的探针都不碰它
  await pushedBranch(value, actor, 'actor-states');
  // 分支移交的探针用的分支（ADMIN-US-254）：`actor-transfer` 已推送、没有移交；`actor-offered` 由受测成员发起移交给作者、尚未答复（撤回的
  // 探针）；`author-offer` 由作者发起移交给受测成员、尚未答复（答复的探针）。别的探针都不碰它们
  await pushedBranch(value, actor, 'actor-transfer');
  await pushedBranch(value, actor, 'actor-offered');
  await value.act(actor, { type: 'transfer_task', taskId: 'actor-offered', toId: author.id, expectedRevision: 0 });
  await pushedBranch(value, author, 'author-offer');
  await value.act(author, { type: 'transfer_task', taskId: 'author-offer', toId: actor.id, expectedRevision: 0 });
  await submitted(value, author, 'author-pr');
  await submitted(value, author, 'merge-pr');
  // 批准并合并与自动合并开关的探针用的变更请求（ADMIN-US-263 步骤三）：作者的、还没有任何批准
  await submitted(value, author, 'ready-pr');
  const reviewOf = (prId: string, decision: 'approve' | 'request_changes') => ({
    type: 'review',
    prId,
    candidateId: state(value).prs[prId].candidateId,
    expectedSource: state(value).tasks[state(value).prs[prId].taskId].head,
    decision,
    reason: decision === 'approve' ? '' : 'probe',
    expectedRevision: 0
  });
  await value.act(critic, reviewOf('merge-pr', 'approve'));
  await value.act(critic, reviewOf('author-pr', 'request_changes'));
  await value.act(actor, {
    type: 'thread',
    id: 'actor-thread',
    prId: 'author-pr',
    candidateId: null,
    recordId: null,
    field: null,
    body: 'probe',
    required: false,
    mentions: []
  });
  await value.act(admin, {
    type: 'member',
    userId: actor.id,
    permissions: [...granted],
    active: true,
    expectedGeneration: state(value).members[actor.id].generation
  });
  return value;
}

/** 一条命令的探针：按此刻的夹具世界构造受测成员要发的命令（需要先由管理员调整夹具时是异步的）。 */
type Probe = (world: World) => Record<string, unknown> | Promise<Record<string, unknown>>;
const thread =
  (required: boolean): Probe =>
  () => ({
    type: 'thread',
    id: fresh('thread'),
    prId: 'author-pr',
    candidateId: null,
    recordId: null,
    field: null,
    body: 'probe',
    required,
    mentions: []
  });
const upload: Probe = world => {
  const head = state(world).tasks['actor-branch'].head;
  return {
    type: 'upload',
    register: null,
    taskId: 'actor-branch',
    expectedHead: head,
    commits: [version(head, actor)]
  };
};
const branch: Probe = world => ({ type: 'task', id: fresh('branch'), name: 'probe', expectedHead: state(world).head });
const invite: Probe = () => ({
  type: 'invite',
  id: fresh('invite'),
  email: `${fresh('someone')}@example.test`,
  permissions: rolePresets.viewer,
  tokenHash: 'probe',
  expiresAt: 5000,
  expectedVersion: 0
});

/**
 * 每个功能的每条命令的探针（满足对象级条件）。键是「功能键 › 命令」：同一条命令在不同的行里对象级条件可能不同（评论与标为必须处理
 * 都是 `thread`）。
 */
const probes: Readonly<Record<string, Probe>> = {
  'browse-changes › subscribe': () => ({ type: 'subscribe', prId: 'author-pr', subscribed: true }),
  'write › upload': upload,
  'create-branch › task': branch,
  'push › task': branch,
  'push › upload': upload,
  // 送审（ADMIN-US-262）：受测成员那条已推送、还没有变更请求的分支
  'create-change-request › submit': world => ({
    type: 'submit',
    id: fresh('pr'),
    taskId: 'actor-spare',
    title: 'probe',
    description: '',
    expectedSource: state(world).tasks['actor-spare'].head
  }),
  // 一键合并到主干（ADMIN-US-262 步骤四）：受测成员自己那条已推送、没有变更请求的分支；对象级条件「主干保护为无需审核」由管理员先把
  // 主干保护改为零个审批阶段来满足（改档让全部合并预览过期，所以排在最后）
  'merge-to-main › merge_branch': async world => {
    await world.act(admin, { type: 'policy', stages: [], expectedVersion: state(world).policy.version });
    return {
      type: 'merge_branch',
      taskId: 'actor-merge',
      title: 'probe',
      description: '',
      expectedSource: state(world).tasks['actor-merge'].head
    };
  },
  // 刷新合并预览（不带冲突选择）：作者（有编辑权）与有合并权的成员经 managePr() 放行；只有审核权的成员也不以 forbidden 拒绝
  // （预览仍是当前的时候是 state，待刷新时才真的重算，由 `submit.spec.ts` 覆盖）。放在撤回之前：撤回之后这一条已关闭
  'refresh-preview › candidate': world => ({
    type: 'candidate',
    prId: 'actor-pr',
    expectedRevision: state(world).prs['actor-pr'].revision,
    resolutions: []
  }),
  // 生成合并预览并选择冲突取值：只持有审核权的成员也能刷新待刷新的预览，但不能带冲突选择（ADMIN-US-262，C04 修订第 ① 项），
  // 带选择的请求才是这一行要 edit（所有者）或 merge 的能力
  'manage-change-request › candidate': world => ({
    type: 'candidate',
    prId: 'actor-pr',
    expectedRevision: state(world).prs['actor-pr'].revision,
    resolutions: [{ key: 'clash/$record', choice: 'source' }]
  }),
  // 撤回（ADMIN-US-262：界面只发改为已关闭与重新打开）；之后没有探针再用 `actor-pr`
  'manage-change-request › pr_state': world => ({
    type: 'pr_state',
    prId: 'actor-pr',
    status: 'closed',
    expectedRevision: state(world).prs['actor-pr'].revision
  }),
  'restore-version › task': branch,
  'comment › thread': thread(false),
  'comment › reply': () => ({ type: 'reply', threadId: 'actor-thread', body: 'probe', mentions: [] }),
  'comment › edit_comment': world => {
    const comment = state(world).threads['actor-thread'].comments[0];
    return {
      type: 'edit_comment',
      threadId: 'actor-thread',
      commentId: comment.id,
      body: fresh('edited'),
      deleted: false,
      expectedRevision: comment.revision
    };
  },
  'mark-required › thread': thread(true),
  'resolve-thread › resolve_thread': world => ({
    type: 'resolve_thread',
    threadId: 'actor-thread',
    resolved: !state(world).threads['actor-thread'].resolved,
    expectedRevision: state(world).threads['actor-thread'].revision
  }),
  'review › review': world => {
    const pr = state(world).prs['author-pr'];
    return {
      type: 'review',
      prId: pr.id,
      candidateId: pr.candidateId,
      expectedSource: state(world).tasks[pr.taskId].head,
      decision: 'approve',
      reason: '',
      expectedRevision: reviewRevision(state(world), pr.id, actor.id)
    };
  },
  'dismiss-blocker › dismiss': world => ({
    type: 'dismiss',
    prId: 'author-pr',
    reviewerId: critic.id,
    reason: 'probe',
    expectedRevision: reviewRevision(state(world), 'author-pr', critic.id)
  }),
  'merge › merge': world => {
    const pr = state(world).prs['merge-pr'];
    const candidate = state(world).candidates[pr.candidateId!];
    return {
      type: 'merge',
      prId: pr.id,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target
    };
  },
  // 批准并合并（ADMIN-US-263 AC#5）：排在合并之后，作者先按此刻的主干重新生成 ready-pr 的合并预览，受测成员的批准是唯一缺的那一个
  'approve-and-merge › approve_merge': async world => {
    const ready = state(world).prs['ready-pr'];
    await world.act(author, { type: 'candidate', prId: ready.id, expectedRevision: ready.revision, resolutions: [] });
    const candidate = state(world).candidates[state(world).prs['ready-pr'].candidateId!];
    return {
      type: 'approve_merge',
      prId: 'ready-pr',
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: candidate.target,
      reason: '',
      expectedRevision: reviewRevision(state(world), 'ready-pr', actor.id)
    };
  },
  // 通过后自动合并的开关（ADMIN-US-263 AC#6）：在 ready-pr 上开启
  'auto-merge › auto_merge': world => ({
    type: 'auto_merge',
    prId: 'ready-pr',
    enabled: true,
    expectedRevision: state(world).prs['ready-pr'].revision
  }),
  'members › member': world => ({
    type: 'member',
    userId: target.id,
    permissions: ['read'],
    active: true,
    expectedGeneration: state(world).members[target.id].generation
  }),
  'invite › invite': invite,
  'invitations › invite': invite,
  'invitations › revoke_invite': world => ({
    type: 'revoke_invite',
    id: 'pending-invite',
    expectedVersion: state(world).invitations['pending-invite'].version
  }),
  'protection › policy': world => ({
    type: 'policy',
    stages: structuredClone(state(world).policy.stages),
    expectedVersion: state(world).policy.version
  }),
  // 更新分支（ADMIN-US-256）：受测成员自己那条已推送、没有变更请求的分支，以此刻的主干头为新起点、版本链为空
  'update-branch › succeed': world => ({
    type: 'succeed',
    id: fresh('successor'),
    taskId: 'actor-update',
    expectedHead: state(world).tasks['actor-update'].head,
    base: state(world).head,
    commits: []
  }),
  // 分支的改名、归档、恢复与删除（ADMIN-US-253）：受测成员自己那条已推送、没有变更请求的分支，按此刻的状态修订号；四条按这个顺序执行时
  // 每条都满足状态前置（改名 → 归档 → 恢复 → 删除）
  'rename-branch › rename_task': world => ({
    type: 'rename_task',
    taskId: 'actor-states',
    name: fresh('name'),
    expectedRevision: state(world).tasks['actor-states'].stateRevision
  }),
  'archive-branch › archive_task': world => ({
    type: 'archive_task',
    taskId: 'actor-states',
    expectedRevision: state(world).tasks['actor-states'].stateRevision
  }),
  'restore-branch › restore_task': world => ({
    type: 'restore_task',
    taskId: 'actor-states',
    expectedRevision: state(world).tasks['actor-states'].stateRevision
  }),
  'delete-branch › delete_task': world => ({
    type: 'delete_task',
    taskId: 'actor-states',
    expectedRevision: state(world).tasks['actor-states'].stateRevision
  }),
  'transfer-branch › transfer_task': world => ({
    type: 'transfer_task',
    taskId: 'actor-transfer',
    toId: author.id,
    expectedRevision: state(world).tasks['actor-transfer'].stateRevision
  }),
  'answer-transfer › answer_transfer': world => ({
    type: 'answer_transfer',
    taskId: 'author-offer',
    accept: false,
    expectedRevision: state(world).tasks['author-offer'].stateRevision
  }),
  'cancel-transfer › cancel_transfer': world => ({
    type: 'cancel_transfer',
    taskId: 'actor-offered',
    expectedRevision: state(world).tasks['actor-offered'].stateRevision
  }),
  // 退出工作台（ADMIN-US-272）：受测成员退出，管理员仍是六项俱全的有效成员（不变式满足）；退出之后受测成员不再是成员，所以排在最后
  'leave-workbench › leave': () => ({ type: 'leave' })
};

/**
 * 分支管理的四行（ADMIN-US-253，C08：管理自己的分支需要 edit，「是不是所有者」是对象级条件）：随分支页登记进功能权限表，入口是分支页行内的
 * `branch-row-*`，绕过界面的负例在 `e2e/shell/role-bypass.spec.ts` 的探针表里。
 */
const branchStateKeys = ['rename-branch', 'archive-branch', 'restore-branch', 'delete-branch'] as const;

/** 读取投影的探针：受测成员读到行即放行（邀请投影只对持有 manage 的成员返回行）。 */
const readProbes: Readonly<Record<string, (world: World) => Promise<boolean>>> = {
  admin_invitations: async world => (await world.space.summary(actor)).invitations.length > 0
};

/**
 * 探针的顺序：会让后续夹具过期的命令放在最后——合并改变主干头（其余变更请求的合并预览随之过期），改主干保护换了策略修订号
 * （全部合并预览随之过期），一键合并到主干先改为无需审核再合并，退出工作台之后受测成员不再是成员（最后一个）。
 */
const order = (key: string) =>
  [
    'merge › merge',
    'approve-and-merge › approve_merge',
    'protection › policy',
    'merge-to-main › merge_branch',
    'leave-workbench › leave'
  ].indexOf(key) + 1;

/**
 * 表里每一行的每条命令与读取投影都要有探针（登记完整）。
 *
 * @param features - 功能权限表
 * @returns 缺少探针的位置，形如「功能键 › 命令」
 */
function unprobed(features: readonly SpaceFeature[]): string[] {
  return features.flatMap(feature => [
    ...feature.commands.filter(command => !probes[`${feature.key} › ${command}`]).map(c => `${feature.key} › ${c}`),
    ...feature.reads.filter(read => !readProbes[read]).map(read => `${feature.key} › ${read}`)
  ]);
}

/** 一条命令由受测成员发出时是否被以 forbidden 拒绝（其余错误都不算授权拒绝）。 */
async function allowed(world: World, probe: Probe): Promise<boolean> {
  try {
    await world.act(actor, await probe(world));
    return true;
  } catch (error) {
    if (error instanceof CollaborationError && error.code === 'forbidden') return false;
    return true;
  }
}

/** 界面对一行的判定：真实的表走判定纯函数，负例夹具（改过的行）直接按它的所需权限算。 */
type Judge = (feature: SpaceFeature, granted: readonly Permission[]) => boolean;
const judgedByTable: Judge = (feature, granted) =>
  spaceFeatureState(feature.key, { status: 'known', permissions: granted }).state === 'available';

/**
 * 矩阵：每种权限组合建一个夹具世界，先比对读取投影，再逐行逐命令（合并放在后面、退出工作台最后）比对界面判定与服务端。
 *
 * @param features - 功能权限表（或负例夹具）
 * @param granted - 要比对的权限组合
 * @param judge - 界面对一行的判定
 * @returns 不一致之处，形如「[权限组合] 功能键 › 命令: 界面 …，服务端 …」
 */
async function matrix(
  features: readonly SpaceFeature[],
  granted: readonly (readonly Permission[])[],
  judge: Judge
): Promise<string[]> {
  const pairs = features
    .flatMap(feature => feature.commands.map(command => ({ feature, command })))
    .sort((a, b) => order(`${a.feature.key} › ${a.command}`) - order(`${b.feature.key} › ${b.command}`));
  const mismatches: string[] = [];
  for (const held of granted) {
    const probeWorld = await world(held);
    const report = (feature: SpaceFeature, what: string, server: boolean) => {
      const ui = judge(feature, held);
      if (ui !== server) mismatches.push(`[${held.join(',')}] ${feature.key} › ${what}: 界面 ${ui}，服务端 ${server}`);
    };
    // 读取投影先比对：命令探针的最后一条是退出工作台，之后受测成员已不是成员
    for (const feature of features)
      for (const read of feature.reads) report(feature, read, await readProbes[read](probeWorld));
    for (const { feature, command } of pairs)
      report(feature, command, await allowed(probeWorld, probes[`${feature.key} › ${command}`]));
  }
  return mismatches;
}

describe('功能权限表与引擎授权逐项一致（ADMIN-US-242 AC#7）', () => {
  it('表里每一行的每条命令与读取投影都有探针；新加的命令没有探针时指出是哪一行', () => {
    expect(unprobed(spaceFeatures)).toEqual([]);
    const row: SpaceFeature = { ...spaceFeatures[0], key: 'browse', commands: ['schema'], reads: ['admin_audit'] };
    expect(unprobed([row])).toEqual(['browse › schema', 'browse › admin_audit']);
  });

  it('含查看权的 32 种权限组合：每个功能的每条命令「判为可用」当且仅当服务端放行，邀请投影只对持有 manage 的成员返回行', async () => {
    expect(combinations).toHaveLength(32);
    expect(await matrix(spaceFeatures, combinations, judgedByTable)).toEqual([]);
  }, 120_000);

  it('夹具满足对象级条件：六项俱全时每个探针都执行成功，没有因状态或参数被拒（矩阵里的「放行」不是别的错误冒充的）', async () => {
    const probeWorld = await world(rolePresets.admin);
    const failures: string[] = [];
    const keys = Object.keys(probes).sort((a, b) => order(a) - order(b));
    for (const key of keys)
      await probeWorld.act(actor, await probes[key](probeWorld)).catch((error: unknown) => {
        failures.push(
          `${key}: ${error instanceof CollaborationError ? `${error.code} ${error.message}` : String(error)}`
        );
      });
    expect(failures).toEqual([]);
  });

  it('「更新分支」一行（ADMIN-US-256，C08：需要 edit 且是分支所有者）：32 种权限组合里接替登记判为可用当且仅当服务端放行；没有编辑权的以 forbidden 拒绝', async () => {
    // 功能权限表里的这一行（入口 `branch-update`，绕过界面的负例 `update-branch › succeed`）：只比对这一行，按判定纯函数
    const updateBranch = spaceFeature('update-branch');
    expect(updateBranch).toMatchObject({
      requires: [['read', 'edit']],
      objects: ['branch-owner'],
      commands: ['succeed']
    });
    expect(unprobed([updateBranch])).toEqual([]);
    expect(await matrix([updateBranch], combinations, judgedByTable)).toEqual([]);
  }, 120_000);

  it('分支移交的三条命令（ADMIN-US-254，C09「移交」）：32 种权限组合里发起与撤回放行当且仅当持有编辑权或成员管理权，答复放行当且仅当持有编辑权，其余以 forbidden 拒绝', async () => {
    const rows = (['transfer-branch', 'answer-transfer', 'cancel-transfer'] as const).map(spaceFeature);
    expect(unprobed(rows)).toEqual([]);
    expect(await matrix(rows, combinations, judgedByTable)).toEqual([]);
  }, 120_000);

  it('分支的改名、归档、恢复与删除（ADMIN-US-253 步骤二，C08：需要 edit 且是分支所有者）：32 种权限组合里四条命令放行当且仅当持有编辑权，没有编辑权的以 forbidden 拒绝', async () => {
    const rows = branchStateKeys.map(spaceFeature);
    expect(rows.map(row => [row.requires, row.objects, row.commands])).toEqual([
      [[['read', 'edit']], ['branch-owner'], ['rename_task']],
      [[['read', 'edit']], ['branch-owner'], ['archive_task']],
      [[['read', 'edit']], ['branch-owner'], ['restore_task']],
      [[['read', 'edit']], ['branch-owner'], ['delete_task']]
    ]);
    expect(unprobed(rows)).toEqual([]);
    expect(await matrix(rows, combinations, judgedByTable)).toEqual([]);
  }, 120_000);

  it('负例：入口比命令宽（把合并到主干放宽成只要评论权）时矩阵指出那一项与权限组合', async () => {
    const widened = spaceFeatures.map(feature =>
      feature.key === 'merge' ? { ...feature, requires: [['read', 'comment']] as Permission[][] } : feature
    );
    const merge = widened.filter(feature => feature.key === 'merge');
    expect(
      await matrix(merge, [['read', 'comment']], (feature, held) => satisfiesSpaceRequirement(feature.requires, held))
    ).toEqual(['[read,comment] merge › merge: 界面 true，服务端 false']);
  });

  it('负例：持有 manage 与 review 的作者撤销自己变更请求上的阻塞意见——工作台级判为可用，对象级条件「不在排除名单内」不满足，服务端以 forbidden 拒绝，审核记录不变（ADMIN-US-263 AC#7）', async () => {
    // 「第四类调用批准并合并」那组负例随 `approve_merge` 命令（ADMIN-US-263 第 3 步）加上
    const held: Permission[] = ['read', 'manage', 'review'];
    const probeWorld = await world(held);
    const row = spaceFeature('dismiss-blocker');
    // 判定纯函数只看权限组合：判为可用；是不是作者交给对象级条件，由变更请求页叠加判断（不渲染 `pr-dismiss`）
    expect(judgedByTable(row, held)).toBe(true);
    expect(row.objects).toEqual(['not-excluded']);
    // 审核者在受测成员自己的变更请求 `actor-pr` 上给出退回修改
    const pr = state(probeWorld).prs['actor-pr'];
    await probeWorld.act(critic, {
      type: 'review',
      prId: pr.id,
      candidateId: pr.candidateId,
      expectedSource: state(probeWorld).tasks[pr.taskId].head,
      decision: 'request_changes',
      reason: 'probe',
      expectedRevision: reviewRevision(state(probeWorld), pr.id, critic.id)
    });
    const untouched = () =>
      structuredClone({ reviews: state(probeWorld).reviews, revision: state(probeWorld).revision });
    const before = untouched();
    await expect(
      probeWorld.act(actor, {
        type: 'dismiss',
        prId: pr.id,
        reviewerId: critic.id,
        reason: 'probe',
        expectedRevision: reviewRevision(state(probeWorld), pr.id, critic.id)
      })
    ).rejects.toMatchObject({ code: 'forbidden', message: '不能撤销自己变更请求上的阻塞意见' });
    expect(untouched()).toEqual(before);
    // 同一组权限撤销别人变更请求上的阻塞意见照常成功：拒绝来自对象级条件，不是权限组合
    await expect(probeWorld.act(actor, await probes['dismiss-blocker › dismiss'](probeWorld))).resolves.toMatchObject({
      reviewId: expect.any(String)
    });
  });
});
