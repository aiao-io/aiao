/**
 * 平台扩展点上常设的 Admin 扩展（ADMIN-US-290 阶段 C，构建计划 C3、§5、T12）：经内存命令入口（与 Node、Edge 两个入口同一个处理函数）
 * 与带 Admin 存储的内存库，Admin 的规则在平台的锁之下成立——上传按 F5 的先后拒绝、什么都不写；建 PR、掌舵人、回避名单、合并阻塞与重放
 * 再确认；`afterCommand` 写 Admin 的附表；`mapError` 与合并说明。最后一组是阶段 E2 的就绪：同一个扩展挂在平台的命令入口上，
 * 上传、建 PR、生成候选、审核与合并照 Admin 的规则走通。
 */
import type { TeamCandidate, TeamMergePolicy, TeamPull, TeamSubmitResult } from '@aiao/rx-plugin-team';
import { TeamCommitError, type TeamServerExtension } from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase } from '@aiao/rx-plugin-team/testing';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import { checkRecords } from '../checks.js';
import type { QuotaSettings, Records, Thread } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import {
  adminKey,
  emptyAdminState,
  memoryAdminExtension,
  type AdminAppState,
  type AdminAppStore
} from './team-app-store.js';
import { adminTeamExtension, adminTeamRules } from './team-extension.js';
import { teamSchemaOf } from './team-schema.js';
import { deskMembers, TeamDesk, teamRejection, trunkRef, type TeamUnit } from './team-server.testing.js';
import { sideDataExtension } from './team-side-data.testing.js';

const { owner, colleague, reviewer, merger, admin } = deskMembers;
const settings: QuotaSettings = { versions: 1000, storage: 10_000_000, share: 50, historyHint: 1000 };
const oneStage: TeamMergePolicy = {
  stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};
const direct: TeamMergePolicy = { stages: [], keepApprovals: false, mergeMethod: 'squash' };

/** 已造的变更单元数，标识按它编。 */
let units = 0;

