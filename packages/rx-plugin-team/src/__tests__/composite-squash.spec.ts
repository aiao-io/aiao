/**
 * US-336 × US-338：压缩合并的工作台上，组合命令走的是同一个合并步骤与建 PR 步骤。一键合并、自动合并与批准并合并写单父的
 * `normal` 版本、回执带 `squash`、审计带 `mergeMethod: 'squash'` 与各自的 `trigger`；一步送审与一键合并对已被压缩合并的来源
 * 以 `source_merged` 拒绝。经内存存储走解析与领域引擎（与命令入口同一组函数）。
 */
import { TeamCommitError } from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import { teamReviewRevision } from '../pull-rules.js';
import { approveAndMergeTeamPull, mergeTeamBranch, setTeamAutoMerge, submitTeamPull } from '../server/pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { admin, author, finance, merger, PriceDesk, priceUnit, reviewer, twoStages } from './pull-fixtures.js';

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

/** 直接合并档、压缩合并。 */
const directSquash: TeamMergePolicy = { stages: [], keepApprovals: false, mergeMethod: 'squash' };

/** 两个审批阶段、压缩合并。 */
const stagedSquash: TeamMergePolicy = { ...twoStages, mergeMethod: 'squash' };

/** 一个阶段一人批准、压缩合并。 */
const singleSquash: TeamMergePolicy = {
  stages: [{ name: 'review', minimum: 1, reviewers: [] }],
  keepApprovals: false,
  mergeMethod: 'squash'
};

let operations = 0;
const operation = () => `composite-squash-${++operations}`;

/** 一步送审与一键合并共用的请求体。 */
const raiseBody = (sourceRef: string, head: string) =>
  parseTeamSubmitCommand({ operationId: operation(), sourceRef, title: sourceRef, expectedSourceHead: head });

/** 作者开一条新增价格的任务分支，建 PR 并生成候选。 */
async function raised(desk: PriceDesk, name: string) {
  await desk.task(author, name, [priceUnit('insert', `${name}-p`, { id: `${name}-p`, sku: name, amount: 1 })]);
  const pull = await desk.create(author, `tasks/${name}`);
  const candidate = await desk.candidate(author, pull.pullId);
  return { pull, candidate };
}

describe('压缩合并的工作台上的组合命令', () => {
  it('一键合并写单父的 normal 版本、回执带 squash；之后对同一来源一步送审与一键合并都以 source_merged 拒绝', async () => {
    const desk = await new PriceDesk().open(directSquash);
    const head = await desk.task(merger, 'quick', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const trunk = desk.trunk();
    const landed = await mergeTeamBranch(desk.as(merger), raiseBody('tasks/quick', head));
    const { mergeCommitId } = landed.merge;
    expect(landed.merge.squash).toEqual({
      commitId: mergeCommitId,
      pullId: landed.pull.pullId,
      candidateId: landed.candidate.candidateId,
      sourceRef: 'tasks/quick',
      sourceHead: head
    });
    expect(desk.trunk()).toBe(mergeCommitId);
    expect(desk.database.commit(desk.partition, mergeCommitId).record).toMatchObject({
      kind: 'normal',
      parentIds: [trunk],
      authorId: merger
    });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      kind: 'merge',
      details: { mergeMethod: 'squash', trigger: 'merge_branch' }
    });

    const before = structuredClone(desk.database.state);
    const merged = { code: 'state', details: { problem: 'source_merged', pullId: landed.pull.pullId } };
    expect(await rejection(submitTeamPull(desk.as(merger), raiseBody('tasks/quick', head)))).toMatchObject(merged);
    expect(await rejection(mergeTeamBranch(desk.as(merger), raiseBody('tasks/quick', head)))).toMatchObject(merged);
    expect(desk.database.state).toEqual(before);
  });

  it('自动合并以开启者的身份写单父版本；批准并合并同样压缩，审计各带自己的 trigger', async () => {
    const desk = await new PriceDesk().open(stagedSquash);
    const auto = await raised(desk, 'auto');
    const { pull } = await desk.view(admin, auto.pull.pullId);
    const enable = { operationId: operation(), enabled: true, expectedRevision: pull.revision };
    await setTeamAutoMerge(desk.as(merger), pull.pullId, parseTeamAutoMergeCommand(enable));
    await desk.approve(reviewer, pull.pullId);
    const trunk = desk.trunk();
    const last = await desk.approve(finance, pull.pullId);
    const autoCommitId = last.autoMerged?.mergeCommitId ?? '';
    expect(last.autoMerged?.squash).toMatchObject({
      commitId: autoCommitId,
      pullId: pull.pullId,
      sourceRef: 'tasks/auto'
    });
    expect(desk.database.commit(desk.partition, autoCommitId).record).toMatchObject({
      kind: 'normal',
      parentIds: [trunk],
      authorId: merger
    });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      details: { mergeMethod: 'squash', trigger: 'auto_merge', triggeredBy: finance }
    });

    // 批准并合并：改成一个阶段一人批准（仍是压缩合并），持有 merge 的管理员的批准就凑齐
    await desk.policy(admin, singleSquash);
    const manual = await raised(desk, 'manual');
    const view = await desk.view(admin, manual.pull.pullId);
    const body = {
      operationId: operation(),
      candidateId: manual.candidate.candidateId,
      expectedRevision: teamReviewRevision(view.reviews, admin),
      expectedSourceHead: manual.candidate.source,
      expectedTargetHead: manual.candidate.target
    };
    const result = await approveAndMergeTeamPull(
      desk.as(admin),
      manual.pull.pullId,
      parseTeamApproveMergeCommand(body)
    );
    expect(result.merge.squash).toMatchObject({ commitId: result.merge.mergeCommitId, sourceRef: 'tasks/manual' });
    expect(desk.database.commit(desk.partition, result.merge.mergeCommitId).record).toMatchObject({
      kind: 'normal',
      parentIds: [autoCommitId]
    });
    expect(desk.database.audit(desk.partition).at(-1)).toMatchObject({
      details: { mergeMethod: 'squash', trigger: 'approve_merge' }
    });
  });
});
