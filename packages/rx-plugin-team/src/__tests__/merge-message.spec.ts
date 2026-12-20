/**
 * ADMIN-US-290 阶段 C 的平台后续 P3（US-334 的后续）：扩展的 `mergeMessage(pull)` 决定合并提交的说明——合并、一键合并、批准并合并与
 * 自动合并都经同一个合并步骤，双父合并与压缩合并都用它；同步、纯函数，交回的不是 1～10000 个字符的非空白文本（或含 NUL、或抛错）
 * 即 {@link TeamExtensionFault}（`mergeMessage`），整笔回滚。不装这个钩子时说明照旧是 `合并数据 PR：<标题>`。命令入口上的 500 见
 * `extension-handler.spec.ts`。
 */
import type { TeamMergePolicy } from '../pull-protocol.js';
import { teamReviewRevision } from '../pull-rules.js';
import { TeamExtensionFault, type TeamServerExtension } from '../server/extension.js';
import { approveAndMergeTeamPull, mergeTeamBranch, setTeamAutoMerge, submitTeamPull } from '../server/pull-engine.js';
import {
  parseTeamApproveMergeCommand,
  parseTeamAutoMergeCommand,
  parseTeamSubmitCommand
} from '../server/pull-parse.js';
import { author, merger, PriceDesk, prices, priceUnit, reviewer } from './pull-fixtures.js';

let operations = 0;
const operation = () => `merge-message-${++operations}`;

/** Admin 的写法：`Merge <标题>`。 */
const adminMessage: TeamServerExtension = { mergeMessage: pull => `Merge ${pull.title}` };

const oneStage: TeamMergePolicy = { stages: [{ name: 'business', minimum: 1, reviewers: [] }], keepApprovals: false };
const direct: TeamMergePolicy = { stages: [], keepApprovals: false };

/** 合并提交的说明。 */
const messageOf = (desk: PriceDesk, commitId: string | null) =>
  desk.database.commit(prices, commitId ?? '')?.record.message;

/** 接住一次失败，交出错误。 */
async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => {
      throw new Error('应当失败');
    },
    (error: unknown) => error
  );
}

/** 开工作台、推一条任务分支、一步送审，交回 PR。 */
async function submitted(desk: PriceDesk, name: string, title = `调价 ${name}`) {
  const head = await desk.task(author, name, [priceUnit('insert', `p-${name}`, { sku: name, amount: 1 })]);
  const body = { operationId: operation(), sourceRef: `tasks/${name}`, title, expectedSourceHead: head };
  return (await submitTeamPull(desk.as(author), parseTeamSubmitCommand(body))).pull;
}

