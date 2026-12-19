/**
 * 数据 PR 的领域引擎（US-322）：经内存存储走完工作台、PR、候选、审核与合并，逐条对 AC#1～#7、#9。
 * 真栈上的同一组场景见 `stack/pulls.stack.spec.ts`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamResolution } from '../pull-protocol.js';
import { generateTeamCandidate, listTeamPulls, readTeamWorkbench } from '../server/pull-engine.js';
import { parseTeamCandidateCommand } from '../server/pull-parse.js';
import type { TeamAppBinding, TeamPullStore } from '../server/pull-store.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { overriding, rootCommit } from './commit-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  now,
  outsider,
  PriceDesk,
  priceSchema,
  priceUnit,
  reader,
  reviewer,
  taskCommit,
  twoStages
} from './pull-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

const amountAt = { namespace: 'public', entity: 'Price', entityId: 'p1', field: 'amount' };
const pick = (choice: TeamResolution['choice'], value?: unknown): TeamResolution =>
  choice === 'custom' ? { ...amountAt, choice, value } : { ...amountAt, choice };

/** PostgreSQL 的 jsonb 读回对象时，键按长度、再按字节排序，与写入时的顺序无关。 */
function jsonbOrder(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonbOrder);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : Number(a > b)));
  return Object.fromEntries(entries.map(([key, item]) => [key, jsonbOrder(item)]));
}

/** 读回候选时像 PostgreSQL 一样换掉 jsonb 列里对象的键序（`pg-pull-store.ts` 的 `candidateOf()` 原样交出），其余与内存库相同。 */
class JsonbTeamDatabase extends MemoryTeamDatabase {
  override transaction<T>(work: (store: TeamPullStore, app: TeamAppBinding<void>) => Promise<T>): Promise<T> {
    return super.transaction((store, app) =>
      work(
        overriding(store, {
          readCandidates: async (partition, candidateIds) =>
            (await store.readCandidates(partition, candidateIds)).map(candidate => ({
              ...candidate,
              resolutions: candidate.resolutions.map(item => jsonbOrder(item) as TeamResolution)
            }))
        }),
        app
      )
    );
  }
}

/** 主干上已有 p1（金额 100），作者开了把它改成 120 的 PR，另一条已合并的任务把它改成了 110。 */
async function regression(policy?: typeof twoStages, database?: MemoryTeamDatabase) {
  const desk = await new PriceDesk(undefined, database).open(policy);
  await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100, currency: 'CNY' })]);
  await desk.task(author, 'raise', [priceUnit('update', 'p1', { amount: 120 }, { amount: 100 })]);
  const pull = await desk.create(author, 'tasks/raise');
  await desk.land(admin, 'cut', [priceUnit('update', 'p1', { amount: 110 }, { amount: 100 })]);
  return { desk, pull };
}

describe('工作台：登记 schema、规则与受保护的主干', () => {
  it('第一次登记建出工作台，采用平台默认规则；只有 manage 能登记与改规则', async () => {
    const desk = new PriceDesk();
    expect((await rejection(desk.register(author, priceSchema))).code).toBe('forbidden');
    const workbench = await desk.register(admin, priceSchema);
    expect(workbench).toEqual({
      trunk: 'main',
      schema: priceSchema,
      policy: { stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: false },
      policyRevision: 1,
      protection: 'review'
    });
    expect((await rejection(desk.policy(merger, twoStages))).code).toBe('forbidden');
    expect(await desk.policy(admin, twoStages)).toMatchObject({ policyRevision: 2, protection: 'staged' });
    expect(desk.database.audit(desk.partition).map(entry => entry.kind)).toEqual(['schema', 'policy']);
    expect(await readTeamWorkbench(desk.as(reader))).toMatchObject({ policyRevision: 2 });
    expect((await rejection(readTeamWorkbench(desk.as(outsider)))).code).toBe('forbidden');
  });

  it('零个阶段时不能保留已有批准；规则版本带预期值', async () => {
    const desk = await new PriceDesk().open();
    const error = await rejection(desk.policy(admin, { stages: [], keepApprovals: true }));
    expect(error.details['problem']).toBe('keep_approvals_without_stages');
    expect(await desk.policy(admin, { stages: [], keepApprovals: false })).toMatchObject({ protection: 'direct' });
  });

  it('主干上已有不经合并写下的提交时不能登记工作台', async () => {
    const desk = new PriceDesk();
    const direct = taskCommit('x1', 'root', author, [priceUnit('insert', 'p9', { id: 'p9', sku: 'Z', amount: 1 })]);
    await desk.upload(author, 'main', null, [rootCommit('root'), direct]);
    expect((await rejection(desk.register(admin, priceSchema))).details['problem']).toBe('trunk_not_empty');
  });
});

