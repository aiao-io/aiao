/**
 * Admin ADMIN-US-290 阶段 E2 的平台后续 P11（D-52 第 1 项）：审核收件箱的扩展钩子 `reviewInbox`。服务端是真的引擎，存储在内存里
 * （`MemoryTeamDatabase`）：钩子拿到调用者与全部打开着的 PR（连同平台的推导），自己决定谁在收件箱里；不装钩子的行为见 `read-queries.spec.ts`。
 */
import { describe, expect, it } from 'vitest';
import type { TeamCommitPartition } from '../commit-protocol.js';
import type { TeamMergePolicy, TeamPull } from '../pull-protocol.js';
import { TeamExtensionFault, type TeamReviewInboxEntry, type TeamServerExtension } from '../server/extension.js';
import type { TeamPullContext } from '../server/pull-engine.js';
import { pageTeamPulls, readTeamReviewInbox } from '../server/read-engine.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { deskMemory, deskRules, type DeskState, type DeskTx } from './extension-fixtures.js';
import { author, merger, now, PriceDesk, priceUnit, reader, reviewer } from './pull-fixtures.js';

/** 一个阶段、谁都能审。 */
const open: TeamMergePolicy = {
  stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
  keepApprovals: false
};

/** 每条命令的时刻往前走一秒（PR 的更新时间因此各不相同）的价目表工作台。 */
class InboxDesk extends PriceDesk<DeskTx, DeskState> {
  latest = now;

  constructor(extension: TeamServerExtension<DeskTx>, partition?: TeamCommitPartition) {
    super(partition, new MemoryTeamDatabase<DeskTx, DeskState>({ extension: deskMemory }), extension);
  }

  override as(userId: string): TeamPullContext<DeskTx> {
    this.latest += 1000;
    return { ...super.as(userId), now: this.latest };
  }

  /** 作者开一条分支、建 PR（带登记号）、生成候选。 */
  async raise(name: string, who = author): Promise<string> {
    await this.task(who, name, [priceUnit('insert', name, { id: name, sku: name.toUpperCase(), amount: 1 })]);
    const pull = await this.create(who, `tasks/${name}`, { title: name, meta: { ticket: 'T-1' } });
    await this.candidate(who, pull.pullId);
    return pull.pullId;
  }
}

/** 装了钩子的工作台：钩子先把每个 PR 都推导一遍，再按 `decide` 给收件箱，每次调用都记下来。 */
async function deskWith(
  decide: (entries: readonly TeamReviewInboxEntry[], userId: string, app: DeskTx) => readonly string[] | unknown
) {
  const calls: { userId: string; entries: readonly TeamReviewInboxEntry[]; app: DeskTx; workbenchTrunk: string }[] = [];
  const extension: TeamServerExtension<DeskTx> = {
    ...deskRules(),
    reviewInbox: async (context, pulls, inspect) => {
      const entries: TeamReviewInboxEntry[] = [];
      for (const pull of pulls) entries.push(await inspect(pull));
      calls.push({ userId: context.caller.userId, entries, app: context.app, workbenchTrunk: context.workbench.trunk });
      return decide(entries, context.userId, context.app) as readonly string[];
    }
  };
  const desk = new InboxDesk(extension);
  await desk.open(open);
  return { desk, calls };
}

