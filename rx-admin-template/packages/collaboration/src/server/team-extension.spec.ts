/**
 * 平台扩展点上常设的 Admin 扩展（ADMIN-US-290 阶段 C，构建计划 C3、§5、T12）：经内存命令入口（与 Node、Edge 两个入口同一个处理函数）
 * 与带 Admin 存储的内存库，Admin 的规则在平台的锁之下成立——上传按 F5 的先后拒绝、什么都不写；建 PR、掌舵人、回避名单、合并阻塞与重放
 * 再确认；`afterCommand` 写 Admin 的附表；`mapError` 与合并说明。最后一组是阶段 E2 的就绪：同一个扩展挂在平台的命令入口上，
 * 上传、建 PR、生成候选、审核与合并照 Admin 的规则走通。
 */
import type {
  TeamCandidate,
  TeamMergeBranchResult,
  TeamMergePolicy,
  TeamPull,
  TeamSubmitResult
} from '@aiao/rx-plugin-team';
import { TeamCommitError, type TeamServerExtension } from '@aiao/rx-plugin-team/server';
import { MemoryTeamDatabase } from '@aiao/rx-plugin-team/testing';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { describe, expect, it } from 'vitest';
import { checkRecords, type RecordCheck } from '../checks.js';
import type { QuotaSettings, Records, Thread } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import {
  adminKey,
  emptyAdminState,
  memoryAdminExtension,
  type AdminAppState,
  type AdminAppStore
} from './team-app-store.js';
import { adminChecksOf, adminTeamExtension, reopenedThreadsKey } from './team-extension.js';
import { reportsOf, type RefusalReports } from './team-history.js';
import { teamSchemaOf } from './team-schema.js';
import { deskMembers, TeamDesk, teamRejection, trunkRef, type TeamUnit } from './team-server.testing.js';

const { owner, colleague, reviewer, second, merger, admin } = deskMembers;
const settings: QuotaSettings = { versions: 1000, storage: 10_000_000, share: 50, historyHint: 1000 };
const oneStage: TeamMergePolicy = {
  stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};
const direct: TeamMergePolicy = { stages: [], keepApprovals: false, mergeMethod: 'squash' };

