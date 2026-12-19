/**
 * US-337：合并规则的审批阶段带前置（`after`，没有前置的阶段同时入座）、所需人数上限 100、指定审核人须是持有 review 的有效成员。
 * 经内存存储走解析与领域引擎（与命令入口同一组函数），逐条对 AC#1～#8；真栈上两个入口的 AC#1～#5 见 `stack/stages.stack.spec.ts`，
 * 三端绑定的 AC#9 见各绑定包的 `use-team-pull.spec.ts`。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamApprovalStage, TeamMergePolicy } from '../pull-protocol.js';
import { teamCommitHandler } from '../server/commit-handler.js';
import { readTeamWorkbench } from '../server/pull-engine.js';
import { parseTeamMergePolicy } from '../server/pull-parse.js';
import { memoryTeamServer } from '../testing/index.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import {
  admin,
  author,
  finance,
  merger,
  outsider,
  PriceDesk,
  priceUnit,
  reader,
  reviewer,
  twoStages
} from './pull-fixtures.js';

/** 法务阶段的审核人（只有 review）。 */
const legal = 'aaaaaaaa-0000-4000-8000-000000000008';
/** 已停用的成员（权限里有 review，但不是有效成员）。 */
const retired = 'aaaaaaaa-0000-4000-8000-000000000009';

const business: TeamApprovalStage = { id: 'business', name: '业务', minimum: 1, reviewers: [reviewer], after: [] };
const financeStage: TeamApprovalStage = { id: 'finance', name: '财务', minimum: 1, reviewers: [finance], after: [] };
const legalStage: TeamApprovalStage = {
  id: 'legal',
  name: '法务',
  minimum: 1,
  reviewers: [legal],
  after: ['business', 'finance']
};
/** 业务与财务并行。 */
const parallel: TeamMergePolicy = { stages: [business, financeStage], keepApprovals: false };
/** 再加法务：等业务与财务都凑齐。 */
const withLegal: TeamMergePolicy = { stages: [business, financeStage, legalStage], keepApprovals: false };

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 同步解析的拒绝。 */
function parseRejection(value: unknown): TeamCommitError {
  try {
    parseTeamMergePolicy(value);
  } catch (error) {
    expect(error).toBeInstanceOf(TeamCommitError);
    return error as TeamCommitError;
  }
  throw new Error('应当被拒绝');
}

/** 一张工作台加上法务审核人与一名已停用的成员。 */
function desk(): PriceDesk {
  const opened = new PriceDesk();
  opened.database.member('acme', legal, ['read', 'review']);
  opened.database.member('acme', retired, ['read', 'review']);
  opened.database.state.members[`acme|${retired}`].active = false;
  return opened;
}

/** 按规则开工作台，作者开一个新增价格的 PR 并生成候选。 */
async function raised(policy: TeamMergePolicy) {
  const opened = await desk().open(policy);
  await opened.task(author, 'raise', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 100 })]);
  const pull = await opened.create(author, 'tasks/raise');
  await opened.candidate(author, pull.pullId);
  return { desk: opened, pull };
}

describe('AC#1、#2 阶段按 after 并行', () => {
  it('AC#1 业务与财务都没有前置：财务先批、业务后批，都被接受、各归入自己的阶段，两者凑齐之后可以合并', async () => {
    const { desk: d, pull } = await raised(parallel);
    await d.approve(finance, pull.pullId);
    await d.approve(reviewer, pull.pullId);
    const view = await d.view(merger, pull.pullId);
    expect(view.stages.map(stage => [stage.id, stage.approverIds, stage.complete])).toEqual([
      ['business', [reviewer], true],
      ['finance', [finance], true]
    ]);
    expect(view.blockers).toEqual([]);
    expect(await d.merge(merger, pull.pullId)).toMatchObject({ pullId: pull.pullId, trunk: 'main' });
  });

  it('AC#2 法务等业务与财务：只有业务凑齐时法务批准被拒、写明在等财务；财务凑齐之后被接受', async () => {
    const { desk: d, pull } = await raised(withLegal);
    await d.approve(reviewer, pull.pullId);
    const early = await rejection(d.approve(legal, pull.pullId));
    expect(early).toMatchObject({ code: 'blocked', details: { reasons: ['stage_waiting'], waiting: ['finance'] } });
    const waiting = await d.view(legal, pull.pullId);
    expect(waiting.viewer.can.approve).toBe(false);
    expect(waiting.stages.map(stage => stage.waiting)).toEqual([[], [], ['finance']]);
    await d.approve(finance, pull.pullId);
    expect((await d.view(legal, pull.pullId)).viewer.can.approve).toBe(true);
    await d.approve(legal, pull.pullId);
    const done = await d.view(merger, pull.pullId);
    expect(done.stages.map(stage => stage.approverIds)).toEqual([[reviewer], [finance], [legal]]);
    expect(await d.merge(merger, pull.pullId)).toMatchObject({ pullId: pull.pullId });
  });
});