/** 资产清单里一个实体的变更单元。 */
function unitOf(
  entity: string,
  operation: TeamUnit['operation'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): TeamUnit {
  return {
    unitId: `${entityId}-${operation}-${++units}`,
    transactionId: null,
    namespace: 'assets',
    entity,
    entityId,
    operation,
    patch,
    inversePatch,
    origin: 'local'
  };
}

/** 一条分类的变更单元。 */
function category(
  operation: TeamUnit['operation'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): TeamUnit {
  return unitOf('AssetCategory', operation, entityId, patch, inversePatch);
}

/** 推送的 `meta.admin`：常设扩展的 `beforeUpload` 先核对它（X6）。 */
const declared = { admin: { type: 'upload', fingerprint: '0'.repeat(64) } };

/** 装了 Admin 扩展与 Admin 存储、还没有开通任何工作台的内存库。 */
function unopenedDesk(quota: QuotaSettings = settings) {
  const database = new MemoryTeamDatabase<AdminAppStore, AdminAppState>({
    extension: memoryAdminExtension(emptyAdminState())
  });
  const { beforeUpload } = adminTeamExtension({ quota });
  const extension: TeamServerExtension<AdminAppStore> = { ...sideDataExtension({ quota }), beforeUpload };
  const desk = new TeamDesk<AdminAppStore, AdminAppState>({
    database,
    extension,
    regenerateOnPush: true,
    onlyActiveReviewersBlock: true,
    schema: teamSchemaOf(assetSchema)
  });
  return { desk, extension };
}

/**
 * 一个装了 Admin 扩展与 Admin 存储的工作台：Admin 的行按初始化写好（根、配额、第一版 schema_meta）。推送之前的核对是常设扩展的，变更请求的
 * 命令直接发给平台、不写明 Admin 操作，其余钩子因此是铺垫用的那一份：同一份规则，写附表、不收尾。
 */
async function adminDesk(policy: TeamMergePolicy = oneStage, quota: QuotaSettings = settings) {
  const { desk, extension } = unopenedDesk(quota);
  const root = await desk.open(policy);
  const state = desk.database.state.extension;
  state.workbenches[adminKey(desk.partition)] = {
    root,
    quota: { versions: null, storage: null },
    usage: { versions: 0, storage: 0 }
  };
  state.schemas[adminKey(desk.partition, 1)] = assetSchema;
  return { desk, extension, root, admin: () => desk.database.state.extension };
}

type Desk = Awaited<ReturnType<typeof adminDesk>>['desk'];

/** 首次推送：登记分支（起点是主干头），带一条新分类。 */
async function register(
  desk: Desk,
  userId: string,
  branch: string,
  units: TeamUnit[][] = [[category('insert', `c-${branch}`, { name: branch })]]
) {
  const base = desk.head(trunkRef) ?? '';
  let parent = base;
  const commits = units.map(group => {
    const commit = desk.draft(userId, branch, parent, group);
    parent = commit.commitId;
    return commit;
  });
  await desk.push(userId, `tasks/${branch}`, null, commits, {
    register: { name: branch, base, originBase: null },
    ...declared
  });
  return parent;
}

/** 在已登记的分支上接着推送。 */
async function push(desk: Desk, userId: string, branch: string, units: TeamUnit[]) {
  const head = desk.head(`tasks/${branch}`) ?? '';
  const commit = desk.draft(userId, branch, head, units);
  await desk.push(userId, `tasks/${branch}`, head, [commit], declared);
  return commit.commitId;
}

/** 一步送审（PR 标识由客户端定）。 */
const submit = (desk: Desk, userId: string, branch: string, pullId = `pr-${branch}`) =>
  desk.post<TeamSubmitResult>(userId, 'pulls/submit', {
    pullId,
    sourceRef: `tasks/${branch}`,
    title: branch,
    expectedSourceHead: desk.head(`tasks/${branch}`)
  });

/** 平台的错误：码、Admin 的 problem 与说明。 */
const refusal = (error: TeamCommitError) => ({
  code: error.code,
  problem: error.details['problem'],
  message: error.message
});

/** 内存库此刻的全部状态（平台的与 Admin 的），用来断言什么都没写。 */
const snapshot = (desk: Desk) => structuredClone(desk.database.state);

describe('beforeUpload：按 F5 的先后拒绝，什么都不写（T12）', () => {
  it('推送同事的分支：ext:forbidden「只有分支所有者可以编辑这条分支」', async () => {
    const { desk } = await adminDesk();
    await register(desk, owner, 'a');
    const before = snapshot(desk);
    const error = await teamRejection(
      push(desk, colleague, 'a', [category('update', 'c-a', { name: 'x' }, { name: 'a' })])
    );
    expect(refusal(error)).toEqual({
      code: 'forbidden',
      problem: 'ext:forbidden',
      message: '只有分支所有者可以编辑这条分支'
    });
    expect(snapshot(desk)).toEqual(before);
  });

  it('预期头不对：conflict ext:diverged，详情是云端头', async () => {
    const { desk, root } = await adminDesk();
    const head = await register(desk, owner, 'a');
    const commit = desk.draft(owner, 'a', root, [category('insert', 'c-x', { name: 'x' })]);
    const before = snapshot(desk);
    const error = await teamRejection(desk.push(owner, 'tasks/a', root, [commit], declared));
    expect(refusal(error)).toEqual({
      code: 'conflict',
      problem: 'ext:diverged',
      message: '此分支已分叉，请另存为新分支'
    });
    expect(error.details['remoteHead']).toBe(head);
    expect(snapshot(desk)).toEqual(before);
  });

  it('超出成员份额又带断开的父链：先报配额（limit），不报父链', async () => {
    const { desk } = await adminDesk(oneStage, { ...settings, versions: 10, share: 20 });
    await register(desk, owner, 'a');
    const head = desk.head('tasks/a') ?? '';
    const commits = [0, 1].map(index =>
      desk.draft(owner, 'a', index === 0 ? 'nowhere' : `x`, [category('insert', `n-${index}`, { name: `n${index}` })])
    );
    const before = snapshot(desk);
    const error = await teamRejection(
      desk.push(
        owner,
        'tasks/a',
        head,
        commits
          .slice(0, 1)
          .concat(desk.draft(owner, 'a', commits[0].commitId, [category('insert', 'n-9', { name: 'n9' })])),
        declared
      )
    );
    expect(refusal(error)).toEqual({ code: 'limit', problem: 'ext:limit', message: '超过工作台的配额' });
    expect(error.details).toMatchObject({ item: 'member-versions', used: 1, quota: 2 });
    expect(snapshot(desk)).toEqual(before);
  });

  it('父链断开（配额够）：ancestry「版本的父链不连续」', async () => {
    const { desk } = await adminDesk();
    await register(desk, owner, 'a');
    const head = desk.head('tasks/a') ?? '';
    const commit = desk.draft(owner, 'a', 'nowhere', [category('insert', 'n-1', { name: 'n1' })]);
    const error = await teamRejection(desk.push(owner, 'tasks/a', head, [commit], declared));
    expect(refusal(error)).toEqual({ code: 'ancestry', problem: 'ext:ancestry', message: '版本的父链不连续' });
  });

  it('同一个版本 ID 换了内容：conflict ext:idempotency「相同版本 ID 不能修改内容或作者」', async () => {
    const { desk, root } = await adminDesk();
    await register(desk, owner, 'a');
    const existing = desk.database.commitIds(desk.partition).find(id => id.startsWith('a-'));
    const forged = { ...desk.draft(owner, 'b', root, [category('insert', 'c-z', { name: 'z' })]) };
    const twin = { ...forged, commitId: existing ?? '' };
    const before = snapshot(desk);
    const error = await teamRejection(
      desk.push(owner, 'tasks/b', null, [twin], { register: { name: 'b', base: root, originBase: null }, ...declared })
    );
    expect(refusal(error)).toEqual({
      code: 'conflict',
      problem: 'ext:idempotency',
      message: '相同版本 ID 不能修改内容或作者'
    });
    expect(snapshot(desk)).toEqual(before);
  });

  it('前像对不上：invalid「版本内容与其父版本不一致」', async () => {
    const { desk } = await adminDesk();
    await register(desk, owner, 'a');
    const error = await teamRejection(
      push(desk, owner, 'a', [category('update', 'c-a', { name: 'x' }, { name: 'wrong' })])
    );
    expect(refusal(error)).toEqual({ code: 'invalid', problem: 'ext:invalid', message: '版本内容与其父版本不一致' });
  });

  it('已合并的分支（平台后续 P-E4）：先报所有者与分支头，再以平台的 source_merged 拒，不报配额与父链', async () => {
    const { desk, root } = await adminDesk(direct, { ...settings, versions: 10, share: 20 });
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    await desk.post(merger, 'pulls/pr-a/merge', {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    const head = desk.head('tasks/a') ?? '';
    // 两个版本超出成员份额，父链也断开
    const first = desk.draft(owner, 'a', 'nowhere', [category('insert', 'n-0', { name: 'n0' })]);
    const second = desk.draft(owner, 'a', first.commitId, [category('insert', 'n-1', { name: 'n1' })]);
    const before = snapshot(desk);
    const late = (userId: string, expectedHead: string) =>
      teamRejection(desk.push(userId, 'tasks/a', expectedHead, [first, second], declared)).then(refusal);
    expect(await late(colleague, root)).toMatchObject({ code: 'forbidden', problem: 'ext:forbidden' });
    expect(await late(owner, root)).toMatchObject({ code: 'conflict', problem: 'ext:diverged' });
    expect(await late(owner, head)).toMatchObject({ code: 'state', problem: 'source_merged' });
    expect(snapshot(desk)).toEqual(before);
  });

  it('首次推送不带登记信息：not_found「分支不存在」', async () => {
    const { desk, root } = await adminDesk();
    const commit = desk.draft(owner, 'a', root, [category('insert', 'c-a', { name: 'a' })]);
    const error = await teamRejection(desk.push(owner, 'tasks/a', root, [commit], declared));
    expect(refusal(error)).toEqual({ code: 'not_found', problem: 'ext:not_found', message: '分支不存在' });
  });

  it.each([
    ['带登记信息', true, { code: 'ancestry', problem: 'ext:ancestry', message: '分支的起点不在主干的历史上' }],
    ['不带登记信息', false, { code: 'not_found', problem: 'ext:not_found', message: '分支不存在' }]
  ])('应用没有工作台（例如已经删掉），%s：明确拒绝，不是服务端故障，什么都不写', async (_name, registers, expected) => {
    const { desk } = unopenedDesk();
    const base = 'gone-root';
    const commit = desk.draft(owner, 'a', base, [category('insert', 'c-a', { name: 'a' })]);
    const before = snapshot(desk);
    const [head, meta] =
      registers ? [null, { register: { name: 'a', base, originBase: null }, ...declared }] : [base, declared];
    const error = await teamRejection(desk.push(owner, 'tasks/a', head, [commit], meta));
    expect(refusal(error)).toEqual(expected);
    expect(snapshot(desk)).toEqual(before);
  });
});

describe('afterCommand：Admin 的附表（T12）', () => {
  it('首次推送登记分支，版本作者与用量随之累加', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const task = state().tasks[adminKey(desk.partition, 'a')];
    expect(task).toMatchObject({ id: 'a', name: 'a', ownerId: owner, pastOwners: [owner], versionAuthors: [owner] });
    expect(state().memberUsage[adminKey(desk.partition, owner)].versions).toBe(1);
    expect(state().workbenches[adminKey(desk.partition)].usage.versions).toBe(0);
    expect(state().workbenches[adminKey(desk.partition)].usage.storage).toBeGreaterThan(0);
  });

  it('一步送审：pull_meta 修订号 0、当前预览是新候选、作者订阅；candidate_meta 是 Admin 的形状', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    expect(state().pullMeta[adminKey(desk.partition, 'pr-a')]).toEqual({
      revision: 0,
      candidateId: candidate.candidateId,
      subscribers: [owner]
    });
    expect(state().candidateMeta[adminKey(desk.partition, candidate.candidateId)]).toEqual({
      resolutions: [],
      conflicts: [],
      checks: [],
      changes: [
        {
          namespace: 'assets',
          entity: 'AssetCategory',
          entityId: 'c-a',
          operation: 'insert',
          patch: { name: 'a' },
          inversePatch: null
        }
      ],
      overrides: []
    });
  });

  it('审核中推送：分支的变更请求修订号加一，当前预览换成重算的候选；审核写 review_meta', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    await desk.post(reviewer, 'pulls/pr-a/reviews', {
      verdict: 'request_changes',
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      reason: '改一下'
    });
    const [seq] = Object.keys(state().reviewMeta).map(key => key.split('|').at(-1));
    expect(state().reviewMeta[adminKey(desk.partition, 'pr-a', seq ?? '')]).toMatchObject({
      source: desk.head('tasks/a'),
      revision: 1,
      stageId: ''
    });
    await push(desk, owner, 'a', [category('update', 'c-a', { name: 'a2' }, { name: 'a' })]);
    const meta = state().pullMeta[adminKey(desk.partition, 'pr-a')];
    expect(meta.revision).toBe(1);
    expect(meta.candidateId).not.toBe(candidate.candidateId);
    expect(state().candidateMeta[adminKey(desk.partition, meta.candidateId ?? '')].changes[0]).toMatchObject({
      entityId: 'c-a',
      operation: 'insert',
      patch: { name: 'a2' }
    });
  });

  it('只有审核权的成员刷新预览、新预览有冲突：conflict「还有未解决的冲突」，什么都不写', async () => {
    const { desk } = await adminDesk();
    await register(desk, owner, 'a', [[category('insert', 'shared-1', { name: 'mine' })]]);
    const { candidate } = await submit(desk, owner, 'a');
    // 主干前进：另一条分支一键合并不了（需要审核），经审核合并
    await register(desk, colleague, 'b', [[category('insert', 'shared-1', { name: 'theirs' })]]);
    const other = await submit(desk, colleague, 'b');
    await desk.post(merger, 'pulls/pr-b/approve-merge', {
      candidateId: other.candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: other.candidate.source,
      expectedTargetHead: other.candidate.target
    });
    const { pull } = await desk.get<{ pull: TeamPull }>(reviewer, 'pulls/pr-a');
    const before = snapshot(desk);
    const error = await teamRejection(
      desk.post(reviewer, 'pulls/pr-a/candidates', { expectedRevision: pull.revision, resolutions: [] })
    );
    expect(refusal(error)).toEqual({ code: 'conflict', problem: 'ext:conflict', message: '还有未解决的冲突' });
    expect(snapshot(desk)).toEqual(before);
    expect(candidate).toBeTruthy();
  });

  it('合并：变更日志、主干版本数加一、pull_meta 加一；合并说明是 Merge <标题>', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    const merged = await desk.post<{ merge: { mergeCommitId: string } }>(merger, 'pulls/pr-a/approve-merge', {
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    const head = merged.merge.mergeCommitId;
    expect(desk.database.commit(desk.partition, head)?.record.message).toBe('Merge a');
    expect(state().changes[adminKey(desk.partition)]).toEqual([
      { head, records: [{ id: 'c-a', before: null, after: { entity: 'AssetCategory', fields: { name: 'a' } } }] }
    ]);
    expect(state().workbenches[adminKey(desk.partition)].usage.versions).toBe(1);
    expect(state().pullMeta[adminKey(desk.partition, 'pr-a')].revision).toBe(1);
  });
});

describe('建 PR、掌舵人、回避、合并阻塞与重放（T12）', () => {
  it('同事在别人的分支上建 PR：ext:forbidden；分支已归档：ext:state「此分支已归档」', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const create = (userId: string) =>
      desk.post(userId, 'pulls', { pullId: 'p1', sourceRef: 'tasks/a', title: 't', draft: true });
    expect(refusal(await teamRejection(create(colleague)))).toEqual({
      code: 'forbidden',
      problem: 'ext:forbidden',
      message: '只有分支所有者可以编辑这条分支'
    });
    state().tasks[adminKey(desk.partition, 'a')].archivedAt = 1;
    expect(refusal(await teamRejection(create(owner)))).toEqual({
      code: 'state',
      problem: 'ext:state',
      message: '此分支已归档'
    });
  });

  it('掌舵人是分支的当前所有者：移交之后新所有者能生成预览，原作者不能', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    await submit(desk, owner, 'a');
    state().tasks[adminKey(desk.partition, 'a')].ownerId = colleague;
    const revision = async () => (await desk.get<{ pull: TeamPull }>(admin, 'pulls/pr-a')).pull.revision;
    const refused = await teamRejection(
      desk.post(owner, 'pulls/pr-a/candidates', { expectedRevision: await revision(), resolutions: [] })
    );
    expect(refused.details['problem']).toBe('needs_steer');
    await desk.post<TeamCandidate>(colleague, 'pulls/pr-a/candidates', {
      expectedRevision: await revision(),
      resolutions: []
    });
  });

  it('版本作者不能批准（平台的回避名单）', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    state().tasks[adminKey(desk.partition, 'a')].versionAuthors.push(reviewer);
    const error = await teamRejection(
      desk.post(reviewer, 'pulls/pr-a/reviews', {
        verdict: 'approve',
        candidateId: candidate.candidateId,
        expectedRevision: 0
      })
    );
    expect(error.details['problem']).toBe('excluded_reviewer');
  });

  it('在当前预览上手动填写过取值的人不能批准它，照常可以退回修改（C05 修订第 ① 项：第四类只拦批准与撤销）', async () => {
    const { desk } = await adminDesk();
    await register(desk, owner, 'a', [[category('insert', 'shared-1', { name: 'mine' })]]);
    await submit(desk, owner, 'a');
    await register(desk, colleague, 'b', [[category('insert', 'shared-1', { name: 'theirs' })]]);
    const other = await submit(desk, colleague, 'b');
    await desk.post(admin, 'pulls/pr-b/approve-merge', {
      candidateId: other.candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: other.candidate.source,
      expectedTargetHead: other.candidate.target
    });
    const revision = async () => (await desk.get<{ pull: TeamPull }>(merger, 'pulls/pr-a')).pull.revision;
    const location = { namespace: 'assets', entity: 'AssetCategory', entityId: 'shared-1', field: null };
    const { candidateId } = await desk.post<TeamCandidate>(merger, 'pulls/pr-a/candidates', {
      expectedRevision: await revision(),
      resolutions: [{ ...location, choice: 'custom', value: { name: 'ours' } }]
    });
    const review = { candidateId, expectedRevision: 0 };
    const error = await teamRejection(desk.post(merger, 'pulls/pr-a/reviews', { ...review, verdict: 'approve' }));
    expect(error.code).toBe('forbidden');
    const sentBack = { ...review, verdict: 'request_changes', reason: '名称再核对' };
    await desk.post(merger, 'pulls/pr-a/reviews', sentBack);
    const reviews = await desk.database.transaction(store => store.readReviews(desk.partition, 'pr-a'));
    expect(reviews).toEqual([expect.objectContaining({ reviewerId: merger, verdict: 'request_changes' })]);
  });

  it('未解决的必须处理讨论拦着合并（ext:required_thread）；读 PR 时照样列出、不抛错', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    const thread: Thread = {
      id: 'th-1',
      prId: 'pr-a',
      candidateId: null,
      recordId: null,
      field: null,
      required: true,
      resolved: false,
      resolvedCandidateId: null,
      revision: 0,
      comments: []
    };
    state().threads[adminKey(desk.partition, 'th-1')] = thread;
    const view = await desk.get<{ extensionBlockers: unknown[] }>(owner, 'pulls/pr-a');
    expect(view.extensionBlockers).toEqual([{ reason: 'ext:required_thread', details: { threads: ['th-1'] } }]);
    const error = await teamRejection(
      desk.post(merger, 'pulls/pr-a/merge', {
        candidateId: candidate.candidateId,
        expectedSourceHead: candidate.source,
        expectedTargetHead: candidate.target
      })
    );
    expect(error.code).toBe('blocked');
    expect(error.details['extension']).toEqual([{ reason: 'ext:required_thread', details: { threads: ['th-1'] } }]);
  });

  it('上传的重放：分支已移交，原所有者重发同一个操作被拒（editTask 再确认）；没移交时照常交回原回执', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'a');
    const head = desk.head('tasks/a') ?? '';
    const commit = desk.draft(owner, 'a', head, [category('insert', 'c-r', { name: 'r' })]);
    const body = {
      operationId: 'op-replay',
      ref: 'tasks/a',
      expectedHead: head,
      commits: [serializeCommitExchangeRecord(commit)],
      meta: declared
    };
    const first = await desk.post<{ head: string }>(owner, 'commits', body);
    expect(await desk.post<{ head: string }>(owner, 'commits', body)).toEqual(first);
    state().tasks[adminKey(desk.partition, 'a')].ownerId = colleague;
    const error = await teamRejection(desk.post(owner, 'commits', body));
    expect(refusal(error)).toEqual({
      code: 'forbidden',
      problem: 'ext:forbidden',
      message: '只有分支所有者可以编辑这条分支'
    });
  });
});