/** 资产清单里一个实体的变更单元。 */
function unitOf(
  entity: string,
  operation: TeamUnit['operation'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): TeamUnit {
  return {
    unitId: `${entityId}-${operation}-${JSON.stringify(patch)}`,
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

/** 一个装了 Admin 扩展与 Admin 存储的工作台：Admin 的行按初始化写好（根、配额、第一版 schema_meta）。 */
async function adminDesk(
  policy: TeamMergePolicy = oneStage,
  quota: QuotaSettings = settings,
  extend: (extension: TeamServerExtension<AdminAppStore>) => TeamServerExtension<AdminAppStore> = base => base,
  checks?: RecordCheck
) {
  const database = new MemoryTeamDatabase<AdminAppStore, AdminAppState>({
    extension: memoryAdminExtension(emptyAdminState())
  });
  const extension = extend(adminTeamExtension({ quota, ...(checks === undefined ? {} : { checks }) }));
  const desk = new TeamDesk<AdminAppStore, AdminAppState>({
    database,
    extension,
    regenerateOnPush: true,
    schema: teamSchemaOf(assetSchema)
  });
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
  await desk.push(userId, `tasks/${branch}`, null, commits, { register: { name: branch, base, originBase: null } });
  return parent;
}

/** 在已登记的分支上接着推送。 */
async function push(desk: Desk, userId: string, branch: string, units: TeamUnit[]) {
  const head = desk.head(`tasks/${branch}`) ?? '';
  const commit = desk.draft(userId, branch, head, units);
  await desk.push(userId, `tasks/${branch}`, head, [commit]);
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
    const error = await teamRejection(desk.push(owner, 'tasks/a', root, [commit]));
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
          .concat(desk.draft(owner, 'a', commits[0].commitId, [category('insert', 'n-9', { name: 'n9' })]))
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
    const error = await teamRejection(desk.push(owner, 'tasks/a', head, [commit]));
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
      desk.push(owner, 'tasks/b', null, [twin], { register: { name: 'b', base: root, originBase: null } })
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

  it('首次推送不带登记信息：not_found「分支不存在」', async () => {
    const { desk, root } = await adminDesk();
    const commit = desk.draft(owner, 'a', root, [category('insert', 'c-a', { name: 'a' })]);
    const error = await teamRejection(desk.push(owner, 'tasks/a', null, [commit]));
    expect(refusal(error)).toEqual({ code: 'not_found', problem: 'ext:not_found', message: '分支不存在' });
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
      pullId: 'pr-a',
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
      commits: [serializeCommitExchangeRecord(commit)]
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
  const extension: TeamServerExtension<AdminAppStore> = adminTeamExtension({ quota: settings });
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

/**
 * 新预览要读历史才算得出的东西，按平台的数据在 `afterCommand` 里算（阶段 E2 的 T25）：接替过的分支「覆盖了主干的更新」、锚定的记录变了而要重新
 * 打开的已解决必须处理讨论，与一键合并被拒时的冲突、检查详情。算法与金样是 `succession-trace.spec.ts` 里 Admin 自己的预览引擎的结果。
 */
describe('新预览的历史：覆盖标注、重新打开的讨论与一键合并的详情（T25）', () => {
  const seedUnits = [category('insert', 'cat', { name: '办公' })];

  /** 经一键合并把一条新分支的修改并进主干，返回新的主干头。 */
  async function advance(desk: Desk, branch: string, ...units: TeamUnit[]) {
    await register(desk, merger, branch, [units]);
    await desk.post(merger, 'pulls/merge-branch', {
      sourceRef: `tasks/${branch}`,
      title: branch,
      expectedSourceHead: desk.head(`tasks/${branch}`)
    });
    return desk.head(trunkRef) ?? '';
  }

  /** 接替分支：新起点 `base`、原起点 `originBase`，版本链直接接在新起点上。 */
  async function succeed(desk: Desk, branch: string, base: string, originBase: string, units: TeamUnit[]) {
    const commit = desk.draft(owner, branch, base, units);
    await desk.push(owner, `tasks/${branch}`, null, [commit], { register: { name: branch, base, originBase } });
    return commit.commitId;
  }

  const overridesOf = (desk: Desk, state: () => AdminAppState, pullId: string) => {
    const meta = state().pullMeta[adminKey(desk.partition, pullId)];
    return state().candidateMeta[adminKey(desk.partition, meta.candidateId ?? '')].overrides;
  };

  it('更新时保留自己的值：送审生成的预览标出这处覆盖，写明原起点的值、被覆盖的主干值与改它的主干版本', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    const start = await advance(desk, 'seed', ...seedUnits);
    const renamed = await advance(desk, 'rename', category('update', 'cat', { name: '主干的' }, { name: '办公' }));
    await succeed(desk, 'next', renamed, start, [
      category('update', 'cat', { name: '我的' }, { name: '主干的' }),
      category('insert', 'only', { name: '仅分支' })
    ]);
    await submit(desk, owner, 'next');
    expect(overridesOf(desk, state, 'pr-next')).toEqual([
      {
        recordId: 'cat',
        entity: 'AssetCategory',
        field: 'name',
        origin: '办公',
        main: '主干的',
        version: { id: renamed, message: 'Merge rename', authorId: merger }
      }
    ]);
  });

  it('整条记录的覆盖：分支删除了主干改过的记录', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    const start = await advance(desk, 'seed', ...seedUnits);
    const renamed = await advance(desk, 'rename', category('update', 'cat', { name: '主干的' }, { name: '办公' }));
    await succeed(desk, 'next', renamed, start, [category('delete', 'cat', null, { name: '主干的' })]);
    await submit(desk, owner, 'next');
    expect(overridesOf(desk, state, 'pr-next')).toEqual([
      {
        recordId: 'cat',
        entity: 'AssetCategory',
        field: null,
        origin: { entity: 'AssetCategory', fields: { name: '办公' } },
        main: { entity: 'AssetCategory', fields: { name: '主干的' } },
        version: { id: renamed, message: 'Merge rename', authorId: merger }
      }
    ]);
  });

  it('从未更新过的分支送审：没有覆盖标注；主干此后改过同一字段也一样', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    await advance(desk, 'seed', ...seedUnits);
    await register(desk, owner, 'mine', [[category('update', 'cat', { name: '我的' }, { name: '办公' })]]);
    await advance(desk, 'rename', category('update', 'cat', { name: '主干的' }, { name: '办公' }));
    await submit(desk, owner, 'mine');
    expect(overridesOf(desk, state, 'pr-mine')).toEqual([]);
  });

  it('重新生成的预览上：锚定的记录变了的已解决必须处理讨论重新打开，没变的、不必须处理的与预览已不在的不动', async () => {
    const captured: (ReadonlyMap<string, readonly string[]> | undefined)[] = [];
    const { desk, admin: state } = await adminDesk(direct, settings, base => ({
      ...base,
      afterCommand: async (context, event) => {
        const effects = await base.afterCommand?.(context, event);
        captured.push(context.memo.get(reopenedThreadsKey) as ReadonlyMap<string, readonly string[]> | undefined);
        return effects;
      }
    }));
    await advance(desk, 'seed', ...seedUnits);
    await register(desk, owner, 'mine', [
      [category('update', 'cat', { name: '我的' }, { name: '办公' }), category('insert', 'only', { name: '仅分支' })]
    ]);
    const { candidate } = await submit(desk, owner, 'mine');
    const thread = (id: string, recordId: string, required: boolean, resolved: boolean): Thread => ({
      id,
      prId: 'pr-mine',
      candidateId: candidate.candidateId,
      recordId,
      field: 'name',
      required,
      resolved,
      resolvedCandidateId: null,
      revision: 0,
      comments: []
    });
    for (const item of [
      thread('required-cat', 'cat', true, true),
      thread('required-only', 'only', true, true),
      thread('comment-cat', 'cat', false, true),
      thread('open-cat', 'cat', true, false),
      { ...thread('orphan-cat', 'cat', true, true), candidateId: 'pruned-candidate' }
    ])
      state().threads[adminKey(desk.partition, item.id)] = item;
    await advance(desk, 'rename', category('update', 'cat', { name: '主干的' }, { name: '办公' }));
    const { pull } = await desk.get<{ pull: TeamPull }>(owner, 'pulls/pr-mine');
    const result = await desk.post<TeamCandidate>(owner, 'pulls/pr-mine/candidates', {
      expectedRevision: pull.revision,
      resolutions: [{ namespace: 'assets', entity: 'AssetCategory', entityId: 'cat', field: 'name', choice: 'target' }]
    });
    expect(result.candidateId).not.toBe(candidate.candidateId);
    expect(captured.at(-1)?.get('pr-mine')).toEqual(['required-cat']);
  });

  /** 合并阻塞的钩子里按候选预览现算冲突与检查详情（命令入口的一键合并拒绝用同一份算法），记在 `reports` 里。 */
  const reporting =
    (reports: RefusalReports[], checks?: RecordCheck) => (base: TeamServerExtension<AdminAppStore>) => ({
      ...base,
      mergeBlockers: async (
        context: Parameters<NonNullable<TeamServerExtension<AdminAppStore>['mergeBlockers']>>[0],
        pull: TeamPull,
        status: Parameters<NonNullable<TeamServerExtension<AdminAppStore>['mergeBlockers']>>[2]
      ) => {
        const { reads, partition } = context;
        if (status.candidate !== null) {
          const preview = await reads.readCandidatePreview(partition, pull.sourceRef, status.candidate.resolutions);
          const found = await adminChecksOf({ checks }, reads, partition, assetSchema, preview.delta);
          reports.push(await reportsOf({ reads, partition }, preview, found.checks, found.places, assetSchema));
        }
        return (await base.mergeBlockers?.(context, pull, status)) ?? [];
      }
    });

  it('冲突在哪：记录、字段、实体与来源一侧的显示名，总数另给；没有检查就没有检查详情', async () => {
    const reports: RefusalReports[] = [];
    const { desk } = await adminDesk(direct, settings, reporting(reports));
    await advance(desk, 'seed', ...seedUnits);
    await register(desk, merger, 'mine', [[category('update', 'cat', { name: '我的' }, { name: '办公' })]]);
    await advance(desk, 'rename', category('update', 'cat', { name: '主干的' }, { name: '办公' }));
    await submit(desk, merger, 'mine');
    await desk.get(owner, 'pulls/pr-mine');
    expect(reports.at(-1)).toEqual({
      conflictReport: {
        conflictCount: 1,
        conflicts: [{ recordId: 'cat', field: 'name', entity: 'AssetCategory', title: '我的' }]
      }
    });
  });

  it('部署注入的检查指向改动之外的记录：照常报告，实体与显示名为 null（不当作内部错误）', async () => {
    const reports: RefusalReports[] = [];
    const { desk } = await adminDesk(direct, settings, base => ({
      ...base,
      mergeBlockers: async (context, pull, status) => {
        const { reads, partition } = context;
        if (status.candidate !== null) {
          const preview = await reads.readCandidatePreview(partition, pull.sourceRef, status.candidate.resolutions);
          const ghost = [{ recordId: 'ghost', field: 'name', message: '名称必须唯一' }];
          reports.push(await reportsOf({ reads, partition }, preview, ghost, new Map(), assetSchema));
        }
        return (await base.mergeBlockers?.(context, pull, status)) ?? [];
      }
    }));
    await advance(desk, 'seed', ...seedUnits);
    await register(desk, merger, 'plain', [[category('insert', 'plain', { name: '普通' })]]);
    await submit(desk, merger, 'plain');
    await desk.get(owner, 'pulls/pr-plain');
    expect(reports.at(-1)).toEqual({
      checkReport: {
        checkCount: 1,
        checks: [{ recordId: 'ghost', field: 'name', message: '名称必须唯一', entity: null, title: null }]
      }
    });
  });

  it('当前预览已有平台的检查发现：合并阻塞不再读它的 Admin 检查', async () => {
    const asked: string[] = [];
    const { desk } = await adminDesk(direct, settings, base => ({
      ...base,
      mergeBlockers: async (context, pull, status) => {
        const store = context.app;
        const app = new Proxy(store, {
          get: (target, property) => {
            const value: unknown = Reflect.get(target, property, target);
            if (typeof value !== 'function') return value;
            if (property !== 'candidateMeta') return value.bind(target);
            return (partition: Parameters<typeof store.candidateMeta>[0], ids: readonly string[]) => {
              asked.push(...ids);
              return store.candidateMeta(partition, ids);
            };
          }
        });
        return (await base.mergeBlockers?.({ ...context, app }, pull, status)) ?? [];
      }
    }));
    await advance(desk, 'seed', ...seedUnits);
    await register(desk, merger, 'bad', [[category('insert', 'bad', { name: '办公' })]]);
    const { candidate } = await submit(desk, merger, 'bad');
    asked.length = 0;
    await desk.get(owner, 'pulls/pr-bad');
    expect(candidate.findings).not.toHaveLength(0);
    expect(asked).not.toContain(candidate.candidateId);
  });

  it('一键合并检查不通过（部署注入的特殊业务检查）：合并阻塞为 ext:checks，检查详情写明在哪（记录、字段、说明、实体与显示名）', async () => {
    const reports: RefusalReports[] = [];
    const forbidden: RecordCheck = ({ changed }) =>
      changed
        .filter(record => record.after?.fields['name'] === '禁用')
        .map(record => ({ recordId: record.id, field: 'name', message: '名称必须唯一' }));
    const { desk } = await adminDesk(direct, settings, reporting(reports, forbidden), forbidden);
    await advance(desk, 'seed', ...seedUnits);
    await register(desk, merger, 'bad', [[category('insert', 'bad', { name: '禁用' })]]);
    const error = await teamRejection(
      desk.post(merger, 'pulls/merge-branch', {
        sourceRef: 'tasks/bad',
        title: 'bad',
        expectedSourceHead: desk.head('tasks/bad')
      })
    );
    expect(error.code).toBe('blocked');
    expect(error.details['extension']).toEqual([{ reason: 'ext:checks', details: { count: 1 } }]);
    expect(reports.at(-1)).toEqual({
      checkReport: {
        checkCount: 1,
        checks: [{ recordId: 'bad', field: 'name', message: '名称必须唯一', entity: 'AssetCategory', title: '禁用' }]
      }
    });
  });

  it('一键合并通过：没有冲突与检查时不记详情，合并之后 candidate_meta 照常写（带特殊业务检查的结果为空）', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    await advance(desk, 'seed', ...seedUnits);
    await advance(desk, 'plain', category('insert', 'plain', { name: '普通' }));
    const meta = Object.values(state().candidateMeta);
    expect(meta.at(-1)).toMatchObject({ conflicts: [], checks: [], overrides: [] });
  });

  it('接替过的分支一键合并：附表在合并之后才写，来源已压缩进主干，覆盖标注照样按共同起点之后的分支版本算出', async () => {
    const { desk, admin: state } = await adminDesk(direct);
    const start = await advance(desk, 'seed', ...seedUnits);
    const renamed = await advance(desk, 'rename', category('update', 'cat', { name: '主干的' }, { name: '办公' }));
    const first = desk.draft(merger, 'next', renamed, [
      category('update', 'cat', { name: '我的' }, { name: '主干的' })
    ]);
    const second = desk.draft(merger, 'next', first.commitId, [category('insert', 'only', { name: '仅分支' })]);
    await desk.push(merger, 'tasks/next', null, [first, second], {
      register: { name: 'next', base: renamed, originBase: start }
    });
    const { candidate } = await desk.post<TeamMergeBranchResult>(merger, 'pulls/merge-branch', {
      sourceRef: 'tasks/next',
      title: 'next',
      expectedSourceHead: second.commitId
    });
    expect(state().candidateMeta[adminKey(desk.partition, candidate.candidateId)].overrides).toEqual([
      {
        recordId: 'cat',
        entity: 'AssetCategory',
        field: 'name',
        origin: '办公',
        main: '主干的',
        version: { id: renamed, message: 'Merge rename', authorId: merger }
      }
    ]);
  });
});

describe('待我审核：reviewInbox（契约 C07、ADMIN-US-265，平台后续 P11）', () => {
  /** 收件箱里的 PR 标识（平台的 `GET inbox`，经 Admin 的扩展）。 */
  const inbox = async (desk: Desk, userId: string) =>
    (await desk.get<{ pull: TeamPull }[]>(userId, 'inbox')).map(item => item.pull.pullId).sort();

  it('直接推送（零个阶段）：持有 merge 的成员看得到别人发起、打开着、不是草稿的变更请求；只持有 review 的看不到；自己发起的不在', async () => {
    const { desk } = await adminDesk(direct);
    await register(desk, owner, 'a');
    await register(desk, merger, 'mine');
    await register(desk, owner, 'draft');
    await submit(desk, owner, 'a');
    await submit(desk, merger, 'mine');
    await desk.post(owner, 'pulls', { pullId: 'pr-draft', sourceRef: 'tasks/draft', title: 'd', draft: true });
    expect(await inbox(desk, merger)).toEqual(['pr-a']);
    expect(await inbox(desk, reviewer)).toEqual([]);
    expect(await inbox(desk, owner)).toEqual([]);
  });

  it('有阶段：阶段的审核人名单为空时有 review 的人都合格；名单里没有我则一条都没有，名单里有我才列出', async () => {
    const stage = (reviewers: string[]): TeamMergePolicy => ({
      ...oneStage,
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers, after: [] }]
    });
    const { desk } = await adminDesk(stage([second]));
    await register(desk, owner, 'a');
    await submit(desk, owner, 'a');
    expect(await inbox(desk, reviewer)).toEqual([]);
    expect(await inbox(desk, second)).toEqual(['pr-a']);
    const open = await adminDesk(oneStage);
    await register(open.desk, owner, 'a');
    await submit(open.desk, owner, 'a');
    expect(await inbox(open.desk, reviewer)).toEqual(['pr-a']);
    expect(await inbox(open.desk, owner)).toEqual([]);
  });

  it('不满足资格的成员不求平台的逐个推导（合并阻塞最重）：没有 review、不是阶段的审核人时一个 PR 都不求', async () => {
    const blockers: string[] = [];
    const { desk } = await adminDesk(oneStage, settings, base => ({
      ...base,
      mergeBlockers: async (context, pull, status) => {
        blockers.push(pull.pullId);
        return (await base.mergeBlockers?.(context, pull, status)) ?? [];
      }
    }));
    await register(desk, owner, 'a');
    await submit(desk, owner, 'a');
    blockers.length = 0;
    expect(await inbox(desk, colleague)).toEqual([]);
    expect(blockers).toEqual([]);
    expect(await inbox(desk, reviewer)).toEqual(['pr-a']);
  });

  it('我最近一次结论是否仍针对当前内容：批准当前预览退出，来源推送之后预览换新回来；退回修改在来源版本不变时退出，来源推送之后回来', async () => {
    const { desk, admin: state } = await adminDesk(oneStage);
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    await desk.post(reviewer, 'pulls/pr-a/reviews', {
      verdict: 'request_changes',
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      reason: '改一下'
    });
    expect(await inbox(desk, reviewer)).toEqual([]);
    await push(desk, owner, 'a', [category('update', 'c-a', { name: 'a2' }, { name: 'a' })]);
    expect(await inbox(desk, reviewer)).toEqual(['pr-a']);
    const meta = state().pullMeta[adminKey(desk.partition, 'pr-a')];
    await desk.post(reviewer, 'pulls/pr-a/reviews', {
      verdict: 'approve',
      candidateId: meta.candidateId,
      expectedRevision: meta.revision
    });
    expect(await inbox(desk, reviewer)).toEqual([]);
  });

  it('合并预览是 pull_meta 指着的那份：它清空时（来源推送之后还没重新生成）旧预览的生成者不再被回避；指着时手动填写取值的生成者被回避', async () => {
    const { desk, admin: state } = await adminDesk(oneStage);
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    // 把预览改成带手动取值的、由 second 生成的
    const platform = Object.values(desk.database.state.candidates).find(
      row => row.candidateId === candidate.candidateId
    );
    expect(platform).toBeDefined();
    Object.assign(platform ?? {}, {
      createdBy: second,
      resolutions: [{ recordId: 'x', field: 'name', choice: 'custom' }]
    });
    expect(await inbox(desk, second)).toEqual([]);
    const metaKey = adminKey(desk.partition, 'pr-a');
    state().pullMeta[metaKey] = { ...state().pullMeta[metaKey], candidateId: null };
    expect(await inbox(desk, second)).toEqual(['pr-a']);
  });

  it('附表缺行是编程错误：分支、pull_meta、退回修改的 review_meta 缺哪一行，收件箱都整个失败（internal），不兜底；补回就恢复', async () => {
    const { desk, admin: state } = await adminDesk(oneStage);
    await register(desk, owner, 'a');
    const { candidate } = await submit(desk, owner, 'a');
    await desk.post(reviewer, 'pulls/pr-a/reviews', {
      verdict: 'request_changes',
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      reason: '改一下'
    });
    const metaKey = adminKey(desk.partition, 'pr-a');
    const reviewKeys = Object.keys(state().reviewMeta);
    const kept = {
      review: structuredClone(state().reviewMeta),
      pull: structuredClone(state().pullMeta[metaKey]),
      task: structuredClone(state().tasks)
    };
    const failing = () => expect(desk.get(reviewer, 'inbox')).rejects.toMatchObject({ code: 'internal' });
    for (const key of reviewKeys) delete state().reviewMeta[key];
    await failing();
    state().reviewMeta = kept.review;
    expect(await inbox(desk, reviewer)).toEqual([]);
    delete (state().pullMeta as Record<string, unknown>)[metaKey];
    await failing();
    state().pullMeta[metaKey] = kept.pull;
    expect(await inbox(desk, reviewer)).toEqual([]);
    state().tasks = {};
    await failing();
    state().tasks = kept.task;
    expect(await inbox(desk, reviewer)).toEqual([]);
  });
});
