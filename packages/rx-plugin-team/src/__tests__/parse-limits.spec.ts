/**
 * ADMIN-US-290 阶段 C 的平台后续 P4（Admin D-44，US-322 与 US-337 的后续）：放宽解析上限，与 Admin 现行的上限一致——PR 标题、审核
 * 与撤销的理由（批准并合并的理由同审核）、审批阶段名都至多 10000 个字符；带标识的审批阶段之间允许同名（阶段按标识区分），不带标识的
 * 旧形状阶段仍要求名字不重复（它们的标识就是名字）。平台的规则只放宽、不收紧。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import { readTeamWorkbench } from '../server/pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamMergePolicy,
  parseTeamPullCreateCommand,
  parseTeamPullEditCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { author, finance, merger, PriceDesk, priceUnit, reader, reviewer } from './pull-fixtures.js';

function parseRejection(parse: () => unknown): TeamCommitError {
  try {
    parse();
  } catch (error) {
    expect(error).toBeInstanceOf(TeamCommitError);
    return error as TeamCommitError;
  }
  throw new Error('应当被拒');
}

const longest = 'x'.repeat(10_000);
const tooLong = 'x'.repeat(10_001);
const create = { operationId: 'op-c', sourceRef: 'tasks/a', title: '调价' };
const submit = { ...create, expectedSourceHead: 'a-1' };
const changes = { operationId: 'op-r', verdict: 'request_changes', expectedRevision: 0 };
const dismissal = { operationId: 'op-d', verdict: 'dismiss', reviewerId: 'someone', expectedRevision: 1 };
const approveMerge = {
  operationId: 'op-am',
  candidateId: 'c-1',
  expectedRevision: 0,
  expectedSourceHead: 'a-1',
  expectedTargetHead: 'root'
};
const stage = (name: string, extra: object = {}) => ({ name, minimum: 1, reviewers: [], ...extra });

describe('P4 标题至多 10000 个字符', () => {
  it('建 PR、一步送审与改标题：10000 个字符照收，10001 个字符以 invalid 拒绝（field: title）', () => {
    expect(parseTeamPullCreateCommand({ ...create, title: longest }).title).toBe(longest);
    expect(parseTeamSubmitCommand({ ...submit, title: longest }).title).toBe(longest);
    expect(parseTeamPullEditCommand({ operationId: 'op-e', expectedRevision: 1, title: longest }).title).toBe(longest);
    for (const parse of [
      () => parseTeamPullCreateCommand({ ...create, title: tooLong }),
      () => parseTeamSubmitCommand({ ...submit, title: tooLong }),
      () => parseTeamPullEditCommand({ operationId: 'op-e', expectedRevision: 1, title: tooLong })
    ])
      expect(parseRejection(parse).details).toMatchObject({ problem: 'invalid_request', field: 'title' });
  });

  it('空白标题照旧被拒', () => {
    expect(parseRejection(() => parseTeamPullCreateCommand({ ...create, title: '  ' })).details).toMatchObject({
      field: 'title'
    });
  });
});

describe('P4 审核、撤销与批准并合并的理由至多 10000 个字符', () => {
  it('10000 个字符照收，10001 个字符以 invalid 拒绝（field: reason）', () => {
    expect(parseTeamReviewCommand({ ...changes, reason: longest }).reason).toBe(longest);
    expect(parseTeamReviewCommand({ ...dismissal, reason: longest }).reason).toBe(longest);
    expect(parseTeamApproveMergeCommand({ ...approveMerge, reason: longest }).reason).toBe(longest);
    for (const parse of [
      () => parseTeamReviewCommand({ ...changes, reason: tooLong }),
      () => parseTeamReviewCommand({ ...dismissal, reason: tooLong }),
      () => parseTeamApproveMergeCommand({ ...approveMerge, reason: tooLong })
    ])
      expect(parseRejection(parse).details).toMatchObject({ problem: 'invalid_request', field: 'reason' });
  });
});

describe('P4 审批阶段名', () => {
  it('至多 10000 个字符：10000 照收，10001 以 invalid 拒绝（field 指到这个阶段的名字）', () => {
    expect(parseTeamMergePolicy({ stages: [stage(longest)], keepApprovals: false }).stages[0]?.name).toBe(longest);
    const refused = parseRejection(() => parseTeamMergePolicy({ stages: [stage(tooLong)], keepApprovals: false }));
    expect(refused.details).toMatchObject({ field: 'policy.stages[0].name' });
  });

  it('带标识的阶段之间允许同名；不带标识的旧形状阶段同名照旧以 invalid 拒绝（field: policy.stages）', () => {
    const withIds = {
      stages: [stage('审核', { id: 'a', after: [] }), stage('审核', { id: 'b', after: ['a'] })],
      keepApprovals: false
    };
    expect(parseTeamMergePolicy(withIds)).toEqual(withIds);
    const legacy = { stages: [stage('审核'), stage('审核')], keepApprovals: false };
    expect(parseRejection(() => parseTeamMergePolicy(legacy)).details).toMatchObject({ field: 'policy.stages' });
    const duplicateIds = {
      stages: [stage('甲', { id: 'a', after: [] }), stage('乙', { id: 'a', after: [] })],
      keepApprovals: false
    };
    expect(parseRejection(() => parseTeamMergePolicy(duplicateIds)).details).toMatchObject({
      field: 'policy.stages[1].id',
      stage: 'a'
    });
  });

  it('经引擎：两个同名、带标识的阶段按标识各自计数，先后批准之后合并成功；10000 个字符的标题照常合并', async () => {
    const policy: TeamMergePolicy = {
      stages: [
        { id: 'business', name: '审核', minimum: 1, reviewers: [reviewer], after: [] },
        { id: 'finance', name: '审核', minimum: 1, reviewers: [finance], after: ['business'] }
      ],
      keepApprovals: false
    };
    const desk = await new PriceDesk().open(policy);
    expect(await readTeamWorkbench(desk.as(reader))).toMatchObject({ policy, protection: 'staged' });
    await desk.task(author, 't', [priceUnit('insert', 'p1', { sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t', { title: longest });
    expect(pull.title).toBe(longest);
    await desk.candidate(author, pull.pullId);
    await desk.approve(reviewer, pull.pullId);
    const waiting = await desk.view(merger, pull.pullId);
    expect(waiting.stages.map(item => [item.id, item.name, item.complete])).toEqual([
      ['business', '审核', true],
      ['finance', '审核', false]
    ]);
    await desk.approve(finance, pull.pullId);
    const merged = await desk.merge(merger, pull.pullId);
    expect(desk.database.commit(desk.partition, merged.mergeCommitId)?.record.message).toBe(`合并数据 PR：${longest}`);
  });
});