describe('候选的定向检查：受牵连的记录（checkMerged 的预读）', () => {
  it('受牵连记录自己的唯一键与关联目标照样预读，检查与整份核对的结果相同', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    // 主干：两个分类、各挂一个资产
    await register(desk, owner, 'a', [
      [
        category('insert', 'k', { name: '办公' }),
        category('insert', 'k2', { name: '仓储' }),
        unitOf('Asset', 'insert', 'r', { name: '工作站', categoryId: 'k' }),
        unitOf('Asset', 'insert', 'r2', { name: '显示器', categoryId: 'k2' })
      ]
    ]);
    const first = await submit(desk, owner, 'a');
    await desk.post(merger, 'pulls/pr-a/merge', {
      candidateId: first.candidate.candidateId,
      expectedSourceHead: first.candidate.source,
      expectedTargetHead: first.candidate.target
    });
    // 分类改名：引用它的资产 r 受牵连，查 r 的唯一键（资产名）要它的持有者；新资产与 r2 重名：r2 受牵连，查 r2 的关联要分类 k2
    await register(desk, owner, 'b', [
      [
        category('update', 'k', { name: '办公室' }, { name: '办公' }),
        unitOf('Asset', 'insert', 'r3', { name: '显示器', categoryId: 'k' })
      ]
    ]);
    const { candidate } = await submit(desk, owner, 'b');
    const merged: Records = {
      k: { entity: 'AssetCategory', fields: { name: '办公室' } },
      k2: { entity: 'AssetCategory', fields: { name: '仓储' } },
      r: { entity: 'Asset', fields: { name: '工作站', categoryId: 'k' } },
      r2: { entity: 'Asset', fields: { name: '显示器', categoryId: 'k2' } },
      r3: { entity: 'Asset', fields: { name: '显示器', categoryId: 'k' } }
    };
    const checks = state().candidateMeta[adminKey(desk.partition, candidate.candidateId)].checks;
    expect(checks).toEqual(checkRecords(assetSchema, merged));
    expect(checks.map(check => `${check.recordId}/${check.field}`)).toEqual(['r3/name']);
  });
});