describe('AC#3、#4 解析：阶段标识、前置与人数', () => {
  const stage = (id: string, after: string[]) => ({ id, name: `阶段 ${id}`, minimum: 1, reviewers: [], after });

  it.each([
    ['引用不存在的阶段', [stage('a', []), stage('b', ['ghost'])], 'policy.stages[1].after[0]', 'b'],
    ['引用自身', [stage('a', []), stage('b', ['a', 'b'])], 'policy.stages[1].after[1]', 'b'],
    ['引用排在后面的阶段', [stage('a', ['b']), stage('b', [])], 'policy.stages[0].after[0]', 'a'],
    ['前置重复', [stage('a', []), stage('b', ['a', 'a'])], 'policy.stages[1].after[1]', 'b'],
    ['阶段标识重复', [stage('a', []), { ...stage('a', []), name: '另一个阶段' }], 'policy.stages[1].id', 'a']
  ])('AC#3 %s：以 invalid 拒绝，写明出问题的阶段', (_name, stages, field, stageId) => {
    expect(parseRejection({ stages, keepApprovals: false })).toMatchObject({
      code: 'invalid',
      details: { problem: 'invalid_request', field, stage: stageId }
    });
  });

  it.each([
    ['只带标识', [{ id: 'a', name: 'A', minimum: 1, reviewers: [] }], 'policy.stages[0].after'],
    ['只带 after', [{ name: 'A', minimum: 1, reviewers: [], after: [] }], 'policy.stages[0].id'],
    [
      '新旧形状混用',
      [
        { id: 'a', name: 'A', minimum: 1, reviewers: [], after: [] },
        { name: 'B', minimum: 1, reviewers: [] }
      ],
      'policy.stages[1].id'
    ],
    ['标识不是 1～128 位的字符串', [{ id: '', name: 'A', minimum: 1, reviewers: [], after: [] }], 'policy.stages[0].id']
  ])('标识与 after 要么都带、要么都不带：%s 以 invalid 拒绝', (_name, stages, field) => {
    expect(parseRejection({ stages, keepApprovals: false }).details).toMatchObject({ field });
  });

  it('旧形状原样解析（指纹因此与之前相同），新形状带上标识与前置', () => {
    expect(parseTeamMergePolicy(twoStages)).toEqual(twoStages);
    expect(Object.keys(parseTeamMergePolicy(twoStages).stages[0])).toEqual(['name', 'minimum', 'reviewers']);
    expect(parseTeamMergePolicy(withLegal)).toEqual(withLegal);
  });

  it('AC#4 所需人数上限 100：100 成功、101 以 invalid 拒绝且规则版本不变；阶段个数上限仍是 20', async () => {
    const d = await desk().open();
    const hundred = { stages: [{ ...business, reviewers: [], minimum: 100 }], keepApprovals: false };
    expect(await d.policy(admin, hundred)).toMatchObject({ policyRevision: 2, protection: 'staged' });
    const tooMany = { stages: [{ ...business, reviewers: [], minimum: 101 }], keepApprovals: false };
    expect((await rejection(d.policy(admin, tooMany))).details).toMatchObject({ field: 'policy.stages[0].minimum' });
    expect(await readTeamWorkbench(d.as(reader))).toMatchObject({ policyRevision: 2 });
    const legacyHundred = { stages: [{ name: 'x', minimum: 100, reviewers: [] }], keepApprovals: false };
    expect(parseTeamMergePolicy(legacyHundred)).toEqual(legacyHundred);
    const stages = Array.from({ length: 21 }, (_, index) => stage(`s${index}`, []));
    expect(parseRejection({ stages, keepApprovals: false }).details).toMatchObject({ field: 'policy.stages' });
  });

  it('AC#3 经引擎：不合法的前置以 invalid 拒绝，规则版本不变', async () => {
    const d = await desk().open();
    const later = { stages: [{ ...business, after: ['finance'] }, financeStage], keepApprovals: false };
    expect(await rejection(d.policy(admin, later))).toMatchObject({
      code: 'invalid',
      details: { field: 'policy.stages[0].after[0]', stage: 'business' }
    });
    expect(await readTeamWorkbench(d.as(reader))).toMatchObject({ policyRevision: 1 });
  });
});

