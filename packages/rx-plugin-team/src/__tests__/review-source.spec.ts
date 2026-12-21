/**
 * 审核带预期的来源头（Admin ADMIN-US-290 阶段 E2 的平台后续 P9，Admin D-51 第 1 项）：批准与要求修改可带 `expectedSourceHead`，带了就核对
 * 来源此刻的头，对不上以 `stale`（`source_moved`，`details.source` 是此刻的头）拒绝、什么都不写——「审核的就是用户看到的那个版本」；
 * 不带时与之前相同。
 */
import { TeamCommitError } from '../commit-protocol.js';
import { reviewTeamPull } from '../server/pull-engine.js';
import { parseTeamReviewCommand } from '../server/pull-parse.js';
import { admin, author, PriceDesk, priceUnit, reviewer } from './pull-fixtures.js';

async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

let operations = 0;
const review = (desk: PriceDesk, userId: string, pullId: string, body: Record<string, unknown>) =>
  reviewTeamPull(desk.as(userId), pullId, parseTeamReviewCommand({ operationId: `src-${++operations}`, ...body }));

describe('审核带预期的来源头（P9）', () => {
  it('对不上以 stale（source_moved）拒绝、什么都不写；对得上与不带时照常', async () => {
    const desk = await new PriceDesk().open();
    const head = await desk.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    const candidate = await desk.candidate(author, pull.pullId);
    const before = await desk.view(admin, pull.pullId);
    const stale = await rejection(
      review(desk, reviewer, pull.pullId, {
        verdict: 'approve',
        candidateId: candidate.candidateId,
        expectedRevision: 0,
        expectedSourceHead: 'not-the-head'
      })
    );
    expect(stale).toMatchObject({ code: 'stale', details: { problem: 'source_moved', source: head } });
    expect(await desk.view(admin, pull.pullId)).toEqual(before);
    const approved = await review(desk, reviewer, pull.pullId, {
      verdict: 'approve',
      candidateId: candidate.candidateId,
      expectedRevision: 0,
      expectedSourceHead: head
    });
    expect(approved).toMatchObject({ verdict: 'approve' });
    expect(() =>
      parseTeamReviewCommand({
        operationId: 'x',
        verdict: 'approve',
        candidateId: 'c',
        expectedRevision: 0,
        expectedSourceHead: ''
      })
    ).toThrow(TeamCommitError);
  });
});