describe('mapError 与 mergeMessage（T12）', () => {
  const extension = adminTeamRules({ quota: settings });
  const pgError = (fields: Record<string, unknown>) => Object.assign(new Error('pg'), fields);

  it('公开商品的发布触发器（ZA282）：ext:invalid，说明与原因同现行', () => {
    const mapped = extension.mapError?.(pgError({ code: 'ZA282', detail: 'price-range' }));
    expect(mapped).toBeInstanceOf(TeamCommitError);
    expect(refusal(mapped as TeamCommitError)).toEqual({
      code: 'invalid',
      problem: 'ext:invalid',
      message: '公开商品的售价超出范围：最多 10 位整数、2 位小数'
    });
    expect((mapped as TeamCommitError).details['reason']).toBe('price-range');
    expect(
      refusal(extension.mapError?.(pgError({ code: 'ZA282', detail: 'invalid-id' })) as TeamCommitError).message
    ).toBe('商品的记录标识必须是规范的小写 UUID');
    expect(
      refusal(extension.mapError?.(pgError({ code: 'ZA282', detail: 'id-taken' })) as TeamCommitError).message
    ).toBe('商品的记录标识已被别的工作台占用');
  });

  it('宿主应用在合并事务里的检查（ZA001）：ext:invalid，说明与原因是宿主写的；说明为空时不认', () => {
    const host = (fields: Record<string, unknown>, message = '商品「台灯」缺少封面') =>
      Object.assign(new Error(message), { code: 'ZA001', ...fields });
    const mapped = extension.mapError?.(host({ detail: 'missing-cover' })) as TeamCommitError;
    expect(refusal(mapped)).toEqual({ code: 'invalid', problem: 'ext:invalid', message: '商品「台灯」缺少封面' });
    expect(mapped.details['reason']).toBe('missing-cover');
    expect((extension.mapError?.(host({})) as TeamCommitError).details).not.toHaveProperty('reason');
    expect(extension.mapError?.(host({}, ' '))).toBeNull();
  });

  it('跨工作台的商品标识唯一冲突（admin_private.catalog_item_ids）是 transient；别的错误不认', () => {
    expect(extension.mapError?.(pgError({ code: '23505', schema: 'admin_private', table: 'catalog_item_ids' }))).toBe(
      'transient'
    );
    expect(extension.mapError?.(pgError({ code: '23505', schema: 'admin_private', table: 'tasks' }))).toBeNull();
    expect(extension.mapError?.(new Error('boom'))).toBeNull();
  });

  it('合并说明：Merge <标题>', () => {
    expect(extension.mergeMessage?.({ title: '调价' } as TeamPull)).toBe('Merge 调价');
  });
});