describe('AC#5、#6 指定审核人', () => {
  it('AC#5 指定审核人里有非成员、已停用的成员、没有 review 的成员：以 invalid 拒绝，逐个列出；全是合格成员时成功', async () => {
    const d = await desk().open();
    const policy: TeamMergePolicy = {
      stages: [
        { ...business, reviewers: [reviewer, outsider] },
        { ...financeStage, reviewers: [retired, finance, reader, outsider] }
      ],
      keepApprovals: false
    };
    expect(await rejection(d.policy(admin, policy))).toMatchObject({
      code: 'invalid',
      details: {
        problem: 'invalid_reviewers',
        reviewers: [
          { userId: outsider, problem: 'not_member' },
          { userId: retired, problem: 'not_member' },
          { userId: reader, problem: 'needs_review' }
        ]
      }
    });
    expect(await readTeamWorkbench(d.as(reader))).toMatchObject({ policyRevision: 1 });
    const legacy = { stages: [{ name: 'x', minimum: 1, reviewers: [author] }], keepApprovals: false };
    expect((await rejection(d.policy(admin, legacy))).details).toMatchObject({
      problem: 'invalid_reviewers',
      reviewers: [{ userId: author, problem: 'needs_review' }]
    });
    expect(await d.policy(admin, withLegal)).toMatchObject({ policyRevision: 2 });
  });

  it('AC#6 规则生效之后指定审核人被撤掉 review：他的批准不计数，规则仍然有效，阶段进度显示还缺人', async () => {
    const { desk: d, pull } = await raised(withLegal);
    await d.approve(reviewer, pull.pullId);
    await d.approve(finance, pull.pullId);
    d.database.member('acme', finance, ['read']);
    const view = await d.view(merger, pull.pullId);
    expect(view.stages.map(stage => [stage.id, stage.approverIds, stage.complete, stage.waiting])).toEqual([
      ['business', [reviewer], true, []],
      ['finance', [], false, []],
      ['legal', [], false, ['finance']]
    ]);
    expect(view.blockers).toEqual(['approvals_missing']);
    expect((await rejection(d.approve(finance, pull.pullId))).details).toEqual({ problem: 'needs_review' });
    expect(await readTeamWorkbench(d.as(reader))).toMatchObject({ policy: withLegal, policyRevision: 2 });
  });
});