describe('AC#1 仅经 PR：推送不能改共享数据', () => {
  it('有 edit 与 merge 的成员推进主干被拒；主干、主干内容与审计都不变', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
    const head = desk.trunk();
    const before = structuredClone(desk.database.state);
    const direct = taskCommit('direct', head, merger, [priceUnit('update', 'p1', { amount: 1 }, { amount: 100 })]);
    const error = await rejection(desk.upload(merger, 'main', head, [direct]));
    expect(error.code).toBe('forbidden');
    expect(error.details).toEqual({ problem: 'protected_ref', ref: 'main' });
    expect((await rejection(desk.upload(admin, 'main', null, [rootCommit('root')]))).code).toBe('forbidden');
    expect(desk.database.state).toEqual(before);
  });

  it('主干只能以一个空的根建出；没登记工作台的分区不受影响', async () => {
    const desk = new PriceDesk();
    await desk.register(admin, priceSchema);
    const withData = taskCommit('x1', 'root', author, [priceUnit('insert', 'p9', { sku: 'Z', amount: 1 })]);
    expect((await rejection(desk.upload(author, 'main', null, [rootCommit('root'), withData]))).code).toBe('forbidden');
    expect(await desk.upload(author, 'main', null, [rootCommit('root')])).toMatchObject({ head: 'root' });
    const free = new PriceDesk({ teamId: 'acme', appId: 'notes' });
    const note = taskCommit('n1', 'r2', author, [priceUnit('insert', 'n', { id: 'n', sku: 'N', amount: 1 })]);
    expect(await free.upload(author, 'main', null, [rootCommit('r2'), note])).toMatchObject({ head: 'n1' });
  });
});

describe('AC#2 生成候选：不可变，记下 B / S / T、冲突选择、结果摘要与规则版本', () => {
  it('候选绑定共同起点、来源头、主干头、选择、摘要、指纹、schema 版本与规则版本', async () => {
    const { desk, pull } = await regression();
    const candidate = await desk.candidate(merger, pull.pullId, [pick('source')]);
    expect(candidate).toMatchObject({
      pullId: pull.pullId,
      source: 'raise-1',
      target: desk.trunk(),
      resolutions: [pick('source')],
      conflicts: [],
      summary: { inserted: 0, updated: 1, deleted: 0 },
      findings: [],
      schemaVersion: 1,
      policyRevision: 1,
      sourceAuthors: [author],
      createdBy: merger
    });
    expect(candidate.base).not.toBe(candidate.target);
    expect(candidate.digest).toMatch(/^[0-9a-f]{64}$/);
    const second = await desk.candidate(merger, pull.pullId, [pick('custom', 999)]);
    expect(second.candidateId).not.toBe(candidate.candidateId);
    expect(desk.database.state.candidates[`acme|prices|${candidate.candidateId}`]).toEqual(candidate);
  });

  it('不选择冲突也能生成：冲突留在候选上，不能批准', async () => {
    const { desk, pull } = await regression();
    const candidate = await desk.candidate(author, pull.pullId);
    expect(candidate.conflicts).toEqual([{ ...amountAt, base: 100, source: 120, target: 110 }]);
    const error = await rejection(desk.approve(reviewer, pull.pullId));
    expect(error.details['problem']).toBe('not_approvable');
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual(['conflicts', 'approvals_missing']);
  });

  it('只有 PR 作者（带 edit）或带 merge 的成员能生成；带预期的 PR 修订号', async () => {
    const { desk, pull } = await regression();
    expect((await rejection(desk.candidate(reviewer, pull.pullId))).details['problem']).toBe('needs_steer');
    await desk.candidate(author, pull.pullId, [pick('source')]);
    const stale = parseTeamCandidateCommand({ operationId: 'op-stale', expectedRevision: 1, resolutions: [] });
    expect((await rejection(generateTeamCandidate(desk.as(merger), pull.pullId, stale))).code).toBe('conflict');
  });
});