describe('P11 审核收件箱钩子 reviewInbox', () => {
  it('钩子拿到调用者与全部打开着的 PR（关闭的不给），按需求取平台的推导（PR、候选、是否当前、审核、聚合、回避名单、是否已批准）与调用者的入口）；结果按平台列表的顺序，不按钩子交回的顺序', async () => {
    const { desk, calls } = await deskWith(entries => entries.map(entry => entry.pull.pullId).reverse());
    const first = await desk.raise('first');
    const second = await desk.raise('second');
    const closed = await desk.raise('closed');
    await desk.setState(author, closed, 'closed');
    await desk.approve(merger, second);

    const inbox = await readTeamReviewInbox(desk.as(reviewer));

    const listed = (await pageTeamPulls(desk.as(reviewer), { state: 'open' })).items.map(item => item.pull.pullId);
    expect(listed).toEqual([second, first]);
    expect(inbox.map(item => item.pull.pullId)).toEqual(listed);
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.userId).toBe(reviewer);
    expect(call.workbenchTrunk).toBe('main');
    expect(call.entries.map(entry => entry.pull.pullId).sort()).toEqual([first, second].sort());
    const entry = call.entries.find(item => item.pull.pullId === second)!;
    const view = await desk.view(reviewer, second);
    expect(entry.pull).toEqual(view.pull);
    expect(entry.status.candidate?.candidateId).toBe(view.pull.candidateId);
    expect(entry.status.current).toBe(true);
    expect(entry.status.reviews.map(review => review.reviewerId)).toEqual([merger]);
    expect(entry.status.aggregate.approved).toBe(true);
    expect(entry.status.blockers).toEqual(view.blockers);
    expect(entry.excluded).toContain(author);
    expect(entry.approved).toBe(false);
    expect(entry.can).toEqual(view.viewer.can);
    // 钩子留下的入口与读 PR 相同
    expect(inbox[0]).toEqual({ pull: view.pull, can: view.viewer.can });
  });

  it('钩子的结果不受平台的「能批准」约束：主干前进之后过期的预览照样留着（入口里 approve 为假）；没有 review 的成员也由钩子裁决', async () => {
    const { desk } = await deskWith(entries => entries.map(entry => entry.pull.pullId));
    const stale = await desk.raise('stale');
    const fresh = await desk.raise('fresh');
    // 另一条分支合并，主干前进：stale 与 fresh 的预览都过期
    await desk.task(author, 'rival', [priceUnit('insert', 'rival', { id: 'rival', sku: 'RIVAL', amount: 1 })]);
    const rival = (await desk.create(author, 'tasks/rival', { meta: { ticket: 'T-1' } })).pullId;
    await desk.candidate(author, rival);
    await desk.approve(reviewer, rival);
    await desk.merge(merger, rival);

    const inbox = await readTeamReviewInbox(desk.as(reviewer));

    expect(inbox.map(item => item.pull.pullId).sort()).toEqual([fresh, stale].sort());
    expect(inbox.every(item => !item.can.approve)).toBe(true);
    // 作者只有 read 与 edit：没有钩子时收件箱恒为空，装了钩子由钩子说了算
    expect((await readTeamReviewInbox(desk.as(author))).map(item => item.pull.pullId).sort()).toEqual(
      [fresh, stale].sort()
    );
    // 只读成员也是有效成员，同样交给钩子
    expect(await readTeamReviewInbox(desk.as(reader))).toHaveLength(2);
  });

  it('钩子经上下文读应用的附表：按分支的所有者决定谁看得到', async () => {
    const { desk, calls } = await deskWith((entries, userId, app) =>
      entries.filter(entry => app.branch(entry.pull.sourceRef)?.owner !== userId).map(entry => entry.pull.pullId)
    );
    const byAuthor = await desk.raise('by-author');
    const byMerger = await desk.raise('by-merger', merger);

    expect((await readTeamReviewInbox(desk.as(reviewer))).map(item => item.pull.pullId).sort()).toEqual(
      [byAuthor, byMerger].sort()
    );
    expect((await readTeamReviewInbox(desk.as(merger))).map(item => item.pull.pullId)).toEqual([byAuthor]);
    expect(calls.at(-1)?.app.branch('tasks/by-merger')?.owner).toBe(merger);
  });

  it('没有打开着的 PR、或调用者不是有效成员时不调钩子（后者即 forbidden）', async () => {
    const { desk, calls } = await deskWith(() => []);
    expect(await readTeamReviewInbox(desk.as(reviewer))).toEqual([]);
    const pullId = await desk.raise('only');
    await desk.setState(author, pullId, 'closed');
    expect(await readTeamReviewInbox(desk.as(reviewer))).toEqual([]);
    desk.database.member('acme', reviewer, []);
    await expect(readTeamReviewInbox(desk.as(reviewer))).rejects.toMatchObject({ code: 'forbidden' });
    expect(calls).toEqual([]);
  });

  it('交回不合规（不是数组、含不是字符串的、不在给出的 PR 里、重复）即扩展的编程错误：TeamExtensionFault（reviewInbox），cause 是交回的值', async () => {
    const bad: unknown[] = [undefined, 'one', [1], ['no-such-pull'], null];
    for (const value of bad) {
      const { desk } = await deskWith(() => value);
      await desk.raise('one');
      const failure = await readTeamReviewInbox(desk.as(reviewer)).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(TeamExtensionFault);
      expect(failure).toMatchObject({ hook: 'reviewInbox', cause: value });
    }
    const { desk } = await deskWith(entries => [entries[0].pull.pullId, entries[0].pull.pullId]);
    await desk.raise('one');
    await expect(readTeamReviewInbox(desk.as(reviewer))).rejects.toMatchObject({ hook: 'reviewInbox' });
    // 关闭的 PR 没有交给钩子，钩子点它的名也不合规
    let closedId = '';
    const closedDesk = await deskWith(() => [closedId]);
    closedId = await closedDesk.desk.raise('gone');
    await closedDesk.desk.raise('kept');
    await closedDesk.desk.setState(author, closedId, 'closed');
    await expect(readTeamReviewInbox(closedDesk.desk.as(reviewer))).rejects.toMatchObject({ hook: 'reviewInbox' });
  });

  it('钩子抛的错误原样交回；没有这个钩子的扩展，收件箱与不装扩展时完全相同', async () => {
    const refusing = new InboxDesk({
      ...deskRules(),
      reviewInbox: async () => {
        throw new Error('boom');
      }
    });
    await refusing.open(open);
    await refusing.raise('one');
    await expect(readTeamReviewInbox(refusing.as(reviewer))).rejects.toThrow('boom');

    const plain = new InboxDesk(deskRules());
    await plain.open(open);
    const pullId = await plain.raise('one');
    expect((await readTeamReviewInbox(plain.as(reviewer))).map(item => item.pull.pullId)).toEqual([pullId]);
    expect(await readTeamReviewInbox(plain.as(author))).toEqual([]);
  });

  it('推导按需求：钩子不取就不推导（没有资格的成员一个 PR 的合并阻塞都不求）；同一个 PR 取多次只推导一次；交回而没取的 PR 由平台补推导', async () => {
    const blocked: string[] = [];
    let plan: (
      pulls: readonly TeamPull[],
      inspect: (pull: TeamPull) => Promise<TeamReviewInboxEntry>
    ) => Promise<string[]> = async () => [];
    const rules = deskRules();
    const desk = new InboxDesk({
      ...rules,
      mergeBlockers: async (context, pull, status) => {
        blocked.push(pull.pullId);
        return (await rules.mergeBlockers?.(context, pull, status)) ?? [];
      },
      reviewInbox: (_, pulls, inspect) => plan(pulls, inspect)
    });
    await desk.open(open);
    const first = await desk.raise('first');
    const second = await desk.raise('second');
    blocked.length = 0;

    // 钩子什么都不取：没有一个 PR 被推导
    expect(await readTeamReviewInbox(desk.as(reader))).toEqual([]);
    expect(blocked).toEqual([]);

    // 只取一个、取两次、交回另一个：被取的推导一次，交回而没取的由平台补推导，每个 PR 一次
    plan = async (pulls, inspect) => {
      await inspect(pulls[0]);
      await inspect(pulls[0]);
      return pulls.map(pull => pull.pullId);
    };
    const inbox = await readTeamReviewInbox(desk.as(reviewer));
    expect(inbox.map(item => item.pull.pullId).sort()).toEqual([first, second].sort());
    expect([...blocked].sort()).toEqual([first, second].sort());
  });
});
