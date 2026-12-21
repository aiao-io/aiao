/**
 * 旧候选的结果增量读得回来：「字段不存在」与「字段为 null」不算两种内容（ADMIN-US-290 阶段 E2，D-45；Admin 随机历史 seed 3、11、27 复现）。
 * 补丁里「不存在」写成 `null`，撤回合并提交得到「存在、为 null」而不是原来的「不存在」：任务给一个本来没有的字段写 `null` 时，生成候选算出
 * 一条「不存在 → null」的修改，合并之后按候选绑定的历史重算，主干撤回成「null」、这条修改没了，摘要指纹对不上，旧候选整条被拒
 * （`candidate_inconsistent`）。现在判定改动与计摘要指纹都不分两者，生成与重算得到同一份增量与指纹；三方合并的冲突与记录内容照旧原样。
 */
import { describe, expect, it } from 'vitest';
import type { TeamMergePolicy } from '../pull-protocol.js';
import { submitTeamPull } from '../server/pull-engine.js';
import { parseTeamSubmitCommand } from '../server/pull-parse.js';
import { readTeamCandidate } from '../server/read-engine.js';
import { author, merger, PriceDesk, priceUnit, reader, reviewer } from './pull-fixtures.js';

const oneStage: TeamMergePolicy = { stages: [{ name: 'business', minimum: 1, reviewers: [] }], keepApprovals: false };

let operations = 0;
const operation = () => `candidate-missing-field-${++operations}`;

/** 一条任务分支一步送审、批准并合并，交回送审生成的候选与它的 PR。 */
async function land(desk: PriceDesk, name: string, ...commits: Parameters<PriceDesk['task']>[2][]) {
  const head = await desk.task(author, name, ...commits);
  const body = { operationId: operation(), sourceRef: `tasks/${name}`, title: name, expectedSourceHead: head };
  const submitted = await submitTeamPull(desk.as(author), parseTeamSubmitCommand(body));
  await desk.approve(reviewer, submitted.pull.pullId);
  await desk.merge(merger, submitted.pull.pullId);
  return submitted;
}

/** 候选的改动：位置、种类与合并之后的字段。 */
const changesOf = (page: Awaited<ReturnType<typeof readTeamCandidate>>) =>
  page.changes.map(change => [change.entityId, change.operation, change.after]);

describe('候选的增量不分「不存在」与「为 null」', () => {
  it.each(['merge', 'squash'] as const)(
    '任务给不存在的字段写 null：这一处不算改动；合并之后旧候选照样读得回来，与生成时相同（%s）',
    async mergeMethod => {
      const desk = await new PriceDesk().open({ ...oneStage, mergeMethod });
      await land(desk, 'seed', [priceUnit('insert', 'p1', { sku: 'A', amount: 1 })]);
      const clearing = await land(
        desk,
        'clear',
        [priceUnit('update', 'p1', { currency: null }, {})],
        [priceUnit('insert', 'p2', { sku: 'B', amount: 2 })]
      );
      const { pullId } = clearing.pull;
      const { candidateId } = clearing.candidate;
      const reread = await readTeamCandidate(desk.as(reader), pullId, candidateId);
      expect(changesOf(reread)).toEqual([['p2', 'insert', { sku: 'B', amount: 2 }]]);
      expect(reread.candidate.summary).toEqual({ inserted: 1, updated: 0, deleted: 0 });
      // 合并之后再重算一次也一样（候选不可变）
      expect(await readTeamCandidate(desk.as(reader), pullId, candidateId)).toEqual(reread);
    }
  );

  it('清掉原有的取值（写 null）仍是一处修改；合并之后撤回的内容与生成时一致，旧候选读得回来', async () => {
    const desk = await new PriceDesk().open({ ...oneStage, mergeMethod: 'squash' });
    await land(desk, 'seed', [priceUnit('insert', 'p1', { sku: 'A', amount: 1, currency: 'CNY' })]);
    const clearing = await land(desk, 'clear', [priceUnit('update', 'p1', { currency: null }, { currency: 'CNY' })]);
    const reread = await readTeamCandidate(desk.as(reader), clearing.pull.pullId, clearing.candidate.candidateId);
    expect(changesOf(reread)).toEqual([['p1', 'update', { sku: 'A', amount: 1, currency: null }]]);
    // 之后别的合并改到同一条记录，旧候选依然读得回来
    await land(desk, 'later', [priceUnit('update', 'p1', { amount: 3 }, { amount: 1 })]);
    expect(await readTeamCandidate(desk.as(reader), clearing.pull.pullId, clearing.candidate.candidateId)).toEqual(
      reread
    );
  });
});