describe('AC#3 C04 回归例：C1 的批准与检查不能授权 C2', () => {
  it('审核者批准选 120 的 C1，合并者改成 999 得 C2：C2 缺有效批准，C1 已不是当前候选', async () => {
    const { desk, pull } = await regression();
    const c1 = await desk.candidate(merger, pull.pullId, [pick('source')]);
    await desk.approve(reviewer, pull.pullId);
    expect((await desk.view(merger, pull.pullId)).viewer.can.merge).toBe(true);
    const c2 = await desk.candidate(merger, pull.pullId, [pick('custom', 999)]);
    const blocked = await rejection(desk.merge(merger, pull.pullId));
    expect(blocked.code).toBe('blocked');
    expect(blocked.details['reasons']).toEqual(['approvals_missing']);
    expect((await rejection(desk.merge(merger, pull.pullId, { candidateId: c1.candidateId }))).code).toBe('stale');
    expect((await rejection(desk.approve(reviewer, pull.pullId, c1.candidateId))).code).toBe('stale');
    expect((await rejection(desk.approve(merger, pull.pullId))).details['problem']).toBe('self_review');
    await desk.approve(reviewer, pull.pullId);
    const receipt = await desk.merge(merger, pull.pullId);
    expect(receipt.candidateId).toBe(c2.candidateId);
    expect(desk.database.records(desk.partition)[0].fields['amount']).toBe(999);
  });

  it('主干头或规则在生成之后变了：候选过期，批准与合并都按过期拒绝', async () => {
    const { desk, pull } = await regression();
    await desk.candidate(merger, pull.pullId, [pick('source')]);
    await desk.approve(reviewer, pull.pullId);
    await desk.land(admin, 'other', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 5 })]);
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual(['stale']);
    expect((await rejection(desk.merge(merger, pull.pullId))).code).toBe('stale');
    await desk.candidate(merger, pull.pullId, [pick('source')]);
    await desk.approve(reviewer, pull.pullId);
    await desk.policy(admin, { stages: [{ name: 'review', minimum: 1, reviewers: [] }], keepApprovals: true });
    expect((await desk.view(merger, pull.pullId)).blockers).toContain('stale');
    expect((await rejection(desk.merge(merger, pull.pullId))).code).toBe('stale');
  });

  it('来源分支追加提交：候选过期', async () => {
    const { desk, pull } = await regression();
    await desk.candidate(merger, pull.pullId, [pick('source')]);
    const more = taskCommit('raise-2', 'raise-1', author, [
      priceUnit('update', 'p1', { currency: 'USD' }, { currency: 'CNY' })
    ]);
    await desk.upload(author, 'tasks/raise', 'raise-1', [more]);
    expect((await desk.view(merger, pull.pullId)).current).toBe(false);
  });
});