describe('阶段 E2 的就绪：同一个扩展挂在平台的命令入口上（C18）', () => {
  it('上传、建 PR、生成候选、审核与合并照 Admin 的规则走通', async () => {
    const { desk, admin: state } = await adminDesk();
    await register(desk, owner, 'e2');
    const pull = await desk.post<TeamPull>(owner, 'pulls', { pullId: 'pr-e2', sourceRef: 'tasks/e2', title: '上架' });
    expect(state().pullMeta[adminKey(desk.partition, 'pr-e2')]).toEqual({
      revision: 0,
      candidateId: null,
      subscribers: [owner]
    });
    const candidate = await desk.post<TeamCandidate>(owner, 'pulls/pr-e2/candidates', {
      expectedRevision: pull.revision,
      resolutions: []
    });
    expect(state().pullMeta[adminKey(desk.partition, 'pr-e2')]).toMatchObject({
      revision: 1,
      candidateId: candidate.candidateId
    });
    await desk.post(reviewer, 'pulls/pr-e2/reviews', {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0
    });
    const merged = await desk.post<{ mergeCommitId: string }>(merger, 'pulls/pr-e2/merge', {
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    expect(desk.head(trunkRef)).toBe(merged.mergeCommitId);
    expect(desk.database.commit(desk.partition, merged.mergeCommitId)?.record).toMatchObject({
      message: 'Merge 上架',
      parentIds: [candidate.target]
    });
    expect(state().pullMeta[adminKey(desk.partition, 'pr-e2')].revision).toBe(2);
    // 已合并的分支不再收推送：平台的 source_merged
    const error = await teamRejection(push(desk, owner, 'e2', [category('insert', 'c-late', { name: 'late' })]));
    expect(error.details['problem']).toBe('source_merged');
  });
});