describe('AC#7、#8 旧规则兼容与保留已有批准', () => {
  it('AC#7 旧形状的规则原样存、原样作为命令结果交回；读工作台时带上推导出的标识与前置（每个阶段等前一个）', async () => {
    const d = await desk().open();
    const key = 'acme|prices';
    expect(d.database.state.workbenches[key].policy).toEqual({
      stages: [{ name: 'review', minimum: 1, reviewers: [] }],
      keepApprovals: false
    });
    expect((await readTeamWorkbench(d.as(reader)))?.policy).toEqual({
      stages: [{ id: 'review', name: 'review', minimum: 1, reviewers: [], after: [] }],
      keepApprovals: false
    });
    expect((await d.policy(admin, twoStages)).policy).toEqual(twoStages);
    expect(d.database.state.workbenches[key].policy).toEqual(twoStages);
    const read = await readTeamWorkbench(d.as(reader));
    expect(read).toMatchObject({ policyRevision: 2, protection: 'staged' });
    expect(read?.policy.stages).toEqual([
      { id: 'business', name: 'business', minimum: 1, reviewers: [reviewer, admin], after: [] },
      { id: 'finance', name: 'finance', minimum: 1, reviewers: [finance], after: ['business'] }
    ]);
  });

  it('AC#7 旧形状的规则走一遍 US-322 AC#9：财务要等业务，阶段进度带推导出的标识与前置', async () => {
    const { desk: d, pull } = await raised(twoStages);
    expect(await rejection(d.approve(finance, pull.pullId))).toMatchObject({
      code: 'blocked',
      details: { reasons: ['stage_waiting'], waiting: ['business'] }
    });
    const before = await d.view(merger, pull.pullId);
    expect(before.stages).toEqual([
      { id: 'business', name: 'business', minimum: 1, after: [], approverIds: [], complete: false, waiting: [] },
      {
        id: 'finance',
        name: 'finance',
        minimum: 1,
        after: ['business'],
        approverIds: [],
        complete: false,
        waiting: ['business']
      }
    ]);
    await d.approve(reviewer, pull.pullId);
    await d.approve(finance, pull.pullId);
    expect((await d.view(merger, pull.pullId)).stages.map(stage => stage.complete)).toEqual([true, true]);
  });

  it('AC#8 保留已有批准 + 并行阶段：主干无冲突前进后重新生成的候选沿用批准，各阶段的归属照旧；规则版本变了不沿用', async () => {
    const kept: TeamMergePolicy = { ...parallel, keepApprovals: true };
    const { desk: d, pull } = await raised(kept);
    await d.approve(finance, pull.pullId);
    await d.approve(reviewer, pull.pullId);
    await d.land(admin, 'other', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 5 })]);
    expect((await d.view(merger, pull.pullId)).blockers).toEqual(['stale']);
    const carried = await d.candidate(author, pull.pullId);
    expect(carried.approvalBase).not.toBe(carried.candidateId);
    const view = await d.view(merger, pull.pullId);
    expect(view.stages.map(stage => [stage.id, stage.approverIds])).toEqual([
      ['business', [reviewer]],
      ['finance', [finance]]
    ]);
    expect(view.blockers).toEqual([]);
    await d.policy(admin, kept);
    const fresh = await d.candidate(author, pull.pullId);
    expect(fresh.approvalBase).toBe(fresh.candidateId);
    expect((await d.view(merger, pull.pullId)).stages.map(stage => stage.approverIds)).toEqual([[], []]);
  });
});

describe('设规则读指定审核人的成员行', () => {
  it('只在有指定审核人时读成员（团队行之后，按用户标识排序锁成员行），不另读别的', async () => {
    const d = await desk().open();
    const lastLocks = () => d.database.lockLog.at(-1);
    await d.policy(admin, { stages: [{ ...business, reviewers: [] }], keepApprovals: false });
    expect(lastLocks()).toEqual([
      { lock: 'team', key: 'acme' },
      { lock: 'member', key: admin }
    ]);
    await d.policy(admin, parallel);
    expect(lastLocks()).toEqual([
      { lock: 'team', key: 'acme' },
      { lock: 'member', key: admin },
      { lock: 'member', key: reviewer },
      { lock: 'member', key: finance }
    ]);
  });
});

describe('应用的默认合并规则在建处理函数时校验', () => {
  const ok = { id: 'a', name: '阶段 a', minimum: 1, reviewers: [], after: [] };

  it.each([
    [
      '前置引用排在后面的阶段',
      [
        { ...ok, after: ['b'] },
        { ...ok, id: 'b', name: '阶段 b' }
      ],
      'policy.stages[0].after[0]'
    ],
    ['人数超过 100', [{ ...ok, minimum: 101 }], 'policy.stages[0].minimum']
  ])('%s：建 teamCommitHandler 与内存命令入口时就以 invalid 抛出', (_name, stages, field) => {
    const defaultPolicy = { stages, keepApprovals: false } as unknown as TeamMergePolicy;
    const expected = { code: 'invalid', details: expect.objectContaining({ problem: 'invalid_request', field }) };
    expect(() =>
      teamCommitHandler({
        database: new MemoryTeamDatabase(),
        verifier: { verify: () => Promise.resolve({ sub: author }) },
        origins: [],
        defaultPolicy
      })
    ).toThrow(TeamCommitError);
    expect(() => memoryTeamServer({ defaultPolicy })).toThrow(expect.objectContaining(expected));
  });

  it('合规的默认规则照常建出处理函数，旧形状的规则不改写', () => {
    expect(() => memoryTeamServer({ defaultPolicy: twoStages })).not.toThrow();
    expect(() => memoryTeamServer({ defaultPolicy: parallel })).not.toThrow();
  });
});