describe('AC#4 阻塞原因', () => {
  it('未解除的要求修改阻塞合并，别人的批准不能抵消；撤销须有 manage 与 review 并写理由', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    await desk.candidate(author, pull.pullId);
    await desk.requestChanges(finance, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const error = await rejection(desk.merge(merger, pull.pullId));
    expect(error.details['reasons']).toEqual(['changes_requested']);
    expect(error.details['changesRequestedBy']).toEqual([finance]);
    expect((await desk.view(merger, pull.pullId)).viewer.can.dismiss).toBe(false);
    expect((await rejection(desk.dismiss(merger, pull.pullId, finance))).details['problem']).toBe('needs_manage');
    expect((await desk.view(admin, pull.pullId)).viewer.can.dismiss).toBe(true);
    await desk.dismiss(admin, pull.pullId, finance);
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({ kind: 'dismiss', actorId: admin });
    expect(await desk.merge(merger, pull.pullId)).toMatchObject({ trunk: 'main' });
  });

  it('批准人失去审核权（权限代次变了）：缺少有效批准；作者不能要求修改自己的 PR', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    desk.database.member('acme', reviewer, ['read']);
    const error = await rejection(desk.merge(merger, pull.pullId));
    expect(error.details['reasons']).toEqual(['approvals_missing']);
    desk.database.member('acme', reviewer, ['read', 'review']);
    expect((await rejection(desk.merge(merger, pull.pullId))).details['reasons']).toEqual(['approvals_missing']);
    desk.database.member('acme', author, ['read', 'edit', 'review']);
    expect((await rejection(desk.requestChanges(author, pull.pullId))).details['problem']).toBe('self_review');
  });

  it('检查没通过：不能批准、不能合并（必填与唯一）', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 'seed', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    await desk.task(author, 'dup', [priceUnit('insert', 'p2', { id: 'p2', sku: 'A' })]);
    const pull = await desk.create(author, 'tasks/dup');
    const candidate = await desk.candidate(author, pull.pullId);
    expect(candidate.findings.map(item => [item.entityId, item.problem, item.field])).toEqual([
      ['p2', 'required', 'amount'],
      ['p2', 'unique', 'sku']
    ]);
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual(['checks_failed', 'approvals_missing']);
    expect((await rejection(desk.approve(reviewer, pull.pullId))).details['problem']).toBe('not_approvable');
  });

  it('只有 merge 能合并；只读成员与团队外的人什么都改不了', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    expect((await rejection(desk.merge(reviewer, pull.pullId))).details['problem']).toBe('needs_merge');
    expect((await rejection(desk.create(reader, 'tasks/t'))).details['problem']).toBe('needs_edit');
    expect((await rejection(desk.merge(outsider, pull.pullId))).code).toBe('forbidden');
    expect((await desk.view(reader, pull.pullId)).viewer.can).toEqual({
      generateCandidate: false,
      approve: false,
      requestChanges: false,
      dismiss: false,
      merge: false,
      close: false,
      reopen: false,
      approveAndMerge: false,
      enableAutoMerge: false,
      disableAutoMerge: false,
      refreshCandidate: false,
      edit: false,
      convertToDraft: false,
      markReady: false,
      retarget: false
    });
  });
});

describe('AC#5 合并：一起提交、任一步失败整笔回滚', () => {
  it('主干内容、主干头、合并提交、PR、审计与回执一起写下；合并提交的第一父是原主干头、第二父是来源头', async () => {
    const desk = await new PriceDesk().open();
    const before = desk.trunk();
    await desk.task(
      author,
      't',
      [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })],
      [priceUnit('update', 'p1', { amount: 2 }, { amount: 1 })]
    );
    const pull = await desk.create(author, 'tasks/t');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const receipt = await desk.merge(merger, pull.pullId);
    expect(desk.trunk()).toBe(receipt.mergeCommitId);
    const merge = desk.database.commit(desk.partition, receipt.mergeCommitId).record;
    expect(merge).toMatchObject({ kind: 'merge', parentIds: [before, 't-2'], authorId: merger });
    expect(merge.units.map(unit => [unit.operation, unit.patch])).toEqual([
      ['insert', { id: 'p1', sku: 'A', amount: 2 }]
    ]);
    expect(desk.database.records(desk.partition)).toEqual([
      { namespace: 'public', entity: 'Price', entityId: 'p1', fields: { id: 'p1', sku: 'A', amount: 2 } }
    ]);
    const view = await desk.view(author, pull.pullId);
    expect(view.pull).toMatchObject({ state: 'merged', mergeCommitId: receipt.mergeCommitId, mergedBy: merger });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'merge',
      actorId: merger,
      commitId: receipt.mergeCommitId,
      details: { sourceAuthors: [author], authorId: author }
    });
    expect(desk.database.state.events.at(-1)).toMatchObject({ kinds: ['refs', 'pulls'], ids: ['main', pull.pullId] });
  });

  it.each(['insertCommits', 'writeRecords', 'writeRef', 'updatePull', 'insertAudit', 'writePullReceipt'] as const)(
    '%s 失败：整笔回滚，什么都没写',
    async method => {
      const desk = await new PriceDesk().open();
      await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
      const pull = await desk.create(author, 'tasks/t');
      await desk.candidate(author, pull.pullId);
      await desk.approve(reviewer, pull.pullId);
      const before = structuredClone(desk.database.state);
      desk.database.failOn(method);
      await expect(desk.merge(merger, pull.pullId)).rejects.toThrow(`injected failure in ${method}`);
      expect(desk.database.state).toEqual(before);
      expect(await desk.merge(merger, pull.pullId)).toMatchObject({ trunk: 'main' });
    }
  );

  it('合并之后在同一条任务分支上继续提交：找不到可信的共同起点，拒绝', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const more = taskCommit('t-2', 't-1', author, [priceUnit('update', 'p1', { amount: 3 }, { amount: 1 })]);
    await desk.upload(author, 'tasks/t', 't-1', [more]);
    const pull = await desk.create(author, 'tasks/t');
    expect((await rejection(desk.candidate(author, pull.pullId))).details['problem']).toBe('already_merged');
  });
});