describe('P3 mergeMessage：合并提交的说明', () => {
  it('不装钩子：照旧是「合并数据 PR：<标题>」', async () => {
    const desk = await new PriceDesk().open(oneStage);
    const pull = await submitted(desk, 'plain', '老写法');
    await desk.approve(reviewer, pull.pullId);
    const merged = await desk.merge(merger, pull.pullId);
    expect(messageOf(desk, merged.mergeCommitId)).toBe('合并数据 PR：老写法');
  });

  it('合并（双父与压缩合并）都用钩子给的说明', async () => {
    for (const mergeMethod of ['merge', 'squash'] as const) {
      const desk = await new PriceDesk(prices, undefined, adminMessage).open({ ...oneStage, mergeMethod });
      const pull = await submitted(desk, mergeMethod);
      await desk.approve(reviewer, pull.pullId);
      const merged = await desk.merge(merger, pull.pullId);
      expect(messageOf(desk, merged.mergeCommitId)).toBe(`Merge 调价 ${mergeMethod}`);
      expect(desk.database.commit(prices, merged.mergeCommitId)?.record.parentIds).toHaveLength(
        mergeMethod === 'merge' ? 2 : 1
      );
    }
  });

  it('一键合并、批准并合并与自动合并也用钩子给的说明', async () => {
    const quick = await new PriceDesk(prices, undefined, adminMessage).open(direct);
    const head = await quick.task(merger, 'quick', [priceUnit('insert', 'q', { sku: 'q', amount: 1 })]);
    const body = { operationId: operation(), sourceRef: 'tasks/quick', title: '一键', expectedSourceHead: head };
    const landed = await mergeTeamBranch(quick.as(merger), parseTeamSubmitCommand(body));
    expect(messageOf(quick, landed.merge.mergeCommitId)).toBe('Merge 一键');

    const desk = await new PriceDesk(prices, undefined, adminMessage).open(oneStage);
    const approving = await submitted(desk, 'approve', '批准并合并');
    const view = await desk.view(merger, approving.pullId);
    const approval = parseTeamApproveMergeCommand({
      operationId: operation(),
      candidateId: view.candidate?.candidateId ?? '',
      expectedRevision: teamReviewRevision(view.reviews, merger),
      expectedSourceHead: view.candidate?.source ?? '',
      expectedTargetHead: view.candidate?.target ?? ''
    });
    const approved = await approveAndMergeTeamPull(desk.as(merger), approving.pullId, approval);
    expect(messageOf(desk, approved.merge.mergeCommitId)).toBe('Merge 批准并合并');

    const auto = await submitted(desk, 'auto', '自动合并');
    const toggle = { operationId: operation(), enabled: true, expectedRevision: auto.revision };
    await setTeamAutoMerge(desk.as(merger), auto.pullId, parseTeamAutoMergeCommand(toggle));
    const reviewed = await desk.approve(reviewer, auto.pullId);
    expect(reviewed.autoMerged?.mergeCommitId).toBeDefined();
    expect(messageOf(desk, reviewed.autoMerged?.mergeCommitId ?? null)).toBe('Merge 自动合并');
  });

  it('钩子拿到的是合并之前的 PR；10000 个字符的说明照收', async () => {
    const seen: string[] = [];
    const desk = await new PriceDesk(prices, undefined, {
      mergeMessage: pull => {
        seen.push(`${pull.pullId}:${pull.state}`);
        return 'x'.repeat(10_000);
      }
    }).open(oneStage);
    const pull = await submitted(desk, 'long');
    await desk.approve(reviewer, pull.pullId);
    const merged = await desk.merge(merger, pull.pullId);
    expect(messageOf(desk, merged.mergeCommitId)).toHaveLength(10_000);
    expect(seen).toEqual([`${pull.pullId}:open`]);
  });

  it.each([[''], ['   '], ['x'.repeat(10_001)], ['a\u0000b'], [7], [undefined]])(
    '交回不合规的说明（%j）：TeamExtensionFault（mergeMessage），整笔回滚',
    async bad => {
      const extension = { mergeMessage: () => bad } as unknown as TeamServerExtension;
      const desk = await new PriceDesk(prices, undefined, extension).open(oneStage);
      const pull = await submitted(desk, 'bad');
      await desk.approve(reviewer, pull.pullId);
      const before = structuredClone(desk.database.state);
      const fault = await failureOf(desk.merge(merger, pull.pullId));
      expect(fault).toBeInstanceOf(TeamExtensionFault);
      expect((fault as TeamExtensionFault).hook).toBe('mergeMessage');
      expect(desk.database.state).toEqual(before);
    }
  );

  it('钩子抛错：TeamExtensionFault（mergeMessage），cause 是原错误，整笔回滚', async () => {
    const thrown = new Error('说明写不出来');
    const desk = await new PriceDesk(prices, undefined, {
      mergeMessage: () => {
        throw thrown;
      }
    }).open(oneStage);
    const pull = await submitted(desk, 'throw');
    await desk.approve(reviewer, pull.pullId);
    const before = structuredClone(desk.database.state);
    const fault = await failureOf(desk.merge(merger, pull.pullId));
    expect(fault).toBeInstanceOf(TeamExtensionFault);
    expect((fault as TeamExtensionFault).cause).toBe(thrown);
    expect(desk.database.state).toEqual(before);
  });
});