describe('AC#6 合并的幂等', () => {
  it('同一幂等键重试已成功的合并返回原回执、不重复合并；同一键配不同候选被拒', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const receipt = await desk.merge(merger, pull.pullId, { operationId: 'merge-once' });
    const commits = desk.database.commitIds(desk.partition).length;
    expect(await desk.merge(merger, pull.pullId, { operationId: 'merge-once' })).toEqual(receipt);
    expect(desk.database.commitIds(desk.partition)).toHaveLength(commits);
    const error = await rejection(desk.merge(merger, pull.pullId, { operationId: 'merge-once', candidateId: 'other' }));
    expect(error.code).toBe('idempotency');
    // 操作 ID 按调用者区分：别人用同一个 ID 是他自己的新请求，不会拿到合并者的回执
    const other = await rejection(desk.merge(admin, pull.pullId, { operationId: 'merge-once' }));
    expect(other.details['problem']).toBe('not_open');
  });

  it('别的成员先用合并的操作 ID 发了别的命令：合并照常；同一调用者换请求复用同一 ID 报 idempotency', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    const candidate = await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    // TeamPullSession.merge() 的操作 ID 由 PR 与候选决定，两者团队里谁都读得到
    const claimed = `merge-${pull.pullId}-${candidate.candidateId}`;
    await desk.task(author, 'other', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2 })]);
    const squatted = await desk.create(author, 'tasks/other', { operationId: claimed });
    const receipt = await desk.merge(merger, pull.pullId, { operationId: claimed });
    expect(receipt).toMatchObject({ pullId: pull.pullId, candidateId: candidate.candidateId, trunk: 'main' });
    expect(await desk.create(author, 'tasks/other', { operationId: claimed })).toEqual(squatted);
    const reused = await rejection(desk.create(author, 'tasks/other', { operationId: claimed, title: '换了标题' }));
    expect(reused.code).toBe('idempotency');
    expect(await desk.merge(merger, pull.pullId, { operationId: claimed })).toEqual(receipt);
  });
});

describe('AC#7 登记新 schema 版本', () => {
  it('新版本会让现有共享数据不合法：拒绝并列出不合法的记录；合法的新版本让候选过期', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 'seed', [
      priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1, currency: 'CNY' }),
      priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2, currency: 'USD' })
    ]);
    const stricter = {
      version: 2,
      entities: [
        {
          ...priceSchema.entities[0],
          fields: [
            ...priceSchema.entities[0].fields.filter(field => field.name !== 'currency'),
            { name: 'currency', values: ['CNY'] }
          ]
        },
        priceSchema.entities[1]
      ]
    };
    const error = await rejection(desk.register(admin, stricter));
    expect(error.details).toEqual({
      problem: 'schema_violations',
      total: 1,
      violations: [{ namespace: 'public', entity: 'Price', entityId: 'p2', problem: 'value', field: 'currency' }]
    });
    expect((await rejection(desk.register(admin, { ...priceSchema, version: 1 }))).details['problem']).toBe(
      'schema_version_not_newer'
    );
    await desk.task(author, 'next', [priceUnit('insert', 'p3', { id: 'p3', sku: 'C', amount: 3 })]);
    const pull = await desk.create(author, 'tasks/next');
    await desk.candidate(author, pull.pullId);
    await desk.register(admin, { ...priceSchema, version: 2 });
    expect((await desk.view(merger, pull.pullId)).current).toBe(false);
  });
});

describe('AC#9 两个审批阶段 + 保留已有批准', () => {
  it('两个阶段都批准才能合并；C1 的批准照样不能授权 C2', async () => {
    const { desk, pull } = await regression(twoStages);
    await desk.candidate(merger, pull.pullId, [pick('source')]);
    expect((await rejection(desk.approve(finance, pull.pullId))).details['reasons']).toEqual(['stage_waiting']);
    await desk.approve(reviewer, pull.pullId);
    const one = await rejection(desk.merge(merger, pull.pullId));
    expect(one.details['reasons']).toEqual(['approvals_missing']);
    await desk.approve(finance, pull.pullId);
    expect((await desk.view(merger, pull.pullId)).stages.map(stage => stage.complete)).toEqual([true, true]);
    await desk.candidate(merger, pull.pullId, [pick('custom', 999)]);
    const view = await desk.view(merger, pull.pullId);
    expect(view.candidate?.approvalBase).toBe(view.candidate?.candidateId);
    expect(view.stages.map(stage => stage.approverIds)).toEqual([[], []]);
    expect((await rejection(desk.merge(merger, pull.pullId))).details['reasons']).toEqual(['approvals_missing']);
  });

  it('开关打开时，只有主干前进、来源要改的内容逐项不变的新候选沿用批准；关着时不沿用', async () => {
    const { desk, pull } = await regression(twoStages);
    await desk.candidate(merger, pull.pullId, [pick('source')]);
    await desk.approve(reviewer, pull.pullId);
    await desk.approve(finance, pull.pullId);
    await desk.land(admin, 'other', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 5 })]);
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual(['stale']);
    const fresh = await desk.candidate(merger, pull.pullId, [pick('source')]);
    expect(fresh.approvalBase).not.toBe(fresh.candidateId);
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual([]);
    expect(await desk.merge(merger, pull.pullId)).toMatchObject({ candidateId: fresh.candidateId });
  });

  it('冲突选择按字段比较：旧候选的选择经 PostgreSQL 读回时键序变了（jsonb），新候选照样沿用批准', async () => {
    const { desk, pull } = await regression(twoStages, new JsonbTeamDatabase());
    await desk.candidate(merger, pull.pullId, [pick('source')]);
    await desk.approve(reviewer, pull.pullId);
    await desk.approve(finance, pull.pullId);
    await desk.land(admin, 'other', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 5 })]);
    const fresh = await desk.candidate(merger, pull.pullId, [pick('source')]);
    expect(fresh.approvalBase).not.toBe(fresh.candidateId);
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual([]);
    expect(await desk.merge(merger, pull.pullId)).toMatchObject({ candidateId: fresh.candidateId });
  });
});

describe('PR 生命周期', () => {
  it('同一来源同时只有一个打开着的 PR；关闭与重开保留审核历史，重开后按当前候选重新判定', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    expect((await rejection(desk.create(author, 'tasks/t'))).details['problem']).toBe('pull_exists');
    expect((await rejection(desk.create(author, 'main'))).details['problem']).toBe('source_is_trunk');
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const closed = await desk.setState(author, pull.pullId, 'closed');
    expect(closed.state).toBe('closed');
    expect((await desk.view(merger, pull.pullId)).blockers).toEqual(['closed']);
    expect((await rejection(desk.merge(merger, pull.pullId))).details['problem']).toBe('not_open');
    expect((await rejection(desk.setState(reviewer, pull.pullId, 'open'))).code).toBe('forbidden');
    await desk.setState(merger, pull.pullId, 'open');
    const view = await desk.view(merger, pull.pullId);
    expect(view.reviews).toHaveLength(1);
    expect(view.blockers).toEqual([]);
    expect((await listTeamPulls(desk.as(reader))).map(item => item.pullId)).toEqual([pull.pullId]);
    expect(now).toBeGreaterThan(0);
  });
});
